import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { createPersianDraft } from "@/lib/ai";
import { fetchWowheadArticles } from "@/lib/wowhead";
import { sendReviewMessage } from "@/lib/telegram";
import type { ArticleRow } from "@/lib/types";

const SOURCE_KEY = "wowhead";
const MAX_DRAFTS_PER_RUN = 2;

type RunSummary = {
  status: "completed" | "skipped";
  scanned: number;
  inserted: number;
  drafted: number;
  reason?: string;
};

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
    return { status: "skipped", scanned: 0, inserted: 0, drafted: 0, reason: "A previous fetch cycle is still running." };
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

  try {
    await sql`UPDATE articles SET status = 'processing_failed', error_message = 'Recovered stale processing job', updated_at = NOW() WHERE status = 'processing' AND updated_at < NOW() - INTERVAL '10 minutes'`;
    const feedArticles = await fetchWowheadArticles(config.wowheadRssUrl);
    scanned = feedArticles.length;

    const cursorRows = await sql`
      SELECT last_seen_guid FROM source_cursors WHERE source_key = ${SOURCE_KEY} LIMIT 1
    ` as Array<{ last_seen_guid: string }>;

    let unseenArticles = feedArticles.slice(0, 1);
    if (cursorRows[0]) {
      const cursorIndex = feedArticles.findIndex((article) => article.guid === cursorRows[0].last_seen_guid);
      unseenArticles = cursorIndex >= 0 ? feedArticles.slice(0, cursorIndex) : feedArticles.slice(0, 1);
    }

    for (const article of unseenArticles) {
      const result = await sql`
        INSERT INTO articles (
          id, source_key, guid, link, source_title, source_excerpt,
          image_url, published_at, status
        ) VALUES (
          ${article.id}, ${SOURCE_KEY}, ${article.guid}, ${article.link},
          ${article.title}, ${article.excerpt}, ${article.imageUrl},
          ${article.publishedAt?.toISOString() ?? null}, 'discovered'
        )
        ON CONFLICT (id) DO NOTHING
        RETURNING id
      `;
      if (result.length > 0) inserted += 1;
    }

    if (feedArticles[0]) {
      await sql`
        INSERT INTO source_cursors (source_key, last_seen_guid, updated_at)
        VALUES (${SOURCE_KEY}, ${feedArticles[0].guid}, NOW())
        ON CONFLICT (source_key) DO UPDATE
          SET last_seen_guid = EXCLUDED.last_seen_guid, updated_at = NOW()
      `;
    }

    const pending = await sql`
      SELECT id, source_key, link, source_title, source_excerpt, image_url,
             draft_title, draft_body, ai_mode, status, review_chat_id, review_message_id
      FROM articles
      WHERE source_key = ${SOURCE_KEY}
        AND status IN ('discovered', 'processing_failed')
        AND attempt_count < 4
      ORDER BY published_at DESC NULLS LAST, created_at DESC
      LIMIT ${MAX_DRAFTS_PER_RUN}
    ` as ArticleRow[];

    for (const article of pending) {
      const claimed = await sql`
        UPDATE articles
        SET status = 'processing', attempt_count = attempt_count + 1,
            error_message = NULL, updated_at = NOW()
        WHERE id = ${article.id}
          AND status IN ('discovered', 'processing_failed')
        RETURNING id
      `;
      if (claimed.length === 0) continue;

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
        drafted += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown processing error";
        await sql`
          UPDATE articles
          SET status = 'processing_failed', error_message = ${message}, updated_at = NOW()
          WHERE id = ${article.id}
        `;
      }
    }

    await sql`
      UPDATE automation_runs
      SET status = 'completed', scanned_count = ${scanned}, inserted_count = ${inserted},
          drafted_count = ${drafted}, finished_at = NOW()
      WHERE id = ${runId}
    `;

    return { status: "completed", scanned, inserted, drafted };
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
