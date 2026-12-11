import { db } from "@/lib/db";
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
  const access = await resolveProjectAccess(userId, projectId);
  if (!access) return fail("به این پروژه دسترسی نداری.", 403);

  try {
    const rows = await db()`
      SELECT p.id, p.slug, p.name, p.description, p.kind, p.icon, p.status, p.setup_step,
             p.created_by::text AS created_by, p.created_at, p.updated_at,
             (SELECT COUNT(*)::int FROM project_members m WHERE m.project_id = p.id AND m.enabled = TRUE) AS member_count,
             (SELECT COUNT(*)::int FROM news_sources s WHERE s.project_id = p.id AND s.archived_at IS NULL) AS source_count,
             (SELECT COUNT(*)::int FROM destinations d WHERE d.project_id = p.id AND d.enabled = TRUE) AS destination_count,
             (SELECT COUNT(*)::int FROM articles a WHERE a.project_id = p.id AND a.status IN ('discovered', 'processing', 'processing_failed', 'review_sending', 'pending_review', 'scheduled')) AS pending_count
      FROM workspace_projects p WHERE p.id = ${projectId} LIMIT 1
    `;
    if (!rows[0]) return fail("پروژه پیدا نشد.", 404);
    return Response.json({ ok: true, project: rows[0], access }, { headers: noStore });
  } catch (error) {
    console.error("Project snapshot failed:", error instanceof Error ? error.message : error);
    return fail("اطلاعات پروژه بارگذاری نشد.", 500);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return fail("Unauthorized", 401);
  const { projectId } = await context.params;
  if (!(await canManageProjectMembers(userId, projectId))) return fail("برای ویرایش پروژه دسترسی مدیر لازم است.", 403);

  let payload: Record<string, unknown>;
  try { payload = await request.json() as Record<string, unknown>; }
  catch { return fail("درخواست JSON معتبر نیست."); }

  const name = typeof payload.name === "string" ? payload.name.trim() : null;
  const description = typeof payload.description === "string" ? payload.description.trim().slice(0, 300) : null;
  const kind = typeof payload.kind === "string" ? payload.kind : null;
  const icon = typeof payload.icon === "string" ? payload.icon : null;
  const setupStep = typeof payload.setupStep === "string" ? payload.setupStep : null;
  if (name !== null && (name.length < 2 || name.length > 80)) return fail("نام پروژه معتبر نیست.");
  if (kind !== null && !["news", "gaming", "technology", "mixed"].includes(kind)) return fail("نوع پروژه معتبر نیست.");
  if (icon !== null && !["newspaper", "gamepad-2", "cpu", "radio", "globe", "workflow"].includes(icon)) return fail("آیکون پروژه معتبر نیست.");
  if (setupStep !== null && !["identity", "sources", "ai", "destinations", "team", "review"].includes(setupStep)) return fail("مرحله راه‌اندازی معتبر نیست.");

  try {
    const rows = await db()`
      UPDATE workspace_projects SET
        name = COALESCE(${name}, name),
        description = COALESCE(${description}, description),
        kind = COALESCE(${kind}, kind),
        icon = COALESCE(${icon}, icon),
        setup_step = COALESCE(${setupStep}, setup_step),
        status = status,
        updated_at = NOW()
      WHERE id = ${projectId} AND status <> 'archived'
      RETURNING id, slug, name, description, kind, icon, status, setup_step, updated_at
    `;
    if (!rows[0]) return fail("پروژه پیدا نشد.", 404);
    return Response.json({ ok: true, project: rows[0] }, { headers: noStore });
  } catch (error) {
    console.error("Project update failed:", error instanceof Error ? error.message : error);
    return fail("ذخیره تنظیمات پروژه انجام نشد.", 500);
  }
}
