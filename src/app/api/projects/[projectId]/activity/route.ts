import { db } from "@/lib/db";
import { authorizeProject } from "@/lib/workspaces";
import { logActivity } from "@/lib/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };
function fail(error: string, status = 400) { return Response.json({ ok: false, error }, { status, headers: NO_STORE }); }

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  if (!(await authorizeProject(request, "queue.view", projectId))) return fail("Unauthorized", 401);
  try {
    const sql = db();
    const [activity, runs, deliveries, aiUsage, summary] = await Promise.all([
      sql`SELECT id, actor_id::text AS actor_id, action, target, detail, created_at
          FROM activity_log WHERE project_id = ${projectId} ORDER BY created_at DESC LIMIT 100`,
      sql`SELECT id, source_id, status, scanned_count, inserted_count, drafted_count, error_message, started_at, finished_at
          FROM automation_runs WHERE project_id = ${projectId} ORDER BY started_at DESC LIMIT 40`,
      sql`SELECT del.article_id, del.status, del.origin, del.attempts, del.error_message, del.queued_at, del.sent_at,
                 d.name AS destination_name, COALESCE(a.draft_title, a.source_title) AS article_title
          FROM article_deliveries del
          INNER JOIN destinations d ON d.id = del.destination_id AND d.project_id = del.project_id
          INNER JOIN articles a ON a.id = del.article_id AND a.project_id = del.project_id
          WHERE del.project_id = ${projectId} ORDER BY del.updated_at DESC LIMIT 40`,
      sql`SELECT id, provider, model_id, status, input_tokens, output_tokens, latency_ms, error_message, created_at
          FROM ai_usage_events WHERE project_id = ${projectId} ORDER BY created_at DESC LIMIT 40`,
      sql`SELECT
            (SELECT COUNT(*)::int FROM activity_log WHERE project_id = ${projectId}) AS activity_count,
            (SELECT COUNT(*)::int FROM automation_runs WHERE project_id = ${projectId} AND started_at >= NOW() - INTERVAL '24 hours') AS runs_24h,
            (SELECT COUNT(*)::int FROM article_deliveries WHERE project_id = ${projectId} AND status = 'sent' AND sent_at >= NOW() - INTERVAL '24 hours') AS sent_24h,
            (SELECT COUNT(*)::int FROM ai_usage_events WHERE project_id = ${projectId} AND created_at >= NOW() - INTERVAL '24 hours') AS ai_calls_24h`
    ]);
    return Response.json({ ok: true, activity, runs, deliveries, aiUsage, summary: summary[0] || {} }, { headers: NO_STORE });
  } catch (error) {
    console.error("Project activity load failed:", error instanceof Error ? error.message : error);
    return fail("گزارش عملیات پروژه بارگذاری نشد.", 500);
  }
}
export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const access = await authorizeProject(request, "system.manage", projectId);
  if (!access) return fail("برای پاکسازی گزارش‌ها دسترسی مدیر لازم است.", 403);

  let payload: { kinds?: unknown; olderThanDays?: unknown };
  try { payload = await request.json() as typeof payload; }
  catch { return fail("درخواست JSON معتبر نیست."); }

  const allowed = ["runs", "activity", "ai_usage", "deliveries"];
  const kinds = Array.isArray(payload.kinds)
    ? [...new Set(payload.kinds.filter((item): item is string => typeof item === "string" && allowed.includes(item)))]
    : [];
  const days = Number(payload.olderThanDays);
  if (kinds.length === 0) return fail("حداقل یک نوع گزارش را انتخاب کن.");
  if (!Number.isInteger(days) || days < 0 || days > 3650) return fail("بازه‌ی زمانی معتبر نیست.");

  const sql = db();
  const counts: Record<string, number> = {};
  try {
    if (kinds.includes("runs")) {
      const rows = await sql`
        DELETE FROM automation_runs
        WHERE project_id = ${projectId} AND status <> 'running'
          AND COALESCE(finished_at, started_at) < NOW() - make_interval(days => ${days})
        RETURNING id
      `;
      counts.runs = rows.length;
    }
    if (kinds.includes("activity")) {
      const rows = await sql`
        DELETE FROM activity_log
        WHERE project_id = ${projectId} AND created_at < NOW() - make_interval(days => ${days})
        RETURNING id
      `;
      counts.activity = rows.length;
    }
    if (kinds.includes("ai_usage")) {
      const rows = await sql`
        DELETE FROM ai_usage_events
        WHERE project_id = ${projectId} AND created_at < NOW() - make_interval(days => ${days})
        RETURNING id
      `;
      counts.ai_usage = rows.length;
    }
    if (kinds.includes("deliveries")) {
      const deliveryDays = Math.max(days, 2);
      const rows = await sql`
        DELETE FROM article_deliveries
        WHERE project_id = ${projectId} AND status IN ('sent', 'dead')
          AND updated_at < NOW() - make_interval(days => ${deliveryDays})
        RETURNING article_id
      `;
      counts.deliveries = rows.length;
    }
    await logActivity(access.id, "logs.clear", kinds.join(","), `older than ${days} days`, projectId);
    return Response.json({ ok: true, counts }, { headers: NO_STORE });
  } catch (error) {
    console.error("Project log cleanup failed:", error instanceof Error ? error.message : error);
    return fail("پاکسازی گزارش‌ها انجام نشد.", 500);
  }
}