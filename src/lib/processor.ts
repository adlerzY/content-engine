import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { createPersianDraft } from "@/lib/ai";
import { fetchWowheadArticles } from "@/lib/wowhead";
import { sendReviewMessage } from "@/lib/telegram";

const SOURCE_KEY = "wowhead";
const INGEST_LOCK = "wowhead-ingest";
const PROCESS_LOCK = "wowhead-process";
const RETAINED_TERMINAL_ARTICLES = 40;

type IngestSummary = {
  status: "completed" | "skipped";
  scanned: number;
  inserted: number;
  latestTitle?: string;
  reason?: string;
};

type ClaimedArticle = {
  id: string;
  link: string;
  source_title: string;
  source_excerpt: string | null;
  draft_title: string | null;
  draft_body: string | null;
  ai_mode: string;
  attempt_count: number;
};

type ProcessSummary = {
  status: "completed" | "skipped";
  processed: boolean;
  drafted: number;
  failed: boolean;
  hasMore: boolean;
  title?: string;
  error?: string;
  reason?: string;
};

async function acquireLock(name: string, minutes: number) {
  const sql = db();
  return sql`
    INSERT INTO job_locks (name, locked_until)
    VALUES (${name}, NOW() + make_interval(mins => ${minutes}))
    ON CONFLICT (name) DO UPDATE
      SET locked_until = EXCLUDED.locked_until
      WHERE job_locks.locked_until < NOW()
    RETURNING name
  `;
}

async function releaseLock(name: string) {
  await db()`UPDATE job_locks SET locked_until = NOW() WHERE name = ${name}`;
}

/**
 * The RSS cursor is deliberately informational only. We always upsert every
 * valid article returned by the feed and rely on the unique article ID to
 * deduplicate. This prevents a cursor jump from silently skipping older items.
 */
export async function ingestWowheadFeed(): Promise<IngestSummary> {
  const sql = db();
  const lock = await acquireLock(INGEST_LOCK, 8);

  if (lock.length === 0) {
    return {
      status: "skipped",
      scanned: 0,
      inserted: 0,
      reason: "A previous Wowhead ingestion is still running."
    };
  }

  let runId: number | string | null = null;
  let scanned = 0;
  let inserted = 0;
  let latestTitle: string | undefined;

  try {
    const runRows = await sql`
      INSERT INTO automation_runs (source_key, status)
      VALUES (${SOURCE_KEY}, 'running')
      RETURNING id
    `;
    runId = runRows[0]?.id ?? null;
    // Recover jobs interrupted by a function timeout. A saved draft is resumed
    // at the Telegram-delivery stage; an unsaved draft is regenerated.
    await sql`
      UPDATE articles
      SET status = CASE
            WHEN draft_title IS NOT NULL AND draft_body IS NOT NULL THEN 'review_sending'
            ELSE 'processing_failed'
          END,
          error_message = 'Recovered an interrupted processing attempt.',
          updated_at = NOW()
      WHERE source_key = ${SOURCE_KEY}
        AND status = 'processing'
        AND updated_at < NOW() - INTERVAL '15 minutes'
    `;

    const feedArticles = await fetchWowheadArticles(config.wowheadRssUrl);
    scanned = feedArticles.length;
    latestTitle = feedArticles[0]?.title;

    if (feedArticles.length > 0) {
      const insertPayload = feedArticles.map((article) => ({
        id: article.id,
        guid: article.guid,
        link: article.link,
        source_title: article.title,
        source_excerpt: article.excerpt,
        image_url: article.imageUrl,
        published_at: article.publishedAt?.toISOString() ?? null
      }));

      // One INSERT statement makes the batch atomic. If it fails, the cursor
      // is not advanced and the next hourly run safely tries the whole batch.
      const insertedRows = await sql`
        INSERT INTO articles (
          id, source_key, guid, link, source_title, source_excerpt,
          image_url, published_at, status
        )
        SELECT
          item.id,
          ${SOURCE_KEY},
          item.guid,
          item.link,
          item.source_title,
          item.source_excerpt,
          item.image_url,
          item.published_at,
          'discovered'
        FROM jsonb_to_recordset(${JSON.stringify(insertPayload)}::jsonb) AS item(
          id text,
          guid text,
          link text,
          source_title text,
          source_excerpt text,
          image_url text,
          published_at timestamptz
        )
        ON CONFLICT (id) DO NOTHING
        RETURNING id
      `;
      inserted = insertedRows.length;

      // Advance the informational checkpoint only after the complete batch
      // insert succeeded. The queue itself never depends on this cursor.
      const newest = feedArticles[0];
      if (newest) {
        await sql`
          INSERT INTO source_cursors (source_key, last_seen_guid, updated_at)
          VALUES (${SOURCE_KEY}, ${newest.guid}, NOW())
          ON CONFLICT (source_key) DO UPDATE
            SET last_seen_guid = EXCLUDED.last_seen_guid,
                updated_at = NOW()
        `;
      }
    }

    // Earlier versions marked valid but unprocessed stories as "superseded".
    // Recover those records instead of permanently losing them.
    await sql`
      UPDATE articles
      SET status = 'discovered', attempt_count = 0,
          error_message = NULL, updated_at = NOW()
      WHERE source_key = ${SOURCE_KEY}
        AND status = 'superseded'
    `;

    // Keep at most the newest 40 terminal records. Never prune actionable
    // records (new, pending, processing, or failed) just to meet the limit.
    await sql`
      WITH recent_terminal AS (
        SELECT id
        FROM articles
        WHERE source_key = ${SOURCE_KEY}
          AND status IN ('published', 'rejected')
        ORDER BY updated_at DESC, created_at DESC
        LIMIT ${RETAINED_TERMINAL_ARTICLES}
      ),
      protected_rows AS (
        SELECT id
        FROM articles
        WHERE source_key = ${SOURCE_KEY}
          AND status NOT IN ('published', 'rejected', 'superseded')
      ),
      retained AS (
        SELECT id FROM recent_terminal
        UNION
        SELECT id FROM protected_rows
      )
      DELETE FROM articles
      WHERE source_key = ${SOURCE_KEY}
        AND status IN ('published', 'rejected', 'superseded')
        AND id NOT IN (SELECT id FROM retained)
    `;

    if (runId !== null) {
      await sql`
        UPDATE automation_runs
        SET status = 'completed', scanned_count = ${scanned},
            inserted_count = ${inserted}, drafted_count = 0,
            error_message = NULL, finished_at = NOW()
        WHERE id = ${runId}
      `;
    }

    return { status: "completed", scanned, inserted, latestTitle };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Wowhead ingestion error";
    if (runId !== null) {
      await sql`
        UPDATE automation_runs
        SET status = 'failed', scanned_count = ${scanned},
            inserted_count = ${inserted}, drafted_count = 0,
            error_message = ${message}, finished_at = NOW()
        WHERE id = ${runId}
      `;
    }
    throw error;
  } finally {
    await releaseLock(INGEST_LOCK);
  }
}

async function hasEligibleArticle(): Promise<boolean> {
  const rows = await db()`
    SELECT EXISTS (
      SELECT 1
      FROM articles
      WHERE source_key = ${SOURCE_KEY}
        AND (
          status = 'discovered'
          OR (
            status IN ('processing_failed', 'review_sending')
            AND updated_at <= NOW() - make_interval(
              mins => LEAST(
                240,
                (5 * POWER(2, LEAST(GREATEST(attempt_count - 1, 0), 6)))::int
              )
            )
          )
        )
    ) AS has_more
  ` as unknown as Array<{ has_more: boolean }>;

  return Boolean(rows[0]?.has_more);
}

/**
 * Processes exactly one queue item. GitHub Actions calls this endpoint
 * repeatedly after ingestion, so every item gets its own bounded Vercel run.
 */
export async function processNextWowheadArticle(): Promise<ProcessSummary> {
  const lock = await acquireLock(PROCESS_LOCK, 2);
  if (lock.length === 0) {
    return {
      status: "skipped",
      processed: false,
      drafted: 0,
      failed: false,
      hasMore: false,
      reason: "Another queue worker is active."
    };
  }

  const sql = db();
  let article: ClaimedArticle | undefined;
  let stage: "ai" | "telegram" = "ai";

  try {
    await sql`
      UPDATE articles
      SET status = CASE
            WHEN draft_title IS NOT NULL AND draft_body IS NOT NULL THEN 'review_sending'
            ELSE 'processing_failed'
          END,
          error_message = 'Recovered an interrupted processing attempt.',
          updated_at = NOW()
      WHERE source_key = ${SOURCE_KEY}
        AND status = 'processing'
        AND updated_at < NOW() - INTERVAL '15 minutes'
    `;

    const claimedRows = await sql`
      WITH candidate AS (
        SELECT id
        FROM articles
        WHERE source_key = ${SOURCE_KEY}
          AND (
            status = 'discovered'
            OR (
              status IN ('processing_failed', 'review_sending')
              AND updated_at <= NOW() - make_interval(
                mins => LEAST(
                  240,
                  (5 * POWER(2, LEAST(GREATEST(attempt_count - 1, 0), 6)))::int
                )
              )
            )
          )
        ORDER BY COALESCE(published_at, created_at) ASC, created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE articles AS article
      SET status = 'processing',
          attempt_count = article.attempt_count + 1,
          error_message = NULL,
          updated_at = NOW()
      FROM candidate
      WHERE article.id = candidate.id
      RETURNING article.id, article.link, article.source_title,
                article.source_excerpt, article.draft_title,
                article.draft_body, article.ai_mode, article.attempt_count
    ` as unknown as ClaimedArticle[];

    article = claimedRows[0];
    if (!article) {
      return {
        status: "completed",
        processed: false,
        drafted: 0,
        failed: false,
        hasMore: await hasEligibleArticle(),
        reason: "No queue item is currently due for processing."
      };
    }

    let draftTitle = article.draft_title || "";
    let draftBody = article.draft_body || "";
    let aiMode = article.ai_mode || "original";

    if (!draftTitle.trim() || !draftBody.trim()) {
      const draft = await createPersianDraft({
        title: article.source_title,
        excerpt: article.source_excerpt || "",
        link: article.link
      });

      draftTitle = draft.title;
      draftBody = draft.body;
      aiMode = draft.mode;

      // Save the draft before contacting Telegram. A Telegram failure will
      // resume from this saved draft and will not spend tokens again.
      await sql`
        UPDATE articles
        SET status = 'review_sending', draft_title = ${draftTitle},
            draft_body = ${draftBody}, ai_mode = ${aiMode},
            error_message = NULL, updated_at = NOW()
        WHERE id = ${article.id} AND status = 'processing'
      `;
    } else {
      stage = "telegram";
      await sql`
        UPDATE articles
        SET status = 'review_sending', error_message = NULL, updated_at = NOW()
        WHERE id = ${article.id} AND status = 'processing'
      `;
    }

    stage = "telegram";
    const preview = await sendReviewMessage(article.id, {
      title: draftTitle,
      body: draftBody,
      link: article.link,
      aiMode
    });

    await sql`
      UPDATE articles
      SET status = 'pending_review',
          review_chat_id = ${String(preview.chat.id)},
          review_message_id = ${preview.message_id},
          error_message = NULL,
          updated_at = NOW()
      WHERE id = ${article.id} AND status = 'review_sending'
    `;

    // Add this draft to the latest ingestion run's summary for the dashboard.
    await sql`
      UPDATE automation_runs
      SET drafted_count = drafted_count + 1
      WHERE id = (
        SELECT id
        FROM automation_runs
        WHERE source_key = ${SOURCE_KEY}
        ORDER BY started_at DESC
        LIMIT 1
      )
    `;

    return {
      status: "completed",
      processed: true,
      drafted: 1,
      failed: false,
      hasMore: await hasEligibleArticle(),
      title: article.source_title
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown queue processing error";

    if (article) {
      const failedStatus = stage === "telegram" ? "review_sending" : "processing_failed";
      await sql`
        UPDATE articles
        SET status = ${failedStatus}, error_message = ${message}, updated_at = NOW()
        WHERE id = ${article.id} AND status IN ('processing', 'review_sending')
      `;
    }

    return {
      status: "completed",
      processed: Boolean(article),
      drafted: 0,
      failed: true,
      hasMore: await hasEligibleArticle(),
      title: article?.source_title,
      error: message
    };
  } finally {
    await releaseLock(PROCESS_LOCK);
  }
}
