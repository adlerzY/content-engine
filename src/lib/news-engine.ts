import { ensureChannelSchema } from "./telegram-source";
import { normalizeChannelGroup, type InboxPart } from "./telegram-item";
import { createHash } from "node:crypto";
import { request as httpsRequest, type RequestOptions as HttpsRequestOptions } from "node:https";
import Parser from "rss-parser";
import { load } from "cheerio";
import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { fetchWowheadArticles } from "@/lib/wowhead";
import { escapeHtml, telegramRequest } from "@/lib/telegram";
import { resolveSafeFeedUrl, type PublicFeedAddress } from "@/lib/feed-security";
import type { FeedArticle } from "@/lib/types";
import { dispatchDeliveries } from "@/lib/publisher";
import { purgeWorkflowHistory } from "@/lib/workflow/store";
import { startLiveRunsForArticle, tickWorkflows } from "@/lib/workflow/executor";
import { ensureWorkflowSchema } from "@/lib/workflow/schema";
import { sendReviewMirrors } from "@/lib/review-mirrors";
import { sweep as sweepMediaJobs } from "@/lib/tg-downloader";

type NewsSource = {
  id: string;
  project_id: string;
  name: string;
  kind: string;
  feed_url: string;
  enabled: boolean;
  poll_interval_minutes: number;
  include_keywords: unknown;
  exclude_keywords: unknown;
  retention_days: number | null;
};

type QueueArticle = {
  id: string;
  link: string;
  source_title: string;
  source_excerpt: string | null;
  draft_title: string | null;
  draft_body: string | null;
  ai_mode: string;
  attempt_count: number;
  origin_source_name: string | null;
  origin_source_id: string | null;
  destination_name: string | null;
};

type IngestResult = {
  sourceId: string;
  sourceName: string;
  status: "completed" | "failed" | "skipped";
  scanned: number;
  inserted: number;
  error?: string;
};

const rssParser = new Parser({
  timeout: 12_000,
  customFields: {
    item: [
      ["content:encoded", "contentEncoded"],
      ["media:content", "mediaContent"],
      ["media:thumbnail", "mediaThumbnail"]
    ]
  }
});

const MAX_FEED_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const SOURCE_BATCH_SIZE = 1;
const LEGACY_QUEUE_KEY = "wowhead";

async function requestPinnedFeed(url: URL, addresses: PublicFeedAddress[], timeoutMs: number): Promise<{
  status: number;
  location: string | null;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const pinnedLookup: NonNullable<HttpsRequestOptions["lookup"]> = (_hostname, options, callback) => {
      const family = options.family;
      const candidates = (family ? addresses.filter((item) => item.family === family) : [...addresses].sort((a, b) => a.family - b.family));
      if (!candidates.length) {
        callback(new Error("No validated public address is available for this feed host."), "", 0);
        return;
      }
      if (options.all) callback(null, candidates);
      else callback(null, candidates[0].address, candidates[0].family);
    };

    const request = httpsRequest({
      protocol: "https:",
      hostname: url.hostname,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      servername: url.hostname,
      lookup: pinnedLookup,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "user-agent": "ContentEngine/1.0 (+RSS news reader)",
        accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8"
      }
    }, (response) => {
      const status = response.statusCode || 0;
      const location = typeof response.headers.location === "string" ? response.headers.location : null;
      if ([301, 302, 303, 307, 308].includes(status) || status < 200 || status >= 300) {
        response.resume();
        resolve({ status, location, body: "" });
        return;
      }

      const contentLength = Number(response.headers["content-length"] || 0);
      if (contentLength > MAX_FEED_BYTES) {
        response.destroy();
        reject(new Error("حجم پاسخ فید از ۵ مگابایت بیشتر است."));
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      response.on("data", (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += bytes.byteLength;
        if (totalBytes > MAX_FEED_BYTES) {
          response.destroy(new Error("حجم پاسخ فید از ۵ مگابایت بیشتر است."));
          return;
        }
        chunks.push(bytes);
      });
      response.on("end", () => {
        resolve({ status, location, body: Buffer.concat(chunks).toString("utf8") });
      });
      response.on("aborted", () => reject(new Error("Feed response was aborted.")));
      response.on("error", reject);
    });

    request.setTimeout(timeoutMs, () => request.destroy(new Error("Feed request timed out.")));
    request.on("error", reject);
    request.end();
  });
}

async function downloadFeed(rawUrl: string): Promise<string> {
  let currentUrl = rawUrl;
  const deadline = Date.now() + 12_000;

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 500) throw new Error("مهلت دریافت فید به پایان رسید.");
    const validated = await resolveSafeFeedUrl(currentUrl);
    const response = await requestPinnedFeed(validated.url, validated.addresses, Math.min(7_500, remaining));

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (!response.location || redirectCount === MAX_REDIRECTS) {
        throw new Error("تعداد تغییرمسیرهای فید بیش از حد مجاز است.");
      }
      currentUrl = new URL(response.location, validated.url).toString();
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Feed returned HTTP ${response.status}.`);
    }
    if (!/<\s*(?:rss|rdf:RDF|feed)\b/i.test(response.body.slice(0, 20_000))) {
      throw new Error("پاسخ دریافت‌شده ساختار RSS یا Atom معتبر ندارد.");
    }
    return response.body;
  }

  throw new Error("دریافت فید به پایان نرسید.");
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function stripHtml(value: string): string {
  if (!value) return "";
  const $ = load(value);
  $("script, style, noscript, iframe, object, embed, form, svg").remove();
  return $.root().text().replace(/\s+/g, " ").trim();
}

function safeArticleUrl(value: unknown): string | null {
  const raw = textValue(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!(["https:", "http:"].includes(url.protocol)) || !url.hostname) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function safeImageUrl(value: unknown): string | null {
  const raw = textValue(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function getItemImage(item: Record<string, unknown>): string | null {
  const enclosure = item.enclosure as { url?: string } | undefined;
  const media = item.mediaContent as { url?: string; $?: { url?: string } } | undefined;
  const thumbnail = item.mediaThumbnail as { url?: string; $?: { url?: string } } | undefined;
  return (
    safeImageUrl(enclosure?.url) ||
    safeImageUrl(media?.url || media?.$?.url) ||
    safeImageUrl(thumbnail?.url || thumbnail?.$?.url)
  );
}

async function fetchGenericRssArticles(source: NewsSource): Promise<FeedArticle[]> {
  const xml = await downloadFeed(source.feed_url);
  const parsed = await rssParser.parseString(xml);
  const items = (parsed.items || []) as unknown as Array<Record<string, unknown>>;

  return items.flatMap((item) => {
    const title = stripHtml(textValue(item.title));
    const link = safeArticleUrl(item.link);
    if (!title || !link) return [];

    const content =
      textValue(item.contentEncoded) || textValue(item.content) ||
      textValue(item.contentSnippet) || textValue(item.description) ||
      textValue(item.summary);
    const excerpt = stripHtml(content).slice(0, 2_500);
    const guid = textValue(item.guid) || textValue(item.id) || link;
    const publishedRaw = textValue(item.isoDate) || textValue(item.pubDate) || textValue(item.published);
    const parsedDate = publishedRaw ? new Date(publishedRaw) : null;
    const publishedAt = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null;
    const id = createHash("sha256").update(`${source.id}:${guid}`).digest("hex").slice(0, 32);

    return [{ id, guid, link, title, excerpt, imageUrl: getItemImage(item), publishedAt }];
  }).sort((a, b) => {
    if (a.publishedAt && b.publishedAt) return b.publishedAt.getTime() - a.publishedAt.getTime();
    if (a.publishedAt) return -1;
    if (b.publishedAt) return 1;
    return 0;
  });
}

function stringArray(value: unknown): string[] {
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value) as unknown; } catch { parsed = []; }
  }
  return Array.isArray(parsed)
    ? parsed.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean)
    : [];
}

function filterReason(source: NewsSource, article: FeedArticle): string | null {
  const haystack = `${article.title}\n${article.excerpt}`.toLocaleLowerCase();
  const excluded = stringArray(source.exclude_keywords).find((word) => haystack.includes(word.toLocaleLowerCase()));
  if (excluded) return `فیلتر کلمه غیرمجاز: ${excluded}`;
  const included = stringArray(source.include_keywords);
  if (included.length > 0 && !included.some((word) => haystack.includes(word.toLocaleLowerCase()))) {
    return "هیچ‌یک از کلمات مجاز در عنوان یا متن خبر پیدا نشد.";
  }
  return null;
}

type IncomingArticle = FeedArticle & {
  media?: Record<string, unknown>[];
  tags?: string[];
};

async function insertFeedArticles(projectId: string, source: NewsSource, articles: IncomingArticle[], updates: string[] = []): Promise<number> {
  if (!articles.length) return 0;

  const dedupDaysRows = await db()`
    SELECT value FROM project_settings
    WHERE project_id = ${projectId} AND setting_key = 'dedup_retention_days' LIMIT 1
  ` as unknown as Array<{ value: number | string }>;
  const configuredDedupDays = Number(dedupDaysRows[0]?.value ?? 365);
  const dedupDays = Number.isInteger(configuredDedupDays)
    ? Math.min(730, Math.max(30, configuredDedupDays))
    : 365;

  // A feed can repeat the same story under different GUIDs. De-duplicate the
  // current batch by GUID, canonical URL, and a conservative content hash too.
  const seenFingerprints = new Set<string>();
  const uniqueArticles = articles.filter((article) => {
    const guid = (article.guid || article.link).trim();
    const link = article.link.trim();
    const excerpt = article.excerpt || "";
    const fingerprints = [
      guid ? createHash("md5").update(`guid:${guid}`).digest("hex") : "",
      link ? createHash("md5").update(`url:${link}`).digest("hex") : "",
      excerpt.length >= 100
        ? createHash("md5").update(`content:${article.title.toLowerCase()}|${excerpt.toLowerCase()}`).digest("hex")
        : ""
    ].filter(Boolean);
    if (!guid || !link || fingerprints.some((fingerprint) => seenFingerprints.has(fingerprint))) return false;
    for (const fingerprint of fingerprints) seenFingerprints.add(fingerprint);
    return true;
  });

  const payload = uniqueArticles.map((article) => {
    const excerpt = article.excerpt || "";
    return {
      id: article.id,
      project_id: projectId,
      source_id: source.id,
      source_name: source.name,
      fingerprint_guid: createHash("md5").update(`guid:${article.guid || article.link}`).digest("hex"),
      fingerprint_url: createHash("md5").update(`url:${article.link}`).digest("hex"),
      fingerprint_content: excerpt.length >= 100
        ? createHash("md5").update(`content:${article.title.toLowerCase()}|${excerpt.toLowerCase()}`).digest("hex")
        : null,
      guid: article.guid,
      link: article.link,
      title: article.title,
      excerpt,
      image_url: article.imageUrl,
      published_at: article.publishedAt?.toISOString() ?? null,
      media: article.media ?? null,
      tags: article.tags ?? null,
      filter_reason: filterReason(source, article)
    };
  });

  if (!payload.length) return 0;

  const inserted = await db()`
    WITH locked AS MATERIALIZED (
      SELECT t.update_id FROM telegram_source_posts t
      WHERE t.project_id = ${projectId} AND t.source_id = ${source.id} AND t.processed_at IS NULL
        AND t.update_id IN (SELECT value::bigint FROM jsonb_array_elements_text(${JSON.stringify(updates)}::jsonb))
      FOR UPDATE
    ), accepted AS (
      UPDATE telegram_source_posts t SET processed_at = NOW(), content = '', media = NULL
      WHERE t.project_id = ${projectId} AND t.source_id = ${source.id}
        AND t.update_id IN (SELECT update_id FROM locked)
        AND (SELECT COUNT(*) FROM locked) = ${updates.length}
      RETURNING update_id
    ), feed_items AS (
      SELECT *
      FROM jsonb_to_recordset(${JSON.stringify(payload)}::jsonb) AS item(
        id text,
        project_id text,
        source_id text,
        source_name text,
        fingerprint_guid text,
        fingerprint_url text,
        fingerprint_content text,
        guid text,
        link text,
        title text,
        excerpt text,
        image_url text,
        published_at timestamptz,
        media jsonb,
        tags jsonb,
        filter_reason text
      )
      WHERE (SELECT COUNT(*) FROM accepted) = ${updates.length}
    ), all_fingerprints AS (
      SELECT project_id, source_id, fingerprint_guid AS fingerprint FROM feed_items
      UNION
      SELECT project_id, source_id, fingerprint_url AS fingerprint FROM feed_items
      UNION
      SELECT project_id, source_id, fingerprint_content AS fingerprint
      FROM feed_items WHERE fingerprint_content IS NOT NULL
    ), refreshed AS (
      UPDATE article_dedup_registry AS registry
      SET last_seen_at = NOW(), expires_at = NOW() + make_interval(days => ${dedupDays})
      FROM all_fingerprints AS incoming
      WHERE registry.project_id = incoming.project_id
        AND registry.source_id = incoming.source_id
        AND registry.fingerprint = incoming.fingerprint
        AND registry.expires_at > NOW()
      RETURNING registry.source_id, registry.fingerprint
    ), new_items AS (
      SELECT item.*
      FROM feed_items AS item
      WHERE NOT EXISTS (
        SELECT 1
        FROM article_dedup_registry AS registry
        WHERE registry.project_id = item.project_id
          AND registry.source_id = item.source_id
          AND registry.expires_at > NOW()
          AND registry.fingerprint IN (
            item.fingerprint_guid,
            item.fingerprint_url,
            item.fingerprint_content
          )
      )
    ), fingerprints AS (
      SELECT project_id, source_id, fingerprint_guid AS fingerprint, guid, link, id FROM new_items
      UNION
      SELECT project_id, source_id, fingerprint_url AS fingerprint, guid, link, id FROM new_items
      UNION
      SELECT project_id, source_id, fingerprint_content AS fingerprint, guid, link, id
      FROM new_items WHERE fingerprint_content IS NOT NULL
    ), registered AS (
      INSERT INTO article_dedup_registry (
        project_id, source_id, fingerprint, guid, canonical_url, article_id, expires_at
      )
      SELECT project_id, source_id, fingerprint, guid, link, id,
             NOW() + make_interval(days => ${dedupDays})
      FROM fingerprints
      ON CONFLICT (project_id, source_id, fingerprint) DO UPDATE
        SET last_seen_at = NOW(), expires_at = EXCLUDED.expires_at
      RETURNING source_id, fingerprint
    ), inserted_articles AS (
      INSERT INTO articles (
        id, project_id, source_key, origin_source_id, origin_source_name,
        guid, link, source_title, source_excerpt, image_url,
        published_at, status, error_message, workflow_media, workflow_tags
      )
      SELECT
        item.id,
        item.project_id,
        ${source.kind === "telegram" ? "telegram" : LEGACY_QUEUE_KEY},
        item.source_id,
        item.source_name,
        item.guid,
        item.link,
        item.title,
        item.excerpt,
        item.image_url,
        item.published_at,
        CASE WHEN item.filter_reason IS NULL THEN 'discovered' ELSE 'filtered' END,
        item.filter_reason, item.media, item.tags
      FROM new_items AS item
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    )
    SELECT id FROM inserted_articles
  `;

  return inserted.length;
}

// The scheduler holds its normal project lock. Coalesce album updates, then
// acknowledge the exact revisions in the same SQL statement as article creation.
export async function flushChannelSource(projectId: string): Promise<IngestResult | null> {
  const sql = db();
  const rows = await sql`
    WITH ready AS (
      SELECT t.source_id, t.group_key, MIN(t.published_at) AS first_at
      FROM telegram_source_posts t
      JOIN news_sources s ON s.id = t.source_id AND s.project_id = t.project_id AND s.kind = 'telegram'
      JOIN workspace_projects p ON p.id = t.project_id AND p.status = 'active'
      WHERE t.project_id = ${projectId} AND t.processed_at IS NULL AND s.enabled AND s.archived_at IS NULL
      GROUP BY t.source_id, t.group_key HAVING MAX(t.ready_at) <= NOW()
    ), batch AS (
      SELECT * FROM ready WHERE source_id = (SELECT source_id FROM ready ORDER BY first_at LIMIT 1)
      ORDER BY first_at LIMIT 10
    )
    SELECT s.id, s.project_id, s.name, s.kind, s.feed_url, s.enabled, s.poll_interval_minutes,
           s.include_keywords, s.exclude_keywords, s.retention_days, b.group_key,
           jsonb_agg(jsonb_build_object('update_id', t.update_id::text, 'message_id', t.message_id::text,
             'media', t.media, 'link', t.link, 'content', t.content, 'published_at', t.published_at)
             ORDER BY t.message_id) AS parts
    FROM batch b JOIN news_sources s ON s.id = b.source_id AND s.project_id = ${projectId}
    JOIN telegram_source_posts t ON t.project_id = s.project_id AND t.source_id = s.id
      AND t.group_key = b.group_key AND t.processed_at IS NULL
    GROUP BY s.id, b.group_key
  ` as unknown as (NewsSource & { group_key: string; parts: (InboxPart & { update_id: string })[] })[];
  const source = rows[0];
  if (!source) return null;
  const items = rows.map((row) => {
    const item = normalizeChannelGroup(row.group_key, row.parts);
    return { ...item, id: createHash("sha256").update(`${projectId}:${row.id}:${item.guid}`).digest("hex").slice(0, 32) };
  });
  const updates = rows.flatMap((row) => row.parts.map((part) => part.update_id));
  const inserted = await insertFeedArticles(projectId, source, items, updates);
  await sql`
    WITH refreshed AS (
      UPDATE news_sources SET last_status = 'success', last_error = NULL, last_fetched_at = NOW(),
        last_item_count = ${items.length}, last_inserted_count = ${inserted}, updated_at = NOW()
      WHERE id = ${source.id} AND project_id = ${projectId}
    )
    INSERT INTO automation_runs (project_id, source_key, source_id, status, scanned_count, inserted_count, finished_at)
    VALUES (${projectId}, 'telegram', ${source.id}, 'completed', ${items.length}, ${inserted}, NOW())
  `;
  return { sourceId: source.id, sourceName: source.name, status: "completed", scanned: items.length, inserted };
}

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

async function ingestSource(source: NewsSource): Promise<IngestResult> {
  const sql = db();
  let runId: number | string | null = null;
  let scanned = 0;
  let inserted = 0;

  try {
    const runRows = await sql`
      INSERT INTO automation_runs (project_id, source_key, source_id, status)
      VALUES (${source.project_id}, ${LEGACY_QUEUE_KEY}, ${source.id}, 'running')
      RETURNING id
    `;
    runId = runRows[0]?.id ?? null;

    // Preserve Wowhead's stricter parser and URL validation. Other RSS/Atom feeds
    // use the generic parser after the public-host SSRF checks above.
    const articles = source.id === "wowhead"
      ? await fetchWowheadArticles(source.feed_url)
      : await fetchGenericRssArticles(source);

    scanned = articles.length;
    const projectArticles = articles.map((article) => ({
      ...article,
      id: createHash("sha256").update(`${source.project_id}:${source.id}:${article.guid || article.link}`).digest("hex").slice(0, 32)
    }));
    inserted = await insertFeedArticles(source.project_id, source, projectArticles);

    await sql`
      UPDATE news_sources
      SET last_status = 'success', last_error = NULL,
          last_fetched_at = NOW(), next_fetch_at = NOW() + make_interval(mins => ${source.poll_interval_minutes}),
          last_item_count = ${scanned}, last_inserted_count = ${inserted}, updated_at = NOW()
      WHERE id = ${source.id} AND project_id = ${source.project_id}
    `;

    if (runId !== null) {
      await sql`
        UPDATE automation_runs
        SET status = 'completed', scanned_count = ${scanned},
            inserted_count = ${inserted}, finished_at = NOW(), error_message = NULL
        WHERE id = ${runId} AND project_id = ${source.project_id}
      `;
    }

    return { sourceId: source.id, sourceName: source.name, status: "completed", scanned, inserted };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown source ingestion error";
    const retryMinutes = Math.min(source.poll_interval_minutes, 5);
    await sql`
      UPDATE news_sources
      SET last_status = 'failed', last_error = ${message},
          last_fetched_at = NOW(), next_fetch_at = NOW() + make_interval(mins => ${retryMinutes}),
          updated_at = NOW()
      WHERE id = ${source.id} AND project_id = ${source.project_id}
    `;
    if (runId !== null) {
      await sql`
        UPDATE automation_runs
        SET status = 'failed', scanned_count = ${scanned},
            inserted_count = ${inserted}, error_message = ${message}, finished_at = NOW()
        WHERE id = ${runId} AND project_id = ${source.project_id}
      `;
    }
    return { sourceId: source.id, sourceName: source.name, status: "failed", scanned, inserted, error: message };
  }
}

export async function runNewsMaintenance(projectId = "content-engine"): Promise<{
  deletedArticles: number;
  deletedDedupRows: number;
  rebasedDedupRows: number;
  recoveredRuns: number;
  deletedRuns: number;
  deletedAiUsageEvents: number;
  deletedActivityEvents: number;
}> {
  await ensureChannelSchema();
  const sql = db();
  await sql`DELETE FROM telegram_source_posts WHERE project_id = ${projectId} AND published_at < NOW() - INTERVAL '2 days'
    AND (processed_at IS NOT NULL OR published_at < NOW() - INTERVAL '7 days')`;
  const settings = await sql`
    SELECT setting_key, value
    FROM project_settings
    WHERE project_id = ${projectId}
      AND setting_key IN ('retention_days', 'dedup_retention_days', 'log_retention_days')
  ` as unknown as Array<{ setting_key: string; value: number | string }>;
  const setting = (key: string, fallback: number, minimum: number, maximum: number) => {
    const row = settings.find((item) => item.setting_key === key);
    const value = Number(row?.value ?? fallback);
    return Number.isInteger(value) ? Math.min(maximum, Math.max(minimum, value)) : fallback;
  };
  const retentionDays = setting("retention_days", 14, 1, 365);
  const dedupRetentionDays = setting("dedup_retention_days", 365, 30, 730);
  const logRetentionDays = setting("log_retention_days", 90, 1, 365);

  const rebasedDedupRows = await sql`
    UPDATE article_dedup_registry AS registry
    SET expires_at = registry.last_seen_at + make_interval(days => ${dedupRetentionDays})
    WHERE registry.project_id = ${projectId}
      AND (registry.project_id, registry.source_id, registry.fingerprint) IN (
        SELECT project_id, source_id, fingerprint
        FROM article_dedup_registry
        WHERE project_id = ${projectId}
          AND expires_at IS DISTINCT FROM last_seen_at + make_interval(days => ${dedupRetentionDays})
        ORDER BY expires_at ASC LIMIT 5000
      )
    RETURNING registry.fingerprint
  `;
  const articleRows = await sql`
    DELETE FROM articles AS article
    WHERE article.project_id = ${projectId}
      AND article.id IN (
        SELECT expired.id
        FROM articles AS expired
        WHERE expired.project_id = ${projectId}
          AND expired.status IN ('published', 'rejected', 'filtered', 'unassigned', 'routed')
          AND NOT EXISTS (SELECT 1 FROM articles child WHERE child.project_id = expired.project_id AND child.workflow_parent_id = expired.id)
          AND expired.updated_at < NOW() - make_interval(days => COALESCE(
            (SELECT source.retention_days FROM news_sources AS source
             WHERE source.id = expired.origin_source_id AND source.project_id = expired.project_id),
            ${retentionDays}
          ))
        ORDER BY expired.updated_at ASC LIMIT 500
      )
    RETURNING article.id
  `;
  const dedupRows = await sql`
    DELETE FROM article_dedup_registry
    WHERE (project_id, source_id, fingerprint) IN (
      SELECT project_id, source_id, fingerprint
      FROM article_dedup_registry
      WHERE project_id = ${projectId} AND expires_at < NOW()
      ORDER BY expires_at ASC LIMIT 5000
    )
    RETURNING fingerprint
  `;
  const recoveredRunRows = await sql`
    UPDATE automation_runs
    SET status = 'failed', error_message = COALESCE(error_message, 'Recovered an interrupted scheduler run.'), finished_at = NOW()
    WHERE project_id = ${projectId} AND status = 'running'
      AND started_at < NOW() - INTERVAL '30 minutes'
    RETURNING id
  `;
  const runRows = await sql`
    DELETE FROM automation_runs
    WHERE id IN (
      SELECT id FROM automation_runs
      WHERE project_id = ${projectId} AND status <> 'running'
        AND finished_at < NOW() - make_interval(days => ${logRetentionDays})
      ORDER BY finished_at ASC LIMIT 500
    )
    RETURNING id
  `;
  const activityRows = await sql`
    DELETE FROM activity_log
    WHERE id IN (
      SELECT id FROM activity_log
      WHERE project_id = ${projectId}
        AND created_at < NOW() - make_interval(days => ${logRetentionDays})
      ORDER BY created_at ASC LIMIT 500
    )
    RETURNING id
  `;
  const usageRows = await sql`
    DELETE FROM ai_usage_events
    WHERE id IN (
      SELECT id FROM ai_usage_events
      WHERE project_id = ${projectId}
        AND created_at < NOW() - make_interval(days => ${logRetentionDays})
      ORDER BY created_at ASC LIMIT 500
    )
    RETURNING id
  `;

  await purgeWorkflowHistory(projectId, logRetentionDays);

  return {
    deletedArticles: articleRows.length,
    deletedDedupRows: dedupRows.length,
    rebasedDedupRows: rebasedDedupRows.length,
    recoveredRuns: recoveredRunRows.length,
    deletedRuns: runRows.length,
    deletedAiUsageEvents: usageRows.length,
    deletedActivityEvents: activityRows.length
  };
}

export async function runNewsTick(): Promise<{
  status: "completed" | "skipped";
  projectId?: string;
  sources: IngestResult[];
  processed: boolean;
  processingFailed: boolean;
  queueHasMore: boolean;
  maintenance: { deletedArticles: number; deletedDedupRows: number; rebasedDedupRows: number; recoveredRuns: number; deletedRuns: number; deletedAiUsageEvents: number; deletedActivityEvents: number } | null;
  reason?: string;
}> {
  const locked = await acquireLock("news-scheduler-tick", 25);
  if (!locked) {
    return { status: "skipped", sources: [], processed: false, processingFailed: false, queueHasMore: false, maintenance: null, reason: "A scheduler tick is already running." };
  }

  try {
    await ensureChannelSchema();

    // A single global lock plus last_tick_at provides a deterministic round-robin
    // across active projects while every operation remains bounded to one project.
    const projectRows = await db()`
      SELECT id, last_maintenance_at, EXISTS (SELECT 1 FROM telegram_source_posts t
        WHERE t.project_id = workspace_projects.id AND t.processed_at IS NULL AND t.ready_at <= NOW()) AS has_posts
      FROM workspace_projects
      WHERE status = 'active'
      ORDER BY last_tick_at ASC NULLS FIRST, created_at ASC
      LIMIT 1
    ` as unknown as Array<{ id: string; last_maintenance_at: string | null; has_posts: boolean }>;
    const project = projectRows[0];
    if (!project) {
      return { status: "completed", sources: [], processed: false, processingFailed: false, queueHasMore: false, maintenance: null, reason: "No active projects." };
    }
    const projectId = project.id;
    await db()`
      UPDATE workspace_projects SET last_tick_at = NOW(), updated_at = NOW()
      WHERE id = ${projectId} AND status = 'active'
    `;

    await db()`
      UPDATE articles
      SET status = 'discovered', attempt_count = 0, error_message = NULL, updated_at = NOW()
      WHERE project_id = ${projectId} AND status = 'superseded'
    `;

    const tickStarted = Date.now();
    let maintenance: Awaited<ReturnType<typeof runNewsMaintenance>> | null = null;
    const maintenanceDue = !project.last_maintenance_at ||
      new Date(project.last_maintenance_at).getTime() <= Date.now() - 10 * 60_000;
    if (maintenanceDue) {
      const maintenanceLock = `news-maintenance:${projectId}`;
      const maintenanceLocked = await acquireLock(maintenanceLock, 600);
      if (maintenanceLocked) {
        try {
          maintenance = await runNewsMaintenance(projectId);
          await db()`UPDATE workspace_projects SET last_maintenance_at = NOW() WHERE id = ${projectId}`;
          // Infrequent cron schedules may run maintenance on every tick.
          if (Date.now() - tickStarted > 5_000) {
            return { status: "completed", projectId, sources: [], processed: false, processingFailed: false,
              queueHasMore: true, maintenance };
          }
        } finally {
          await releaseLock(maintenanceLock);
        }
      }
    }

    const received = project.has_posts ? await flushChannelSource(projectId) : null;
    const sources = received ? [received] : [];
    await sweepMediaJobs(projectId).catch((error) => {
      console.error("Media job sweep failed:", error instanceof Error ? error.message : error);
    });
    const dispatched = await dispatchDeliveries({ max: 1, projectId });
    if (dispatched.sent + dispatched.failed > 0) {
      return {
        status: "completed", projectId, sources, processed: dispatched.sent > 0,
        processingFailed: dispatched.failed > 0,
        queueHasMore: dispatched.more || await hasDueQueueItem(projectId), maintenance
      };
    }

    const workflowTick = await tickWorkflows(projectId, Math.max(0, 15_000 - (Date.now() - tickStarted)));
    if (workflowTick.executed > 0) {
      return {
        status: "completed", projectId, sources, processed: true,
        processingFailed: workflowTick.failed,
        queueHasMore: workflowTick.more || await hasDueQueueItem(projectId), maintenance
      };
    }

    if (await hasDueQueueItem(projectId)) {
      const processed = await processNextNewsArticle(projectId);
      return {
        status: "completed", projectId, sources, processed: processed.processed,
        processingFailed: processed.failed, queueHasMore: processed.hasMore, maintenance
      };
    }

    const dueSources = await db()`
      SELECT src.id, src.project_id, src.name, src.kind, src.feed_url, src.enabled, src.poll_interval_minutes,
             src.include_keywords, src.exclude_keywords, src.retention_days
      FROM news_sources AS src
      WHERE src.project_id = ${projectId} AND src.enabled = TRUE
        AND src.kind <> 'telegram' AND src.archived_at IS NULL AND src.next_fetch_at <= NOW()
        AND EXISTS (
          SELECT 1
          FROM graph_connections AS c
          INNER JOIN graph_versions AS v ON v.id = c.published_version_id
          WHERE c.project_id = src.project_id AND c.enabled = TRUE
            AND EXISTS (
              SELECT 1 FROM jsonb_array_elements(v.snapshot->'nodes') AS n
              WHERE n->>'kind' = 'source' AND n->>'connectionId' = c.id AND n->>'refId' = src.id
            )
        )
      ORDER BY src.next_fetch_at ASC, src.created_at ASC
      LIMIT 1
    ` as unknown as NewsSource[];
    if (dueSources[0]) {
      const sourceResult = await ingestSource(dueSources[0]);
      return {
        status: "completed", projectId, sources: [...sources, sourceResult], processed: false,
        processingFailed: false, queueHasMore: await hasDueQueueItem(projectId), maintenance
      };
    }

    return { status: "completed", projectId, sources, processed: false, processingFailed: false, queueHasMore: false, maintenance };
  } finally {
    await releaseLock("news-scheduler-tick");
  }
}

async function sendSourceReviewMessage(projectId: string, articleId: string, sourceName: string, input: {
  title: string;
  body: string;
  link: string;
  aiMode: string;
}) {
  const settings = await db()`
    SELECT value FROM project_settings
    WHERE project_id = ${projectId} AND setting_key = 'review_chat_id' LIMIT 1
  ` as unknown as Array<{ value: unknown }>;
  const configuredChat = typeof settings[0]?.value === "string" ? settings[0].value.trim() : "";
  const chatId = configuredChat || (projectId === "content-engine" ? config.telegramAdminChatId : "");
  if (!chatId) throw new Error("شناسه چت بازبینی برای این پروژه تنظیم نشده است. آن را در تنظیمات پروژه وارد کن.");
  const projectRows = await db()`SELECT name FROM workspace_projects WHERE id = ${projectId} LIMIT 1` as unknown as Array<{ name: string }>;
  const projectName = projectRows[0]?.name || projectId;
  const modeNotice = input.aiMode === "gemini"
    ? ""
    : "\n\n<i>AI فعال نیست؛ متن فعلی از فید منبع آمده. برای ویرایش، روی همین پیام Reply کن و متن جایگزین را بفرست.</i>";
  const payload = {
    chat_id: chatId,
    text: [
      `<b>${escapeHtml(projectName)} · ${escapeHtml(sourceName)}</b>`,
      `<b>${escapeHtml(input.title)}</b>`,
      escapeHtml(input.body),
      `<a href="${escapeHtml(input.link)}">مشاهده منبع اصلی</a>`,
      modeNotice
    ].filter(Boolean).join("\n\n"),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: false },
    reply_markup: {
      inline_keyboard: [[
        { text: "✅ تأیید و انتشار", callback_data: `approve:${articleId}` },
        { text: "🗑 رد خبر", callback_data: `reject:${articleId}` }
      ]]
    }
  };
  const primary = await telegramRequest<{ message_id: number; chat: { id: number } }>("sendMessage", payload, 7_000);
  await sendReviewMirrors(projectId, articleId, [chatId, String(primary.chat.id)], payload).catch((error) => {
    console.error("Review mirrors failed:", error instanceof Error ? error.message : error);
  });
  return primary;
}

async function hasDueQueueItem(projectId = "content-engine"): Promise<boolean> {
  const rows = await db()`
    SELECT EXISTS (
      SELECT 1 FROM articles
      WHERE project_id = ${projectId}
        AND (
          status = 'discovered' OR (status = 'review_sending' AND attempt_count = 0 AND workflow_parent_id IS NOT NULL) OR
          (status = 'processing' AND updated_at < NOW() - INTERVAL '15 minutes'
            AND NOT EXISTS (SELECT 1 FROM graph_runs r WHERE r.article_id = articles.id AND r.project_id = articles.project_id
              AND r.status IN ('queued', 'running', 'waiting', 'paused'))) OR
          (status IN ('processing_failed', 'review_sending') AND
           updated_at <= NOW() - make_interval(mins => LEAST(240,
             (5 * POWER(2, LEAST(GREATEST(attempt_count - 1, 0), 6)))::int)))
        )
    ) AS has_more
  ` as unknown as Array<{ has_more: boolean }>;
  return Boolean(rows[0]?.has_more);
}

export async function processNextNewsArticle(projectId = "content-engine"): Promise<{ processed: boolean; hasMore: boolean; failed: boolean; title?: string }> {
  const lockName = `news-queue-worker:${projectId}`;
  const locked = await acquireLock(lockName, 22);
  if (!locked) return { processed: false, hasMore: false, failed: false };

  let article: QueueArticle | undefined;
  let stage: "workflow" | "telegram" = "workflow";
  const sql = db();
  try {
    await ensureWorkflowSchema();

    await sql`
      UPDATE articles
      SET status = CASE WHEN draft_title IS NOT NULL AND draft_body IS NOT NULL THEN 'review_sending' ELSE 'processing_failed' END,
          error_message = 'Recovered an interrupted processing attempt.', updated_at = NOW()
      WHERE project_id = ${projectId} AND status = 'processing'
        AND updated_at < NOW() - INTERVAL '15 minutes'
        AND NOT EXISTS (
          SELECT 1 FROM graph_runs r
          WHERE r.article_id = articles.id AND r.project_id = articles.project_id AND r.status IN ('queued', 'running', 'waiting', 'paused')
        )
    `;

    const rows = await sql`
      WITH candidate AS (
        SELECT id FROM articles
        WHERE project_id = ${projectId}
          AND (
            status = 'discovered' OR (status = 'review_sending' AND attempt_count = 0 AND workflow_parent_id IS NOT NULL) OR
            (status IN ('processing_failed', 'review_sending') AND
             updated_at <= NOW() - make_interval(mins => LEAST(240,
               (5 * POWER(2, LEAST(GREATEST(attempt_count - 1, 0), 6)))::int)))
          )
        ORDER BY COALESCE(published_at, created_at) ASC, created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE articles AS article
      SET status = 'processing', attempt_count = article.attempt_count + 1,
          error_message = NULL, updated_at = NOW()
      FROM candidate
      WHERE article.id = candidate.id AND article.project_id = ${projectId}
      RETURNING article.id, article.link, article.source_title, article.source_excerpt,
                article.draft_title, article.draft_body, article.ai_mode,
                article.attempt_count, article.origin_source_name, article.origin_source_id,
                (SELECT d.name FROM destinations d WHERE d.id = article.workflow_destination_id AND d.project_id = article.project_id) AS destination_name
    ` as unknown as QueueArticle[];

    article = rows[0];
    if (!article) return { processed: false, hasMore: await hasDueQueueItem(projectId), failed: false };

    const hasDraft = Boolean(article.draft_title?.trim() && article.draft_body?.trim());

    if (!hasDraft) {
      if (!(await startLiveRunsForArticle(projectId, article.id))) {
        await sql`
          UPDATE articles
          SET status = 'unassigned', attempt_count = 0,
              error_message = 'هیچ Connection فعال و منتشرشده‌ای برای منبع این خبر وجود ندارد.',
              updated_at = NOW()
          WHERE id = ${article.id} AND project_id = ${projectId} AND status = 'processing'
        `;
        return { processed: false, hasMore: await hasDueQueueItem(projectId), failed: false, title: article.source_title };
      }
      return { processed: true, hasMore: await hasDueQueueItem(projectId), failed: false, title: article.source_title };
    }

    await sql`
      UPDATE articles SET status = 'review_sending', error_message = NULL, updated_at = NOW()
      WHERE id = ${article.id} AND project_id = ${projectId} AND status = 'processing'
    `;

    stage = "telegram";
    const label = [article.origin_source_name || "منبع خبری", article.destination_name && `مقصد ${article.destination_name}`].filter(Boolean).join(" · ");
    const preview = await sendSourceReviewMessage(projectId, article.id, label, {
      title: article.draft_title as string,
      body: article.draft_body as string,
      link: article.link,
      aiMode: article.ai_mode || "original"
    });
    await sql`
      UPDATE articles
      SET status = 'pending_review', review_chat_id = ${String(preview.chat.id)},
          review_message_id = ${preview.message_id}, error_message = NULL, updated_at = NOW()
      WHERE id = ${article.id} AND project_id = ${projectId} AND status = 'review_sending'
    `;
    await sql`
      UPDATE automation_runs SET drafted_count = drafted_count + 1
      WHERE project_id = ${projectId} AND id = (
        SELECT id FROM automation_runs
        WHERE project_id = ${projectId} AND source_id = ${article.origin_source_id}
        ORDER BY started_at DESC LIMIT 1
      )
    `;
    return { processed: true, hasMore: await hasDueQueueItem(projectId), failed: false, title: article.source_title };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown queue processing error";
    if (article) {
      const failedStatus = stage === "telegram" ? "review_sending" : "processing_failed";
      await sql`
        UPDATE articles SET status = ${failedStatus}, error_message = ${reason}, updated_at = NOW()
        WHERE id = ${article.id} AND project_id = ${projectId} AND status IN ('processing', 'review_sending')
      `;
    }
    return { processed: Boolean(article), hasMore: await hasDueQueueItem(projectId), failed: true, title: article?.source_title };
  } finally {
    await releaseLock(lockName);
  }
}
