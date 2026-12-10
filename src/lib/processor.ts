import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { createPersianDraft } from "@/lib/ai";
import { fetchWowheadArticles } from "@/lib/wowhead";
import { sendReviewMessage } from "@/lib/telegram";
import type { ArticleRow } from "@/lib/types";

const SOURCE_KEY = "wowhead";

type RunSummary = {
  status: "completed" | "skipped";
  scanned: number;
  inserted: number;
  drafted: number;
  latestTitle?: string;
  reason?: string;
};

type CursorRow = { last_seen_guid: string };

export async function runWowheadCycle(): Promise<RunSummary> {
  const sql = db();
  const lock = await sql`
    INSERT INTO job_locks (name, locked_until)
    VALUES ('wowhead-feed', NOW() + INTERVAL '4 minutes')
    ON CONFLICT (name) DO UPDATE
      SET locked_until = EXCLUDED.locked_until
      WHERE job_locks.locked_until < NOW()
    RETURNING name
  `;

  if (lock.length === 0) {
    return {
      status: "skipped",
      scanned: 0,
      inserted: 0,
      drafted: 0,
      reason: "A previous fetch cycle is still running."
    };
  }

  const runRows = await sql`
    INSERT INTO automation_runs (source_key, status)
    VALUES (${SOURCE_KEY}, 'running')
    RETURNING id
  `;
  const runId = runRows[0]?.id;
  let scanned = 0;
  let inserted = 0;
  let drafted = 0;
  let latestTitle: string | undefined;

  try {
    await sql`
      UPDATE articles
      SET status = 'processing_failed',
          error_message = 'Recovered stale processing job',
          updated_at = NOW()
      WHERE source_key = ${SOURCE_KEY}
        AND status = 'processing'
        AND updated_at < NOW() - INTERVAL '10 minutes'
    `;

    const feedArticles = await fetchWowheadArticles(config.wowheadRssUrl);
    scanned = feedArticles.length;

    if (feedArticles.length === 0) {
      const reason = "Wowhead returned no valid news articles.";
      await sql`
        UPDATE automation_runs
        SET status = 'completed', scanned_count = 0, inserted_count = 0,
            drafted_count = 0, error_message = ${reason}, finished_at = NOW()
        WHERE id = ${runId}
      `;
      return { status: "completed", scanned: 0, inserted: 0, drafted: 0, reason };
    }


    const latest = feedArticles[0];
    latestTitle = latest.title;

    const insertResult = await sql`
      INSERT INTO articles (
        id, source_key, guid, link, source_title, source_excerpt,
        image_url, published_at, status
      ) VALUES (
        ${latest.id}, ${SOURCE_KEY}, ${latest.guid}, ${latest.link},
        ${latest.title}, ${latest.excerpt}, ${latest.imageUrl},
        ${latest.publishedAt?.toISOString() ?? null}, 'discovered'
      )
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    `;
    if (insertResult.length > 0) inserted = 1;


    await sql`
      INSERT INTO source_cursors (source_key, last_seen_guid, updated_at)
      VALUES (${SOURCE_KEY}, ${latest.guid}, NOW())
      ON CONFLICT (source_key) DO UPDATE
        SET last_seen_guid = EXCLUDED.last_seen_guid, updated_at = NOW()
    `;

    await sql`
      UPDATE articles
      SET status = 'superseded',
          error_message = 'Skipped because a newer Wowhead article was selected',
          updated_at = NOW()
      WHERE source_key = ${SOURCE_KEY}
        AND id <> ${latest.id}
        AND status IN ('discovered', 'processing_failed')
    `;

    const pendingRows = await sql`
      SELECT id, source_key, link, source_title, source_excerpt, image_url,
             draft_title, draft_body, ai_mode, status, review_chat_id, review_message_id
      FROM articles
      WHERE id = ${latest.id}
        AND source_key = ${SOURCE_KEY}
        AND status IN ('discovered', 'processing_failed')
        AND attempt_count < 4
      LIMIT 1
    ` as ArticleRow[];

    const article = pendingRows[0];
    if (article) {
      const claimed = await sql`
        UPDATE articles
        SET status = 'processing', attempt_count = attempt_count + 1,
            error_message = NULL, updated_at = NOW()
        WHERE id = ${article.id}
          AND status IN ('discovered', 'processing_failed')
        RETURNING id
      `;

      if (claimed.length > 0) {
        try {
          const draft = await createPersianDraft({
            title: article.source_title,
            excerpt: article.source_excerpt || "",
            link: article.link
          });

          await sql`
            UPDATE articles
            SET status = 'review_sending', draft_title = ${draft.title},
                draft_body = ${draft.body}, ai_mode = ${draft.mode}, updated_at = NOW()
            WHERE id = ${article.id}
          `;

          const preview = await sendReviewMessage(article.id, {
            title: draft.title,
            body: draft.body,
            link: article.link,
            aiMode: draft.mode
          });

          await sql`
            UPDATE articles
            SET status = 'pending_review', review_chat_id = ${String(preview.chat.id)},
                review_message_id = ${preview.message_id}, updated_at = NOW()
            WHERE id = ${article.id}
          `;
          drafted = 1;
        } catch (error) {
          const message = error instanceof Error ? error.message : "Unknown processing error";
          await sql`
            UPDATE articles
            SET status = 'processing_failed', error_message = ${message}, updated_at = NOW()
            WHERE id = ${article.id}
          `;
        }
      }
    }

    const reason = drafted === 0
      ? "Latest article was already handled, is awaiting review, or could not be drafted in this attempt."
      : undefined;

    await sql`
      UPDATE automation_runs
      SET status = 'completed', scanned_count = ${scanned}, inserted_count = ${inserted},
          drafted_count = ${drafted}, error_message = ${reason ?? null}, finished_at = NOW()
      WHERE id = ${runId}
    `;

    return { status: "completed", scanned, inserted, drafted, latestTitle, reason };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown feed error";
    await sql`
      UPDATE automation_runs
      SET status = 'failed', scanned_count = ${scanned}, inserted_count = ${inserted},
          drafted_count = ${drafted}, error_message = ${message}, finished_at = NOW()
      WHERE id = ${runId}
    `;
    throw error;
  } finally {
    await sql`UPDATE job_locks SET locked_until = NOW() WHERE name = 'wowhead-feed'`;
  }
}
