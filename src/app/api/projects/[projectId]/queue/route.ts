import { ensureWorkflowSchema } from "@/lib/workflow/schema";
import { db } from "@/lib/db";
import { authorizeProject } from "@/lib/workspaces";
import { logActivity } from "@/lib/access";
import { createPersianDraft, isAiConfigured } from "@/lib/ai";
import { dispatchDeliveries, enqueueArticle } from "@/lib/publisher";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;
const NO_STORE = { "Cache-Control": "no-store" };
type Action = "save" | "regenerate" | "publish" | "reject" | "restore";
type Article = {
  id: string; link: string; source_name: string | null; source_title: string; source_excerpt: string | null;
  published_at: string | null; status: string; draft_title: string | null; draft_body: string | null;
  ai_mode: string; error_message: string | null; created_at: string; updated_at: string;
  published_at_actual: string | null; review_chat_id?: string | null; review_message_id?: number | string | null;
  origin_source_id?: string | null;
};
function fail(error: string, status = 400) { return Response.json({ ok: false, error }, { status, headers: NO_STORE }); }
function validId(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{32}$/i.test(value); }
function validateDraft(title: unknown, body: unknown): { title: string; body: string } | null {
  if (typeof title !== "string" || typeof body !== "string") return null;
  const cleanTitle = title.trim(); const cleanBody = body.trim();
  if (!cleanTitle || cleanTitle.length > 180 || !cleanBody || cleanBody.length > 2_800) return null;
  return { title: cleanTitle, body: cleanBody };
}
async function getArticle(projectId: string, id: string): Promise<Article | null> {
  await ensureWorkflowSchema();
  const rows = await db()`
    SELECT id, link, origin_source_name AS source_name, workflow_parent_id, workflow_tags,
           (SELECT d.name FROM destinations d WHERE d.project_id = articles.project_id AND d.id = articles.workflow_destination_id) AS destination_name, origin_source_id, source_title, source_excerpt,
           (SELECT status FROM workspace_projects p WHERE p.id = articles.project_id) AS project_status,
           COALESCE((
             SELECT json_agg(json_build_object('name', d.name, 'enabled', d.enabled) ORDER BY d.name)
             FROM article_workflow_targets t
             LEFT JOIN destinations d ON d.id = t.destination_id AND d.project_id = t.project_id
             WHERE t.article_id = articles.id AND t.project_id = articles.project_id
           ), '[]'::json) AS targets,
           ARRAY(SELECT part->>'kind' FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(articles.workflow_media) = 'array' THEN articles.workflow_media ELSE '[]'::jsonb END
           ) part WHERE part->>'kind' IN ('video','image','audio','document')) AS media_kinds,
           published_at, status, draft_title, draft_body, ai_mode, error_message,
           created_at, updated_at, published_at_actual, review_chat_id, review_message_id
    FROM articles WHERE id = ${id} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Article[];
  return rows[0] || null;
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  if (!(await authorizeProject(request, "queue.view", projectId))) return fail("Unauthorized", 401);

  // Detail view: the full text of a single article, fetched on demand.
  const detailId = new URL(request.url).searchParams.get("id");
  if (detailId !== null) {
    if (!validId(detailId)) return fail("شناسه خبر معتبر نیست.");
    try {
      const article = await getArticle(projectId, detailId);
      return article ? Response.json({ ok: true, article }, { headers: NO_STORE }) : fail("خبر پیدا نشد.", 404);
    } catch (error) {
      console.error("Project article load failed:", error instanceof Error ? error.message : error);
      return fail("بارگذاری خبر انجام نشد.", 500);
    }
  }

  try {
    await ensureWorkflowSchema();
    // The list intentionally omits the heavy text columns (excerpt + draft body);
    // they are loaded per article through the detail branch above.
    const rows = await db()`
      SELECT
        COUNT(*) FILTER (WHERE status IN ('discovered', 'pending_review', 'processing', 'processing_failed', 'review_sending', 'scheduled'))::int AS pending_count,
        COUNT(*) FILTER (WHERE status = 'published')::int AS published_count,
        COUNT(*) FILTER (WHERE status IN ('rejected', 'filtered'))::int AS rejected_count,
        COUNT(*) FILTER (WHERE status IN ('processing_failed', 'review_sending', 'publishing'))::int AS attention_count,
        COALESCE((
          SELECT json_agg(row_to_json(recent))
          FROM (
            SELECT id, origin_source_name AS source_name, workflow_parent_id, workflow_tags,
           (SELECT d.name FROM destinations d WHERE d.project_id = articles.project_id AND d.id = articles.workflow_destination_id) AS destination_name, source_title, draft_title,
                   link, ai_mode, CASE WHEN status = 'discovered' THEN 'processing' ELSE status END AS status,
                   error_message, published_at, published_at_actual, created_at, updated_at
            FROM articles
            WHERE project_id = ${projectId} AND status NOT IN ('superseded', 'routed')
              AND (
                status NOT IN ('published', 'rejected', 'filtered')
                OR id IN (
                  SELECT id FROM (
                    SELECT id, ROW_NUMBER() OVER (PARTITION BY origin_source_id ORDER BY updated_at DESC, created_at DESC) AS terminal_position
                    FROM articles
                    WHERE project_id = ${projectId} AND status IN ('published', 'rejected', 'filtered')
                  ) AS recent_terminal WHERE terminal_position <= 40
                )
              )
            ORDER BY updated_at DESC, created_at DESC
            LIMIT 250
          ) recent
        ), '[]'::json) AS articles,
        (
          SELECT row_to_json(last_run)
          FROM (
            SELECT status, scanned_count, inserted_count, drafted_count, error_message, started_at, finished_at
            FROM automation_runs WHERE project_id = ${projectId}
            ORDER BY started_at DESC LIMIT 1
          ) last_run
        ) AS latest_run
      FROM articles WHERE project_id = ${projectId}
    `;
    const row = rows[0] as unknown as {
      pending_count: number; published_count: number; rejected_count: number; attention_count: number;
      articles: unknown; latest_run: unknown;
    } | undefined;
    if (!row) return Response.json({ ok: true, stats: { pending: 0, published: 0, rejected: 0, attention: 0 }, articles: [], latestRun: null }, { headers: NO_STORE });
    const parse = <T,>(value: unknown, fallback: T): T => {
      if (typeof value === "string") { try { return JSON.parse(value) as T; } catch { return fallback; } }
      return value == null ? fallback : value as T;
    };
    return Response.json({
      ok: true,
      stats: { pending: Number(row.pending_count || 0), published: Number(row.published_count || 0), rejected: Number(row.rejected_count || 0), attention: Number(row.attention_count || 0) },
      articles: parse<Array<Partial<Article>>>(row.articles, []), latestRun: parse<Record<string, unknown> | null>(row.latest_run, null)
    }, { headers: NO_STORE });
  } catch (error) {
    console.error("Project queue load failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری صف خبرهای پروژه انجام نشد.", 500);
  }
}
const DELETABLE_STATUSES = ["published", "rejected", "filtered", "superseded", "processing_failed", "pending_review", "discovered", "unassigned"];
const PURGE_SCOPES = new Map<string, string[]>([
  ["archive", ["rejected", "filtered", "superseded"]],
  ["published", ["published"]],
  ["failed", ["processing_failed"]]
]);

async function bulkDelete(
  request: Request,
  projectId: string,
  payload: { action?: unknown; ids?: unknown; scope?: unknown; olderThanDays?: unknown }
) {
  const access = await authorizeProject(request, "queue.publish", projectId);
  if (!access) return fail("دسترسی کافی برای حذف خبر ندارید.", 403);

  let ids: string[] | null = null;
  let statuses = DELETABLE_STATUSES;
  let days: number | null = null;

  if (payload.action === "delete") {
    ids = Array.isArray(payload.ids) ? [...new Set(payload.ids.filter(validId))] : [];
    if (ids.length === 0 || ids.length > 500) return fail("تعداد خبرهای انتخاب‌شده معتبر نیست.");
  } else {
    const scope = typeof payload.scope === "string" ? PURGE_SCOPES.get(payload.scope) : undefined;
    const parsedDays = Number(payload.olderThanDays ?? 0);
    if (!scope || !Number.isInteger(parsedDays) || parsedDays < 0 || parsedDays > 3650) {
      return fail("محدوده یا بازه‌ی پاکسازی معتبر نیست.");
    }
    statuses = scope;
    days = parsedDays > 0 ? parsedDays : null;
  }

  const idsJson = ids ? JSON.stringify(ids) : null;
  const statusJson = JSON.stringify(statuses);

  try {
    const rows = await db()`
      WITH target AS (
        SELECT a.id
        FROM articles a
        WHERE a.project_id = ${projectId}
          AND a.status IN (SELECT jsonb_array_elements_text(${statusJson}::jsonb))
          AND (${idsJson}::jsonb IS NULL OR a.id IN (SELECT jsonb_array_elements_text(${idsJson}::jsonb)))
          AND (${days}::int IS NULL OR a.updated_at < NOW() - make_interval(days => ${days}::int))
        ORDER BY a.updated_at ASC
        LIMIT 5000
      ), kept AS (
        SELECT t.id
        FROM target t
        WHERE EXISTS (
          SELECT 1 FROM article_deliveries d
          WHERE d.project_id = ${projectId} AND d.article_id = t.id
            AND d.status = 'sent' AND d.sent_at > NOW() - INTERVAL '48 hours'
        )
      ), removed AS (
        DELETE FROM articles a
        WHERE a.project_id = ${projectId}
          AND a.id IN (SELECT id FROM target)
          AND a.id NOT IN (SELECT id FROM kept)
          AND a.status IN (SELECT jsonb_array_elements_text(${statusJson}::jsonb))
        RETURNING a.id
      )
      SELECT (SELECT COUNT(*)::int FROM removed) AS removed,
             (SELECT COUNT(*)::int FROM kept) AS kept
    ` as unknown as Array<{ removed: number; kept: number }>;

    const removed = Number(rows[0]?.removed || 0);
    const kept = Number(rows[0]?.kept || 0);
    await logActivity(
      access.id,
      payload.action === "delete" ? "article.delete" : "article.purge",
      payload.action === "delete" ? "selection" : String(payload.scope),
      `${removed} removed`,
      projectId
    );
    return Response.json({ ok: true, removed, protectedCount: kept }, { headers: NO_STORE });
  } catch (error) {
    console.error("Project article delete failed:", error instanceof Error ? error.message : error);
    return fail("حذف خبرها انجام نشد.", 500);
  }
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  let payload: { action?: unknown; articleId?: unknown; title?: unknown; body?: unknown; ids?: unknown; scope?: unknown; olderThanDays?: unknown };
  try { payload = await request.json() as typeof payload; }
  catch { return fail("درخواست JSON معتبر نیست."); }
  if (payload.action === "delete" || payload.action === "purge") return bulkDelete(request, projectId, payload);
  const action = payload.action as Action;
  if (!["save", "regenerate", "publish", "reject", "restore"].includes(action)) return fail("عملیات ناشناخته است.");
  const permission = action === "publish" || action === "restore" ? "queue.publish" : "queue.edit";
  const access = await authorizeProject(request, permission, projectId);
  if (!access) return fail("دسترسی کافی برای این عملیات ندارید.", 403);
  if (!validId(payload.articleId)) return fail("شناسه خبر معتبر نیست.");
  const id = payload.articleId;
  const sql = db();

  try {
    if (action === "save") {
      const draft = validateDraft(payload.title, payload.body);
      if (!draft) return fail("عنوان یا متن پیش‌نویس معتبر نیست.");
      const rows = await sql`
        UPDATE articles SET draft_title = ${draft.title}, draft_body = ${draft.body}, updated_at = NOW(), error_message = NULL
        WHERE id = ${id} AND project_id = ${projectId} AND status = 'pending_review'
        RETURNING id
      `;
      if (!rows.length) return fail("این خبر دیگر در صف ویرایش نیست.", 409);
    } else if (action === "regenerate") {
      const article = await getArticle(projectId, id);
      if (!article || article.status !== "pending_review") return fail("این خبر دیگر در صف بررسی نیست.", 409);
      if (!(await isAiConfigured(projectId))) return fail("هیچ پروفایل AI فعال و قابل استفاده‌ای برای این پروژه تنظیم نشده است.", 503);
      const draft = await createPersianDraft({ title: article.source_title, excerpt: article.source_excerpt || "", link: article.link }, projectId, article.origin_source_id ?? null);
      const rows = await sql`
        UPDATE articles SET draft_title = ${draft.title}, draft_body = ${draft.body}, ai_mode = ${draft.mode},
          applied_rule_ids = ${JSON.stringify(draft.ruleIds ?? [])}::jsonb, error_message = NULL, updated_at = NOW()
        WHERE id = ${id} AND project_id = ${projectId} AND status = 'pending_review' RETURNING id
      `;
      if (!rows.length) return fail("وضعیت خبر در زمان بازسازی تغییر کرد.", 409);
    } else if (action === "reject") {
      const rows = await sql`
        UPDATE articles SET status = 'rejected', updated_at = NOW(), error_message = NULL
        WHERE id = ${id} AND project_id = ${projectId} AND status = 'pending_review' RETURNING id
      `;
      if (!rows.length) return fail("این خبر دیگر در صف تأیید نیست.", 409);
    } else if (action === "restore") {
      const rows = await sql`
        UPDATE articles SET status = 'pending_review', error_message = NULL, updated_at = NOW()
        WHERE id = ${id} AND project_id = ${projectId} AND status IN ('rejected', 'published') RETURNING id
      `;
      if (!rows.length) return fail("این خبر در وضعیت قابل بازگردانی نیست.", 409);
    } else {
      const draft = validateDraft(payload.title, payload.body);
      if (!draft) return fail("عنوان یا متن پیش‌نویس معتبر نیست.");
      const projectRows = await sql`SELECT status FROM workspace_projects WHERE id = ${projectId} LIMIT 1` as unknown as Array<{ status: string }>;
      if (projectRows[0]?.status !== "active") return fail("برای انتشار دستی، ابتدا پروژه را فعال کن.", 409);
      const claimed = await sql`
        UPDATE articles SET draft_title = ${draft.title}, draft_body = ${draft.body}, status = 'publishing', error_message = NULL, updated_at = NOW()
        WHERE id = ${id} AND project_id = ${projectId} AND status = 'pending_review' RETURNING id
      `;
      if (!claimed.length) return fail("این خبر قبلاً تعیین تکلیف شده است.", 409);
      try {
        await enqueueArticle(id, "manual", ["publishing"], projectId);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Queueing failed";
        await sql`UPDATE articles SET status = 'pending_review', error_message = ${reason}, updated_at = NOW() WHERE id = ${id} AND project_id = ${projectId} AND status = 'publishing'`;
        return fail(`ثبت در صف انتشار ناموفق بود: ${reason}`, 502);
      }
      try { await dispatchDeliveries({ articleId: id, projectId, max: 5 }); }
      catch (error) { console.error("Project immediate dispatch failed:", error instanceof Error ? error.message : error); }
    }
    await logActivity(access.id, `article.${action}`, id, action === "save" ? "Draft updated" : action, projectId);
    const article = await getArticle(projectId, id);
    if (!article) return fail("خبر پس از عملیات پیدا نشد.", 500);
    return Response.json({ ok: true, action, article }, { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Project queue action failed";
    console.error("Project queue action failed:", message);
    return fail("اجرای عملیات انجام نشد.", 500);
  }
}
