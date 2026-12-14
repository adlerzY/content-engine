import { db } from "@/lib/db";
import { authorizeProject } from "@/lib/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE });
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;

  try {
    if (!(await authorizeProject(request, "queue.view", projectId))) return fail("Unauthorized", 401);
    const sql = db();
    const [projectRows, sourceRows, runRows, queueRows, deliveryRows] = await Promise.all([
      sql`
        SELECT id, name, status, last_tick_at, last_maintenance_at
        FROM workspace_projects WHERE id = ${projectId} LIMIT 1
      `,
      sql`
        SELECT id, name, kind, enabled, last_status, last_error, last_fetched_at, next_fetch_at,
               last_item_count, last_inserted_count
        FROM news_sources
        WHERE project_id = ${projectId} AND archived_at IS NULL
        ORDER BY enabled DESC, next_fetch_at ASC NULLS FIRST, created_at ASC
      `,
      sql`
        SELECT id, source_id, status, scanned_count, inserted_count, drafted_count,
               error_message, started_at, finished_at
        FROM automation_runs WHERE project_id = ${projectId}
        ORDER BY started_at DESC LIMIT 30
      `,
      sql`
        SELECT
          COUNT(*) FILTER (WHERE status IN ('discovered','processing','processing_failed','review_sending'))::int AS processing,
          COUNT(*) FILTER (WHERE status = 'pending_review')::int AS review,
          COUNT(*) FILTER (WHERE status = 'scheduled')::int AS scheduled
        FROM articles WHERE project_id = ${projectId}
      `,
      sql`
        SELECT status, COUNT(*)::int AS total
        FROM article_deliveries WHERE project_id = ${projectId}
        GROUP BY status
      `
    ]);

    const deliveryCounts = Object.fromEntries(deliveryRows.map((row) => [String(row.status), Number(row.total)]));
    return Response.json({
      ok: true,
      project: projectRows[0] || null,
      sources: sourceRows,
      runs: runRows,
      queue: queueRows[0] || { processing: 0, review: 0, scheduled: 0 },
      deliveries: deliveryCounts
    }, { headers: NO_STORE });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown database error";
    console.error("Project scheduler snapshot failed:", { projectId, detail });
    return Response.json({
      ok: false,
      code: "PROJECT_SCHEDULER_LOAD_FAILED",
      error: "وضعیت زمان‌بندی بارگذاری نشد. ساختار دیتابیس و اجرای Migrationهای Workspace و Phase 4B را بررسی کن.",
      ...(process.env.NODE_ENV !== "production" ? { detail: detail.slice(0, 400) } : {})
    }, { status: 500, headers: NO_STORE });
  }
}
