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
  const access = await resolveProjectAccess(userId, projectId);
  if (!access) return fail("به این پروژه دسترسی نداری.", 403);

  try {
    const rows = await db()`
      SELECT p.id, p.slug, p.name, p.description, p.kind, p.icon, p.logo_url, p.status, p.setup_step,
             p.created_by::text AS created_by, p.created_at, p.updated_at,
             (SELECT COUNT(*)::int FROM project_members m WHERE m.project_id = p.id AND m.enabled = TRUE) AS member_count,
             (SELECT COUNT(*)::int FROM news_sources s WHERE s.project_id = p.id AND s.enabled = TRUE AND s.archived_at IS NULL) AS source_count,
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
  const status = typeof payload.status === "string" ? payload.status : null;
  const logoUrlProvided = Object.prototype.hasOwnProperty.call(payload, "logoUrl");
  const logoUrlRaw = payload.logoUrl;
  const logoUrl = logoUrlRaw === null || logoUrlRaw === "" ? null : typeof logoUrlRaw === "string" ? logoUrlRaw.trim() : undefined;
  if (name !== null && (name.length < 2 || name.length > 80)) return fail("نام پروژه معتبر نیست.");
  if (kind !== null && !["news", "gaming", "technology", "mixed"].includes(kind)) return fail("نوع پروژه معتبر نیست.");
  if (icon !== null && !["newspaper", "gamepad-2", "cpu", "radio", "globe", "workflow"].includes(icon)) return fail("آیکون پروژه معتبر نیست.");
  if (setupStep !== null && !["identity", "sources", "ai", "destinations", "team", "review", "complete"].includes(setupStep)) return fail("مرحله راه‌اندازی معتبر نیست.");
  if (status !== null && !["setup", "active", "paused"].includes(status)) return fail("وضعیت پروژه معتبر نیست.");
  if (logoUrlProvided && logoUrl === undefined) return fail("آدرس لوگو معتبر نیست.");
  const logoUrlValue = logoUrl ?? null;
  if (logoUrlValue) {
    try {
      const parsedLogoUrl = new URL(logoUrlValue);
      if (logoUrlValue.length > 1000 || parsedLogoUrl.protocol !== "https:" || !parsedLogoUrl.hostname || parsedLogoUrl.username || parsedLogoUrl.password) {
        return fail("آدرس لوگو باید یک URL عمومی HTTPS باشد.");
      }
    } catch { return fail("آدرس لوگو معتبر نیست."); }
  }

  try {
    const sql = db();
    if (status === "active") {
      const [sourceRows, destinationRows, reviewRows, routeRows] = await Promise.all([
        sql`SELECT COUNT(*)::int AS total FROM news_sources WHERE project_id = ${projectId} AND enabled = TRUE AND archived_at IS NULL`,
        sql`SELECT COUNT(*)::int AS total FROM destinations WHERE project_id = ${projectId} AND enabled = TRUE`,
        sql`SELECT value FROM project_settings WHERE project_id = ${projectId} AND setting_key = 'review_chat_id' LIMIT 1`,
        sql`SELECT (
              EXISTS (
                SELECT 1 FROM destinations d
                WHERE d.project_id = ${projectId} AND d.enabled = TRUE AND d.is_default = TRUE
              )
              OR NOT EXISTS (
                SELECT 1 FROM news_sources s
                WHERE s.project_id = ${projectId} AND s.enabled = TRUE AND s.archived_at IS NULL
                  AND NOT EXISTS (
                    SELECT 1
                    FROM publish_rules r
                    INNER JOIN rule_destinations rd ON rd.rule_id = r.id AND rd.project_id = r.project_id
                    INNER JOIN destinations d ON d.id = rd.destination_id AND d.project_id = rd.project_id
                    LEFT JOIN rule_sources rs ON rs.rule_id = r.id AND rs.project_id = r.project_id
                    WHERE r.project_id = ${projectId} AND r.enabled = TRUE AND r.mode <> 'paused'
                      AND d.enabled = TRUE AND (r.all_sources = TRUE OR rs.source_id = s.id)
                  )
              )
            ) AS has_route`
      ]);
      const sourceCount = Number((sourceRows[0] as { total: number } | undefined)?.total || 0);
      const destinationCount = Number((destinationRows[0] as { total: number } | undefined)?.total || 0);
      const reviewValue = (reviewRows[0] as { value?: unknown } | undefined)?.value;
      const reviewChat = typeof reviewValue === "string" ? reviewValue.trim() : "";
      const hasRoute = Boolean((routeRows[0] as { has_route?: boolean } | undefined)?.has_route);
      const legacyReviewChat = projectId === "content-engine" ? config.telegramAdminChatId : "";
      const missing: string[] = [];
      if (sourceCount < 1) missing.push("حداقل یک منبع خبری فعال");
      if (destinationCount < 1) missing.push("حداقل یک مقصد انتشار فعال");
      if (!hasRoute) missing.push("یک مقصد پیش‌فرض یا Rule فعال برای همه منابع");
      if (!reviewChat && !legacyReviewChat) missing.push("شناسه چت بازبینی در مقصدها و قوانین");
      if (missing.length) return fail(`برای فعال‌سازی پروژه این موارد را کامل کن: ${missing.join("، ")}.`, 409);
    }

    const rows = await sql`
      UPDATE workspace_projects SET
        name = COALESCE(${name}, name),
        description = COALESCE(${description}, description),
        kind = COALESCE(${kind}, kind),
        icon = COALESCE(${icon}, icon),
        logo_url = CASE WHEN ${logoUrlProvided} THEN ${logoUrlValue} ELSE logo_url END,
        setup_step = CASE WHEN ${status} = 'active' THEN 'complete' ELSE COALESCE(${setupStep}, setup_step) END,
        status = COALESCE(${status}, status),
        updated_at = NOW()
      WHERE id = ${projectId} AND status <> 'archived'
      RETURNING id, slug, name, description, kind, icon, logo_url, status, setup_step, updated_at
    `;
    if (!rows[0]) return fail("پروژه پیدا نشد.", 404);
    return Response.json({ ok: true, project: rows[0] }, { headers: noStore });
  } catch (error) {
    console.error("Project update failed:", error instanceof Error ? error.message : error);
    return fail("ذخیره تنظیمات پروژه انجام نشد.", 500);
  }
}
