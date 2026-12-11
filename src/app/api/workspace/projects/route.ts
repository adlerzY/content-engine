import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { getAdmin } from "@/lib/access";
import { verifyTelegramInitData } from "@/lib/telegram-webapp-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: noStore });
}

function slugify(value: string): string {
  const base = value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return base || "news-project";
}

export async function GET(request: Request) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return fail("برای مشاهده Workspace باید از تلگرام وارد شوی.", 401);

  try {
    await db()`
      UPDATE workspace_projects SET created_by = ${config.telegramAdminId}
      WHERE id = 'content-engine' AND created_by IS NULL
    `;
    await db()`
      INSERT INTO project_members (project_id, telegram_user_id, display_name, role, enabled, invited_by)
      VALUES ('content-engine', ${config.telegramAdminId}, 'Owner', 'owner', TRUE, ${config.telegramAdminId})
      ON CONFLICT (project_id, telegram_user_id) DO UPDATE SET
        display_name = 'Owner', role = 'owner', enabled = TRUE, updated_at = NOW()
      WHERE project_members.role <> 'owner' OR project_members.display_name <> 'Owner' OR project_members.enabled = FALSE
    `;
    const admin = await getAdmin(userId);
    const manager = admin?.role === "owner" || admin?.role === "administrator";
    const projects = manager
      ? await db()`
          SELECT p.id, p.slug, p.name, p.description, p.kind, p.icon, p.logo_url, p.status, p.setup_step,
                 p.created_at, p.updated_at,
                 (SELECT COUNT(*)::int FROM project_members m WHERE m.project_id = p.id AND m.enabled = TRUE) AS member_count,
                 (SELECT COUNT(*)::int FROM news_sources s WHERE s.project_id = p.id AND s.archived_at IS NULL) AS source_count,
                 (SELECT COUNT(*)::int FROM articles a WHERE a.project_id = p.id AND a.status IN ('discovered', 'processing', 'processing_failed', 'review_sending', 'pending_review', 'scheduled')) AS pending_count
          FROM workspace_projects p
          WHERE p.status <> 'archived'
          ORDER BY p.updated_at DESC, p.created_at ASC
        `
      : await db()`
          SELECT p.id, p.slug, p.name, p.description, p.kind, p.icon, p.logo_url, p.status, p.setup_step,
                 p.created_at, p.updated_at, m.role,
                 (SELECT COUNT(*)::int FROM project_members x WHERE x.project_id = p.id AND x.enabled = TRUE) AS member_count,
                 (SELECT COUNT(*)::int FROM news_sources s WHERE s.project_id = p.id AND s.archived_at IS NULL) AS source_count,
                 (SELECT COUNT(*)::int FROM articles a WHERE a.project_id = p.id AND a.status IN ('discovered', 'processing', 'processing_failed', 'review_sending', 'pending_review', 'scheduled')) AS pending_count
          FROM workspace_projects p
          INNER JOIN project_members m ON m.project_id = p.id
          WHERE m.telegram_user_id = ${userId} AND m.enabled = TRUE AND p.status <> 'archived'
          ORDER BY p.updated_at DESC, p.created_at ASC
        `;

    return Response.json({ ok: true, projects, workspaceRole: admin?.role || null }, { headers: noStore });
  } catch (error) {
    console.error("Workspace projects load failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری پروژه‌ها انجام نشد. Migration مربوط به Workspace را بررسی کن.", 500);
  }
}

export async function POST(request: Request) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return fail("Unauthorized", 401);
  const admin = await getAdmin(userId);
  if (!admin || !["owner", "administrator"].includes(admin.role)) return fail("فقط مدیر Workspace می‌تواند پروژه جدید بسازد.", 403);

  let payload: Record<string, unknown>;
  try { payload = await request.json() as Record<string, unknown>; }
  catch { return fail("درخواست JSON معتبر نیست."); }

  const name = typeof payload.name === "string" ? payload.name.trim() : "";
  const description = typeof payload.description === "string" ? payload.description.trim().slice(0, 300) : "";
  const kind = typeof payload.kind === "string" ? payload.kind : "news";
  const icon = typeof payload.icon === "string" ? payload.icon : "newspaper";
  if (name.length < 2 || name.length > 80) return fail("نام پروژه باید بین ۲ تا ۸۰ کاراکتر باشد.");
  if (!["news", "gaming", "technology", "mixed"].includes(kind)) return fail("نوع پروژه معتبر نیست.");
  if (!["newspaper", "gamepad-2", "cpu", "radio", "globe", "workflow"].includes(icon)) return fail("آیکون انتخاب‌شده معتبر نیست.");

  const id = randomUUID();
  const slug = `${slugify(name)}-${id.slice(0, 6)}`;
  try {
    await db().transaction((tx) => [
      tx`
        INSERT INTO workspace_projects (id, slug, name, description, kind, icon, status, setup_step, created_by)
        VALUES (${id}, ${slug}, ${name}, ${description}, ${kind}, ${icon}, 'setup', 'identity', ${userId})
      `,
      tx`
        INSERT INTO project_members (project_id, telegram_user_id, display_name, role, enabled, invited_by)
        VALUES (${id}, ${userId}, ${admin.name || "Owner"}, 'owner', TRUE, ${userId})
      `
    ]);
    return Response.json({ ok: true, project: { id, slug, name, description, kind, icon, logo_url: null, status: "setup", setup_step: "identity" } }, { status: 201, headers: noStore });
  } catch (error) {
    console.error("Workspace project creation failed:", error instanceof Error ? error.message : error);
    return fail("ساخت پروژه انجام نشد.", 500);
  }
}
