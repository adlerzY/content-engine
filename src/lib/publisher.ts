import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { editArticleStatusMessage, editReviewMessage, escapeHtml, telegramRequest } from "@/lib/telegram";

const DEFAULT_PROJECT_ID = "content-engine";
type Routing = { ruleCount: number; auto: boolean; destinationIds: string[] };
type DestinationState = {
  id: string;
  hourly_limit: number | null;
  daily_limit: number | null;
  min_gap_minutes: number;
  window_start_hour: number;
  window_end_hour: number;
  allowed_days: unknown;
  local_hour: number;
  local_dow: number;
  hour_count: number;
  day_count: number;
  last_sent_ms: number | null;
};
type Candidate = {
  article_id: string;
  destination_id: string;
  chat_id: string;
  draft_title: string | null;
  draft_body: string | null;
  source_title: string;
  source_excerpt: string | null;
  link: string;
  origin_source_name: string | null;
};
export type DispatchSummary = { sent: number; failed: number; skipped: boolean; more: boolean };
const MAX_DELIVERY_ATTEMPTS = 5;

async function acquireLock(name: string, seconds: number): Promise<boolean> {
  const rows = await db()`
    INSERT INTO job_locks (name, locked_until)
    VALUES (${name}, NOW() + make_interval(secs => ${seconds}))
    ON CONFLICT (name) DO UPDATE
      SET locked_until = EXCLUDED.locked_until
      WHERE job_locks.locked_until < NOW()
    RETURNING name
  `;
  return rows.length > 0;
}

async function releaseLock(name: string): Promise<void> {
  await db()`UPDATE job_locks SET locked_until = NOW() WHERE name = ${name}`;
}

export async function readSwitch(key: string, fallback: boolean, projectId = DEFAULT_PROJECT_ID): Promise<boolean> {
  const rows = await db()`
    SELECT value FROM project_settings
    WHERE project_id = ${projectId} AND setting_key = ${key} LIMIT 1
  ` as unknown as Array<{ value: unknown }>;
  if (!rows[0]) return fallback;
  const value = rows[0].value;
  return value === true || value === "true";
}

export async function ensureDefaultDestination(projectId = DEFAULT_PROJECT_ID): Promise<void> {
  const rows = await db()`
    SELECT 1 FROM destinations WHERE project_id = ${projectId} LIMIT 1
  `;
  if (rows.length > 0 || projectId !== DEFAULT_PROJECT_ID || !config.telegramChannelId) return;
  await db()`
    INSERT INTO destinations (id, project_id, name, chat_id, is_default)
    VALUES ('default', ${projectId}, 'کانال پیش‌فرض', ${config.telegramChannelId}, TRUE)
    ON CONFLICT (id) DO NOTHING
  `;
}

export async function resolveRouting(sourceId: string | null, projectId = DEFAULT_PROJECT_ID): Promise<Routing> {
  await ensureDefaultDestination(projectId);
  const rules = await db()`
    SELECT r.id, r.mode,
           COALESCE((
             SELECT json_agg(d.id)
             FROM rule_destinations rd
             INNER JOIN destinations d
               ON d.id = rd.destination_id
              AND d.project_id = rd.project_id
              AND d.project_id = ${projectId}
              AND d.enabled = TRUE
             WHERE rd.rule_id = r.id AND rd.project_id = ${projectId}
           ), '[]'::json) AS destination_ids
    FROM publish_rules r
    WHERE r.project_id = ${projectId}
      AND r.enabled = TRUE AND r.mode <> 'paused'
      AND (
        r.all_sources = TRUE
        OR EXISTS (
          SELECT 1 FROM rule_sources rs
          WHERE rs.rule_id = r.id AND rs.project_id = ${projectId}
            AND rs.source_id = ${sourceId}::text
        )
      )
  ` as unknown as Array<{ id: string; mode: string; destination_ids: unknown }>;

  const destinationIds = [...new Set(rules.flatMap((rule) =>
    Array.isArray(rule.destination_ids) ? rule.destination_ids.map(String) : []
  ))];
  const autoEnabled = await readSwitch("auto_publish_enabled", false, projectId);
  const killSwitch = await readSwitch("global_kill_switch", true, projectId);
  const auto = rules.length > 0 && rules.every((rule) => rule.mode === "auto") && autoEnabled && !killSwitch;
  return { ruleCount: rules.length, auto, destinationIds };
}

export async function enqueueArticle(
  articleId: string,
  origin: "manual" | "auto",
  fromStatuses: string[],
  requestedProjectId?: string
): Promise<number> {
  const sql = db();
  const articleRows = await sql`
    SELECT project_id, origin_source_id, review_chat_id, review_message_id,
           COALESCE(draft_title, source_title) AS title
    FROM articles WHERE id = ${articleId}
      AND (${requestedProjectId ?? null}::text IS NULL OR project_id = ${requestedProjectId ?? null})
    LIMIT 1
  ` as unknown as Array<{
    project_id: string;
    origin_source_id: string | null;
    review_chat_id: string | null;
    review_message_id: number | string | null;
    title: string;
  }>;
  const article = articleRows[0];
  if (!article) throw new Error("خبر پیدا نشد یا به این پروژه تعلق ندارد.");
  const projectId = article.project_id;
  const routing = await resolveRouting(article.origin_source_id, projectId);
  let destinationIds = routing.destinationIds;
  if (destinationIds.length === 0) {
    const defaults = await sql`
      SELECT id FROM destinations
      WHERE project_id = ${projectId} AND enabled = TRUE AND is_default = TRUE
    ` as unknown as Array<{ id: string }>;
    destinationIds = defaults.map((row) => row.id);
  }
  if (destinationIds.length === 0) throw new Error("هیچ مقصد فعالی برای انتشار در این پروژه تعریف نشده است.");

  const rows = await sql`
    WITH moved AS (
      UPDATE articles
      SET status = 'scheduled', error_message = NULL, updated_at = NOW()
      WHERE id = ${articleId} AND project_id = ${projectId}
        AND status IN (SELECT jsonb_array_elements_text(${JSON.stringify(fromStatuses)}::jsonb))
      RETURNING id, project_id
    )
    INSERT INTO article_deliveries (article_id, destination_id, project_id, origin, status, attempts, error_message, queued_at, updated_at)
    SELECT moved.id, dest.value, moved.project_id, ${origin}::text, 'queued', 0, NULL, NOW(), NOW()
    FROM moved
    CROSS JOIN jsonb_array_elements_text(${JSON.stringify(destinationIds)}::jsonb) AS dest(value)
    INNER JOIN destinations d ON d.id = dest.value AND d.project_id = moved.project_id AND d.enabled = TRUE
    ON CONFLICT (article_id, destination_id) DO UPDATE
      SET project_id = EXCLUDED.project_id, origin = EXCLUDED.origin,
          status = 'queued', attempts = 0, error_message = NULL,
          queued_at = NOW(), updated_at = NOW()
      WHERE article_deliveries.project_id = EXCLUDED.project_id
    RETURNING destination_id
  `;
  if (rows.length === 0) throw new Error("وضعیت خبر تغییر کرده یا مقصدهای انتخاب‌شده به این پروژه تعلق ندارند.");

  if (article.review_chat_id && article.review_message_id) {
    try {
      await telegramRequest("editMessageText", {
        chat_id: article.review_chat_id,
        message_id: Number(article.review_message_id),
        text: `⏳ <b>خبر در صف انتشار قرار گرفت</b>\n\n${escapeHtml(article.title)}\n\nتعداد مقصدها: ${rows.length}`,
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [] }
      });
    } catch (error) {
      console.error("Could not update the review message:", error instanceof Error ? error.message : error);
    }
  }
  return rows.length;
}

function isOpen(state: DestinationState, nowMs: number): boolean {
  const days = Array.isArray(state.allowed_days) ? state.allowed_days.map(Number) : [0, 1, 2, 3, 4, 5, 6];
  if (!days.includes(state.local_dow)) return false;
  const start = state.window_start_hour;
  const end = state.window_end_hour;
  const hour = state.local_hour;
  const inWindow = start < end ? hour >= start && hour < end : hour >= start || hour < end;
  if (!inWindow) return false;
  if (state.hourly_limit !== null && state.hour_count >= state.hourly_limit) return false;
  if (state.daily_limit !== null && state.day_count >= state.daily_limit) return false;
  if (state.min_gap_minutes > 0 && state.last_sent_ms !== null && nowMs - state.last_sent_ms < state.min_gap_minutes * 60_000) return false;
  return true;
}

function renderPost(item: Candidate): string {
  const title = (item.draft_title || item.source_title).slice(0, 180);
  const body = (item.draft_body || item.source_excerpt || "").slice(0, 3_000);
  const label = item.origin_source_name ? `منبع اصلی: ${item.origin_source_name}` : "منبع اصلی";
  return `<b>${escapeHtml(title)}</b>\n\n${escapeHtml(body)}\n\n<a href="${escapeHtml(item.link)}">${escapeHtml(label)}</a>`;
}

async function finalizeArticle(articleId: string, projectId: string): Promise<void> {
  const sql = db();
  const rows = await sql`
    SELECT status, COUNT(*)::int AS total
    FROM article_deliveries
    WHERE article_id = ${articleId} AND project_id = ${projectId}
    GROUP BY status
  ` as unknown as Array<{ status: string; total: number }>;
  const count = (statuses: string[]) => rows.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + Number(row.total), 0);
  if (count(["queued", "sending", "failed"]) > 0) return;

  if (count(["sent"]) > 0) {
    const published = await sql`
      UPDATE articles AS a
      SET status = 'published', published_chat_id = src.chat_id, published_message_id = src.message_id,
          published_at_actual = NOW(), error_message = NULL, updated_at = NOW()
      FROM (
        SELECT d.chat_id, del.message_id
        FROM article_deliveries del
        INNER JOIN destinations d ON d.id = del.destination_id AND d.project_id = del.project_id
        WHERE del.article_id = ${articleId} AND del.project_id = ${projectId} AND del.status = 'sent'
        ORDER BY del.sent_at ASC LIMIT 1
      ) AS src
      WHERE a.id = ${articleId} AND a.project_id = ${projectId} AND a.status = 'scheduled'
      RETURNING a.id, a.review_chat_id, a.review_message_id, COALESCE(a.draft_title, a.source_title) AS title
    ` as unknown as Array<{ id: string; review_chat_id: string | null; review_message_id: number | string | null; title: string }>;
    const article = published[0];
    if (article?.review_chat_id && article.review_message_id) {
      try {
        const message = await editArticleStatusMessage(article.review_chat_id, Number(article.review_message_id), article.id, "published", article.title);
        await sql`
          UPDATE articles SET review_chat_id = ${String(message.chat.id)}, review_message_id = ${message.message_id}, updated_at = NOW()
          WHERE id = ${article.id} AND project_id = ${projectId} AND status = 'published'
        `;
      } catch (error) {
        console.error("Could not update the published status message:", error instanceof Error ? error.message : error);
      }
    }
    return;
  }

  const reverted = await sql`
    UPDATE articles
    SET status = 'pending_review', updated_at = NOW(),
        error_message = 'انتشار در تمام مقصدها ناموفق بود. پس از رفع مشکل دوباره تأیید کن.'
    WHERE id = ${articleId} AND project_id = ${projectId} AND status = 'scheduled'
    RETURNING id, review_chat_id, review_message_id, link, ai_mode,
              COALESCE(draft_title, source_title) AS title,
              COALESCE(draft_body, source_excerpt, '') AS body
  ` as unknown as Array<{
    id: string; review_chat_id: string | null; review_message_id: number | string | null;
    link: string; ai_mode: string; title: string; body: string;
  }>;
  const article = reverted[0];
  if (article?.review_chat_id && article.review_message_id) {
    try {
      await editReviewMessage(article.review_chat_id, Number(article.review_message_id), article.id, {
        title: article.title, body: article.body, link: article.link, aiMode: article.ai_mode
      });
    } catch (error) {
      console.error("Could not restore the review message:", error instanceof Error ? error.message : error);
    }
  }
}

export async function dispatchDeliveries(options: { articleId?: string; max?: number; projectId?: string } = {}): Promise<DispatchSummary> {
  const max = Math.max(1, Math.min(20, options.max ?? 1));
  const articleId = options.articleId ?? null;
  let projectId = options.projectId || DEFAULT_PROJECT_ID;
  if (articleId && !options.projectId) {
    const articleRows = await db()`SELECT project_id FROM articles WHERE id = ${articleId} LIMIT 1` as unknown as Array<{ project_id: string }>;
    projectId = articleRows[0]?.project_id || DEFAULT_PROJECT_ID;
  }
  const lockName = `delivery-dispatch:${projectId}`;
  const sql = db();
  if (!(await acquireLock(lockName, 45))) return { sent: 0, failed: 0, skipped: true, more: false };

  let sent = 0;
  let failed = 0;
  const touched = new Set<string>();
  try {
    await sql`
      UPDATE article_deliveries
      SET status = 'failed', error_message = 'Recovered an interrupted delivery attempt.', updated_at = NOW()
      WHERE project_id = ${projectId} AND status = 'sending' AND updated_at < NOW() - INTERVAL '5 minutes'
    `;
    const killSwitch = await readSwitch("global_kill_switch", true, projectId);
    const stateRows = await sql`
      SELECT d.id, d.hourly_limit, d.daily_limit, d.min_gap_minutes,
             d.window_start_hour, d.window_end_hour, d.allowed_days,
             EXTRACT(HOUR FROM NOW() AT TIME ZONE d.timezone)::int AS local_hour,
             EXTRACT(DOW FROM NOW() AT TIME ZONE d.timezone)::int AS local_dow,
             (SELECT COUNT(*)::int FROM article_deliveries x
               WHERE x.project_id = d.project_id AND x.destination_id = d.id AND x.status = 'sent'
                 AND x.sent_at > NOW() - INTERVAL '1 hour') AS hour_count,
             (SELECT COUNT(*)::int FROM article_deliveries x
               WHERE x.project_id = d.project_id AND x.destination_id = d.id AND x.status = 'sent'
                 AND x.sent_at >= date_trunc('day', NOW() AT TIME ZONE d.timezone) AT TIME ZONE d.timezone) AS day_count,
             (SELECT (EXTRACT(EPOCH FROM MAX(x.sent_at)) * 1000)::float8 FROM article_deliveries x
               WHERE x.project_id = d.project_id AND x.destination_id = d.id AND x.status = 'sent') AS last_sent_ms
      FROM destinations d
      WHERE d.project_id = ${projectId} AND d.enabled = TRUE
    ` as unknown as Array<DestinationState & { last_sent_ms: number | string | null }>;
    const states = new Map<string, DestinationState>(stateRows.map((row) => [row.id, {
      ...row,
      hour_count: Number(row.hour_count), day_count: Number(row.day_count),
      local_hour: Number(row.local_hour), local_dow: Number(row.local_dow),
      min_gap_minutes: Number(row.min_gap_minutes), window_start_hour: Number(row.window_start_hour),
      window_end_hour: Number(row.window_end_hour),
      last_sent_ms: row.last_sent_ms === null ? null : Number(row.last_sent_ms)
    }]));
    const candidates = await sql`
      SELECT del.article_id, del.destination_id, d.chat_id,
             a.draft_title, a.draft_body, a.source_title, a.source_excerpt,
             a.link, a.origin_source_name
      FROM article_deliveries del
      INNER JOIN articles a ON a.id = del.article_id AND a.project_id = del.project_id AND a.status = 'scheduled'
      INNER JOIN destinations d ON d.id = del.destination_id AND d.project_id = del.project_id AND d.enabled = TRUE
      WHERE del.project_id = ${projectId}
        AND (
          del.status = 'queued'
          OR (del.status = 'failed' AND del.updated_at <= NOW() - make_interval(mins => LEAST(60, POWER(2, LEAST(del.attempts, 6))::int)))
        )
        AND (${articleId}::text IS NULL OR del.article_id = ${articleId}::text)
        AND (${killSwitch}::boolean = FALSE OR del.origin <> 'auto')
      ORDER BY del.queued_at ASC, del.created_at ASC
      LIMIT 80
    ` as unknown as Candidate[];

    for (const item of candidates) {
      if (sent + failed >= max) break;
      const state = states.get(item.destination_id);
      if (!state || !isOpen(state, Date.now())) continue;
      const claim = await sql`
        UPDATE article_deliveries
        SET status = 'sending', attempts = attempts + 1, updated_at = NOW()
        WHERE article_id = ${item.article_id} AND destination_id = ${item.destination_id}
          AND project_id = ${projectId} AND status IN ('queued', 'failed')
        RETURNING attempts
      ` as unknown as Array<{ attempts: number }>;
      if (!claim.length) continue;
      const attempts = Number(claim[0].attempts);
      touched.add(item.article_id);
      try {
        const message = await telegramRequest<{ message_id: number; chat: { id: number } }>("sendMessage", {
          chat_id: item.chat_id, text: renderPost(item), parse_mode: "HTML",
          link_preview_options: { is_disabled: false }
        }, 15_000);
        await sql`
          UPDATE article_deliveries
          SET status = 'sent', message_id = ${message.message_id}, sent_at = NOW(), error_message = NULL, updated_at = NOW()
          WHERE article_id = ${item.article_id} AND destination_id = ${item.destination_id} AND project_id = ${projectId}
        `;
        await sql`
          UPDATE destinations
          SET last_status = 'ok', last_error = NULL, last_published_at = NOW(), updated_at = NOW()
          WHERE id = ${item.destination_id} AND project_id = ${projectId}
        `;
        state.hour_count += 1; state.day_count += 1; state.last_sent_ms = Date.now(); sent += 1;
      } catch (error) {
        const reason = (error instanceof Error ? error.message : "Unknown Telegram publishing error").slice(0, 600);
        const nextStatus = attempts >= MAX_DELIVERY_ATTEMPTS ? "dead" : "failed";
        await sql`
          UPDATE article_deliveries SET status = ${nextStatus}, error_message = ${reason}, updated_at = NOW()
          WHERE article_id = ${item.article_id} AND destination_id = ${item.destination_id} AND project_id = ${projectId}
        `;
        await sql`
          UPDATE destinations SET last_status = 'error', last_error = ${reason}, updated_at = NOW()
          WHERE id = ${item.destination_id} AND project_id = ${projectId}
        `;
        failed += 1;
      }
    }

    for (const id of touched) {
      try { await finalizeArticle(id, projectId); }
      catch (error) { console.error("Article finalization failed:", error instanceof Error ? error.message : error); }
    }
    const moreRows = await sql`
      SELECT EXISTS (SELECT 1 FROM article_deliveries WHERE project_id = ${projectId} AND status IN ('queued', 'failed')) AS more
    ` as unknown as Array<{ more: boolean }>;
    return { sent, failed, skipped: false, more: Boolean(moreRows[0]?.more) };
  } finally {
    await releaseLock(lockName);
  }
}

export function newId(): string { return randomUUID(); }
