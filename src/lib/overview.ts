import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { ensureWorkflowSchema } from "@/lib/workflow/schema";
import { batchPinnedHashes } from "@/lib/workflow/store";
import type { NodeStat } from "@/lib/pipeline";

type Row = Record<string, unknown>;

export type OverviewRun = {
  id: string;
  status: string;
  mode: string;
  error: string | null;
  createdAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  version: number | null;
  title: string | null;
};

export type OverviewConnection = {
  id: string;
  name: string;
  description: string;
  destinations: string[];
  enabled: boolean;
  deliveryMode: "manual" | "auto";
  published: { id: string; version: number; note: string; publishedAt: string | null } | null;
  dirty: boolean;
  sourceIds: string[];
  sharedWith: string[];
  lastRun: OverviewRun | null;
  counts: { ok24: number; failed24: number; active: number };
  unassigned: number;
};

export type OverviewSource = {
  id: string;
  name: string;
  enabled: boolean;
  kind: string;
  intervalMinutes: number;
  status: string;
  error: string | null;
  lastFetchedAt: string | null;
  nextFetchAt: string | null;
  lastItems: number;
  lastInserted: number;
  owners: string[];
  unassigned: number;
  processing: number;
  review: number;
  failed: number;
  scheduled: number;
};

export type OverviewIssue = { level: "error" | "warn" | "info"; message: string; connectionId?: string };

export type OverviewSnapshot = {
  ok: true;
  generatedAt: string;
  detailed: boolean;
  permissions?: string[];
  project: { id: string; name: string; status: string; lastTickAt: string | null };
  reviewChat: string;
  automaticAllowed: boolean;
  totals: { unassigned: number; review: number; processing: number; attention: number; scheduled: number };
  connections: OverviewConnection[];
  sources: OverviewSource[];
  nodeStats: Record<string, NodeStat>;
  issues: OverviewIssue[];
};

const n = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const s = (value: unknown): string => (value === null || value === undefined ? "" : String(value));
const t = (value: unknown): string | null => {
  if (!value) return null;
  const date = new Date(value as string | number | Date);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
function list(value: unknown): string[] {
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed) as unknown; } catch { return []; }
  }
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
}

async function safeRows(query: PromiseLike<unknown>): Promise<Row[]> {
  try {
    return (await query) as Row[];
  } catch (error) {
    console.error("Overview partial query failed:", error instanceof Error ? error.message : error);
    return [];
  }
}

export async function loadOverview(projectId: string, detailed = true): Promise<OverviewSnapshot | null> {
  await ensureWorkflowSchema();
  const sql = db();

  const [projectRows, connectionRows, sourceRows, totalRows, lastRunRows, countRows, stepRows, settingRows, hashMap] = await Promise.all([
    safeRows(sql`SELECT id, name, status, last_tick_at FROM workspace_projects WHERE id = ${projectId} LIMIT 1`),
    safeRows(sql`
      SELECT c.id, c.name, c.description, c.enabled, c.delivery_mode, c.published_version_id,
             v.version, v.note, v.hash, v.created_at AS published_at,
             COALESCE((
               SELECT jsonb_agg(n->>'refId')
               FROM jsonb_array_elements(v.snapshot->'nodes') AS n
               WHERE n->>'kind' = 'source' AND n->>'connectionId' = c.id AND n->>'refId' IS NOT NULL
             ), '[]'::jsonb) AS source_ids,
             COALESCE((
               SELECT jsonb_agg(n->>'name')
               FROM jsonb_array_elements(v.snapshot->'nodes') AS n
               WHERE n->>'kind' = 'destination'
             ), '[]'::jsonb) AS destination_names
      FROM graph_connections c
      LEFT JOIN graph_versions v ON v.id = c.published_version_id
      WHERE c.project_id = ${projectId}
      ORDER BY c.created_at ASC
    `),
    safeRows(sql`
      SELECT s.id, s.name, s.kind, s.enabled, s.poll_interval_minutes, s.last_status, s.last_error,
             s.last_fetched_at, s.next_fetch_at, s.last_item_count, s.last_inserted_count,
             COUNT(a.id) FILTER (WHERE a.status = 'unassigned')::int AS unassigned,
             COUNT(a.id) FILTER (WHERE a.status IN ('discovered', 'processing'))::int AS processing,
             COUNT(a.id) FILTER (WHERE a.status = 'pending_review')::int AS review,
             COUNT(a.id) FILTER (WHERE a.status IN ('processing_failed', 'review_sending'))::int AS failed,
             COUNT(a.id) FILTER (WHERE a.status IN ('scheduled', 'publishing'))::int AS scheduled
      FROM news_sources s
      LEFT JOIN articles a ON a.origin_source_id = s.id AND a.project_id = s.project_id
      WHERE s.project_id = ${projectId} AND s.archived_at IS NULL
      GROUP BY s.id
      ORDER BY s.enabled DESC, s.created_at ASC
    `),
    safeRows(sql`
      SELECT
        COUNT(*) FILTER (WHERE status = 'unassigned')::int AS unassigned,
        COUNT(*) FILTER (WHERE status = 'pending_review')::int AS review,
        COUNT(*) FILTER (WHERE status IN ('discovered', 'processing'))::int AS processing,
        COUNT(*) FILTER (WHERE status IN ('processing_failed', 'review_sending'))::int AS attention,
        COUNT(*) FILTER (WHERE status IN ('scheduled', 'publishing'))::int AS scheduled
      FROM articles WHERE project_id = ${projectId}
    `),
    safeRows(sql`
      SELECT DISTINCT ON (r.connection_id)
             r.connection_id, r.id, r.status, r.mode, r.error, r.created_at, r.started_at, r.finished_at,
             v.version, COALESCE(a.draft_title, a.source_title) AS title
      FROM graph_runs r
      LEFT JOIN graph_versions v ON v.id = r.version_id
      LEFT JOIN articles a ON a.id = r.article_id AND a.project_id = r.project_id
      WHERE r.project_id = ${projectId}
      ORDER BY r.connection_id, r.created_at DESC
    `),
    safeRows(sql`
      SELECT connection_id,
             COUNT(*) FILTER (WHERE status = 'success' AND created_at > NOW() - INTERVAL '24 hours')::int AS ok24,
             COUNT(*) FILTER (WHERE status IN ('failed', 'cancelled') AND created_at > NOW() - INTERVAL '24 hours')::int AS failed24,
             COUNT(*) FILTER (WHERE status IN ('queued', 'running', 'waiting', 'paused'))::int AS active
      FROM graph_runs
      WHERE project_id = ${projectId} AND mode = 'live'
      GROUP BY connection_id
    `),
    detailed ? safeRows(sql`
      SELECT st.node_id, st.status, COUNT(*)::int AS total, COALESCE(AVG(st.duration_ms), 0)::int AS avg_ms
      FROM graph_run_steps st
      INNER JOIN graph_runs r ON r.id = st.run_id
      WHERE st.project_id = ${projectId} AND r.mode = 'live' AND r.created_at > NOW() - INTERVAL '24 hours'
      GROUP BY st.node_id, st.status
    `) : [],
    safeRows(sql`
      SELECT setting_key, value FROM project_settings
      WHERE project_id = ${projectId} AND setting_key IN ('review_chat_id', 'global_kill_switch', 'auto_publish_enabled')
    `),
    detailed ? batchPinnedHashes(projectId).catch(() => null) : null
  ]);

  const projectRow = projectRows[0];
  if (!projectRow) return null;
  const project = {
    id: s(projectRow.id),
    name: s(projectRow.name),
    status: s(projectRow.status),
    lastTickAt: t(projectRow.last_tick_at)
  };

  const names = new Map(connectionRows.map((row) => [s(row.id), s(row.name)] as [string, string]));
  const owners = new Map<string, string[]>();
  for (const row of connectionRows) {
    if (!row.published_version_id || !row.enabled) continue;
    for (const sourceId of list(row.source_ids)) owners.set(sourceId, [...(owners.get(sourceId) || []), s(row.id)]);
  }

  const sources: OverviewSource[] = sourceRows.map((row) => ({
    id: s(row.id),
    name: s(row.name),
    enabled: Boolean(row.enabled),
    kind: s(row.kind),
    intervalMinutes: n(row.poll_interval_minutes),
    status: s(row.last_status),
    error: row.last_error ? s(row.last_error) : null,
    lastFetchedAt: t(row.last_fetched_at),
    nextFetchAt: row.kind === "telegram" ? null : t(row.next_fetch_at),
    lastItems: n(row.last_item_count),
    lastInserted: n(row.last_inserted_count),
    owners: owners.get(s(row.id)) || [],
    unassigned: n(row.unassigned),
    processing: n(row.processing),
    review: n(row.review),
    failed: n(row.failed),
    scheduled: n(row.scheduled)
  }));
  const sourceMap = new Map(sources.map((item) => [item.id, item] as [string, OverviewSource]));

  const lastRuns = new Map<string, OverviewRun>();
  for (const row of lastRunRows) {
    lastRuns.set(s(row.connection_id), {
      id: s(row.id),
      status: s(row.status),
      mode: s(row.mode),
      error: row.error ? s(row.error) : null,
      createdAt: t(row.created_at),
      startedAt: t(row.started_at),
      finishedAt: t(row.finished_at),
      version: row.version === null || row.version === undefined ? null : n(row.version),
      title: row.title ? s(row.title) : null
    });
  }
  const counts = new Map<string, { ok24: number; failed24: number; active: number }>();
  for (const row of countRows) {
    counts.set(s(row.connection_id), { ok24: n(row.ok24), failed24: n(row.failed24), active: n(row.active) });
  }

  const dirty = new Map<string, boolean>();
  for (const row of connectionRows) {
    if (!row.published_version_id) continue;
    dirty.set(s(row.id), detailed && (!hashMap || hashMap.get(s(row.id)) !== s(row.hash)));
  }

  const connections: OverviewConnection[] = connectionRows.map((row) => {
    const id = s(row.id);
    const sourceIds = list(row.source_ids);
    const active = Boolean(row.published_version_id) && Boolean(row.enabled);
    const sharedWith = active
      ? [...new Set(sourceIds.flatMap((sourceId) => (owners.get(sourceId) || []).filter((other) => other !== id)))].map((other) => names.get(other) || other)
      : [];
    return {
      id,
      name: s(row.name),
      description: s(row.description),
      destinations: list(row.destination_names),
      enabled: Boolean(row.enabled),
      deliveryMode: s(row.delivery_mode) === "auto" ? "auto" : "manual",
      published: row.published_version_id
        ? { id: s(row.published_version_id), version: n(row.version), note: s(row.note), publishedAt: t(row.published_at) }
        : null,
      dirty: dirty.get(id) ?? false,
      sourceIds,
      sharedWith,
      lastRun: lastRuns.get(id) ?? null,
      counts: counts.get(id) ?? { ok24: 0, failed24: 0, active: 0 },
      unassigned: sourceIds.reduce((sum, sourceId) => sum + (sourceMap.get(sourceId)?.unassigned || 0), 0)
    };
  });

  const nodeStats: Record<string, NodeStat> = {};
  for (const row of stepRows) {
    const id = s(row.node_id);
    const stat = nodeStats[id] || (nodeStats[id] = { ok: 0, failed: 0, skipped: 0, running: 0, avgMs: 0 });
    const status = s(row.status);
    const total = n(row.total);
    if (status === "success") { stat.ok += total; stat.avgMs = n(row.avg_ms); }
    else if (status === "failed") stat.failed += total;
    else if (status === "skipped") stat.skipped += total;
    else if (status === "running" || status === "waiting") stat.running += total;
  }

  const totalsRow = totalRows[0] || {};
  const totals = {
    unassigned: n(totalsRow.unassigned),
    review: n(totalsRow.review),
    processing: n(totalsRow.processing),
    attention: n(totalsRow.attention),
    scheduled: n(totalsRow.scheduled)
  };

  const settings = new Map(settingRows.map((row) => [s(row.setting_key), row.value]));
  const configured = s(settings.get("review_chat_id")).trim();
  const automaticAllowed = s(settings.get("global_kill_switch")) === "false" && s(settings.get("auto_publish_enabled")) === "true";
  let legacyReview = "";
  if (projectId === "content-engine") {
    try { legacyReview = config.telegramAdminChatId; } catch { legacyReview = ""; }
  }
  const reviewChat = configured || legacyReview;

  const issues: OverviewIssue[] = [];
  const push = (level: OverviewIssue["level"], message: string, connectionId?: string) => issues.push({ level, message, connectionId });

  if (project.status !== "active") {
    push("error", project.status === "paused"
      ? "پروژه متوقف است؛ هیچ Connectionی اجرا نمی‌شود."
      : "پروژه هنوز فعال نشده است؛ زمان‌بند فقط پروژه‌های فعال را اجرا می‌کند.");
  } else {
    const tick = project.lastTickAt ? Date.parse(project.lastTickAt) : 0;
    if (!tick || Date.now() - tick > 20 * 60_000) push("warn", "زمان‌بند چند دقیقه است اجرا نشده؛ Cron یا GitHub Workflow را بررسی کن.");
  }
  for (const item of connections) {
    if (item.published && !item.enabled) push("info", `«${item.name}» منتشر شده ولی خاموش است.`, item.id);
    if (!item.published) push("info", `«${item.name}» هنوز منتشر نشده و روی هیچ خبری اجرا نمی‌شود.`, item.id);
    if (item.counts.failed24 > 0) push("warn", `«${item.name}» در ۲۴ ساعت اخیر ${item.counts.failed24.toLocaleString("fa-IR")} اجرای ناموفق داشته است.`, item.id);
    if (item.published && item.enabled && item.unassigned > 0) push("warn", `«${item.name}» ${item.unassigned.toLocaleString("fa-IR")} خبر بدون پردازش دارد که می‌توانی آزاد کنی.`, item.id);
  }
  for (const source of sources) {
    if (source.enabled && source.owners.length === 0) push("warn", `منبع «${source.name}» به هیچ Connection فعال و منتشرشده‌ای وصل نیست و دریافت نمی‌شود.`);
  }
  if (!automaticAllowed && connections.some((item) => item.published && item.enabled && item.deliveryMode === "auto")) {
    push("warn", "ارسال خودکار در تنظیمات پروژه متوقف است. خروجی‌های تازه برای تأیید دستی می‌روند.");
  }
  if (connections.some((item) => item.published && item.enabled) && !reviewChat) {
    push("info", "چت بازبینی تنظیم نشده است. پیش‌نویس‌ها را در صف خبر بررسی کن.");
  }
  const order: Record<OverviewIssue["level"], number> = { error: 0, warn: 1, info: 2 };
  issues.sort((a, b) => order[a.level] - order[b.level]);

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    detailed,
    project,
    reviewChat,
    automaticAllowed,
    totals,
    connections,
    sources,
    nodeStats,
    issues
  };
}
