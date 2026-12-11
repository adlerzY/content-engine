import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { verifyTelegramInitData } from "@/lib/telegram-webapp-auth";
import { canManageProjectMembers, resolveProjectAccess } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: noStore });
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return fail("Unauthorized", 401);
  const { projectId } = await context.params;
  if (!(await resolveProjectAccess(userId, projectId))) return fail("به این پروژه دسترسی نداری.", 403);

  const members = await db()`
    SELECT telegram_user_id::text AS telegram_user_id, display_name, role, enabled,
           invited_by::text AS invited_by, created_at
    FROM project_members
    WHERE project_id = ${projectId}
    ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'administrator' THEN 1 ELSE 2 END, created_at ASC
  ` as unknown as Array<{
    telegram_user_id: string;
    display_name: string;
    role: string;
    enabled: boolean;
    invited_by: string | null;
    created_at: string;
  }>;

  if (projectId === "content-engine" && !members.some((item) => Number(item.telegram_user_id) === config.telegramAdminId)) {
    members.unshift({
      telegram_user_id: String(config.telegramAdminId),
      display_name: "Owner",
      role: "owner",
      enabled: true,
      invited_by: null,
      created_at: new Date(0).toISOString()
    });
  }

  return Response.json({ ok: true, members }, { headers: noStore });
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return fail("Unauthorized", 401);
  const { projectId } = await context.params;
  if (!(await canManageProjectMembers(userId, projectId))) return fail("برای مدیریت اعضای پروژه دسترسی مدیر لازم است.", 403);

  let payload: Record<string, unknown>;
  try { payload = await request.json() as Record<string, unknown>; }
  catch { return fail("درخواست JSON معتبر نیست."); }

  const telegramUserId = Number(payload.telegramUserId);
  const displayName = typeof payload.displayName === "string" ? payload.displayName.trim().slice(0, 80) : "";
  const role = typeof payload.role === "string" ? payload.role : "viewer";
  const enabled = typeof payload.enabled === "boolean" ? payload.enabled : true;
  if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) return fail("شناسه عددی تلگرام معتبر نیست.");
  if (!["administrator", "editor", "approver", "operator", "viewer"].includes(role)) return fail("نقش انتخاب‌شده معتبر نیست.");

  const projectRows = await db()`
    SELECT created_by::text AS created_by FROM workspace_projects WHERE id = ${projectId} LIMIT 1
  ` as unknown as Array<{ created_by: string | null }>;
  if (!projectRows[0]) return fail("پروژه پیدا نشد.", 404);
  if ((projectRows[0].created_by && Number(projectRows[0].created_by) === telegramUserId) ||
      (projectId === "content-engine" && telegramUserId === config.telegramAdminId)) {
    return fail("مالک پروژه قابل تغییر نقش یا غیرفعال‌سازی نیست.");
  }

  const actor = await resolveProjectAccess(userId, projectId);
  const targetRows = await db()`
    SELECT role FROM project_members WHERE project_id = ${projectId} AND telegram_user_id = ${telegramUserId} LIMIT 1
  ` as unknown as Array<{ role: string }>;
  if (actor?.role === "administrator" && targetRows[0] && ["owner", "administrator"].includes(targetRows[0].role)) {
    return fail("مدیر پروژه نمی‌تواند نقش هم‌سطح یا بالاتر را تغییر دهد.", 403);
  }

  await db()`
    INSERT INTO project_members (project_id, telegram_user_id, display_name, role, enabled, invited_by, updated_at)
    VALUES (${projectId}, ${telegramUserId}, ${displayName}, ${role}, ${enabled}, ${userId}, NOW())
    ON CONFLICT (project_id, telegram_user_id) DO UPDATE SET
      display_name = EXCLUDED.display_name, role = EXCLUDED.role,
      enabled = EXCLUDED.enabled, updated_at = NOW()
  `;
  return Response.json({ ok: true }, { headers: noStore });
}

export async function DELETE(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return fail("Unauthorized", 401);
  const { projectId } = await context.params;
  if (!(await canManageProjectMembers(userId, projectId))) return fail("برای مدیریت اعضای پروژه دسترسی مدیر لازم است.", 403);

  let payload: { telegramUserId?: unknown };
  try { payload = await request.json() as { telegramUserId?: unknown }; }
  catch { return fail("درخواست JSON معتبر نیست."); }
  const targetId = Number(payload.telegramUserId);
  if (!Number.isSafeInteger(targetId) || targetId <= 0) return fail("شناسه عضو معتبر نیست.");

  const ownerRows = await db()`
    SELECT created_by::text AS created_by FROM workspace_projects WHERE id = ${projectId} LIMIT 1
  ` as unknown as Array<{ created_by: string | null }>;
  if (!ownerRows[0]) return fail("پروژه پیدا نشد.", 404);
  if ((ownerRows[0].created_by && Number(ownerRows[0].created_by) === targetId) ||
      (projectId === "content-engine" && targetId === config.telegramAdminId)) {
    return fail("مالک پروژه قابل حذف نیست.");
  }

  const actor = await resolveProjectAccess(userId, projectId);
  const targetRows = await db()`
    SELECT role FROM project_members WHERE project_id = ${projectId} AND telegram_user_id = ${targetId} LIMIT 1
  ` as unknown as Array<{ role: string }>;
  if (actor?.role === "administrator" && targetRows[0] && ["owner", "administrator"].includes(targetRows[0].role)) {
    return fail("مدیر پروژه نمی‌تواند دسترسی مدیر هم‌سطح یا بالاتر را حذف کند.", 403);
  }

  const rows = await db()`
    DELETE FROM project_members
    WHERE project_id = ${projectId} AND telegram_user_id = ${targetId} AND role <> 'owner'
    RETURNING telegram_user_id
  `;
  if (!rows.length) return fail("عضو پیدا نشد یا قابل حذف نیست.", 404);
  return Response.json({ ok: true }, { headers: noStore });
}
