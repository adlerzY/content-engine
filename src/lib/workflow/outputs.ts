import { tagsOf } from "./tags";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import type { FlatNode, Item } from "./types";
import { isRecord } from "./util";
import { text } from "./template";

export type OutputContext = {
  id: string;
  project_id: string;
  article_id: string | null;
  connection_id: string;
};

export function destinationDraft(node: FlatNode, item: Item) {
  const title = text(item.title).trim().slice(0, 180);
  const body = (text(item.body) || text(item.excerpt)).trim().slice(0, 2800);
  if (!node.refId || !title || !body) throw new Error("مقصد، عنوان یا متن این خروجی معتبر نیست.");
  const media = Array.isArray(item.media) ? item.media.filter(isRecord) : [];
  const botId = text(node.config.publisherBotId);
  if (media.some((entry) => text(entry.fileId) && (text(entry.botId) || "system") !== (botId || "system"))) {
    throw new Error("شناسهٔ فایل تلگرام فقط برای بات دریافت‌کننده معتبر است. بات انتشار این شاخه را با بات دریافت‌کننده یکسان کن.");
  }
  return {
    destinationId: node.refId,
    botId,
    mode: node.config.mode === "review" ? "review" : "publish",
    title, body, media,
    tags: tagsOf(item.tags),
    image: text(media.find((entry) => entry.kind === "image")?.url) || text(item.imageUrl) || null
  };
}

// A source article is immutable input. Its deterministic children reuse the desk,
// review callbacks and delivery queue, each with a separate 32-hex article id.
export async function commitDestination(run: OutputContext, node: FlatNode, item: Item, aiUsed: boolean) {
  if (!run.article_id) throw new Error("خبر اصلی این اجرا پیدا نشد.");
  const draft = destinationDraft(node, item);
  const id = createHash("sha256")
    .update(JSON.stringify([run.project_id, run.article_id, draft.destinationId]))
    .digest("hex").slice(0, 32);
  const sql = db();
  // Never update a child on retry. It might already be edited, rejected or sent.
  const rows = await sql`
    WITH eligible AS (
      SELECT a.*,
        (EXISTS (SELECT 1 FROM project_settings s WHERE s.project_id = a.project_id
          AND s.setting_key = 'review_chat_id' AND btrim(s.value #>> '{}') <> '')
          OR (a.project_id = 'content-engine' AND ${Boolean(process.env.TELEGRAM_ADMIN_CHAT_ID?.trim())}::boolean)) AS notify,
        (${draft.mode} = 'publish' AND c.delivery_mode = 'auto' AND branch.delivery_mode = 'auto'
          AND EXISTS (SELECT 1 FROM project_settings s WHERE s.project_id = a.project_id
            AND s.setting_key = 'auto_publish_enabled' AND s.value #>> '{}' = 'true')
          AND EXISTS (SELECT 1 FROM project_settings s WHERE s.project_id = a.project_id
            AND s.setting_key = 'global_kill_switch' AND s.value #>> '{}' = 'false')) AS automatic
      FROM articles a
      JOIN workspace_projects p ON p.id = a.project_id AND p.status = 'active'
      JOIN graph_runs r ON r.project_id = a.project_id AND r.article_id = a.id
        AND r.id = ${run.id} AND r.status = 'running' AND r.mode = 'live'
      JOIN graph_connections c ON c.project_id = r.project_id AND c.id = r.connection_id AND c.enabled
      JOIN graph_connections branch ON branch.project_id = r.project_id AND branch.id = ${node.connectionId} AND branch.enabled
      JOIN destinations d ON d.project_id = r.project_id AND d.id = ${draft.destinationId} AND d.enabled
      WHERE a.id = ${run.article_id} AND a.project_id = ${run.project_id} AND a.status = 'processing'
      FOR SHARE OF r, c, branch, p, d
    ), created AS (
      INSERT INTO articles (
        id, project_id, source_key, guid, origin_source_id, origin_source_name,
        source_title, source_excerpt, link, published_at, image_url, draft_title, draft_body,
        ai_mode, workflow_media, workflow_parent_id, workflow_destination_id, workflow_tags, status, updated_at
      )
      SELECT ${id}, project_id, 'workflow_output', guid, origin_source_id, origin_source_name,
        source_title, source_excerpt, link, published_at, ${draft.image}, ${draft.title}, ${draft.body},
        ${aiUsed ? "gemini" : "original"}, ${JSON.stringify(draft.media)}::jsonb, id, ${draft.destinationId},
        ${JSON.stringify(draft.tags)}::jsonb,
        CASE WHEN automatic THEN 'scheduled' WHEN notify THEN 'review_sending' ELSE 'pending_review' END,
        NOW()
      FROM eligible
      ON CONFLICT DO NOTHING
      RETURNING id, project_id, workflow_destination_id, status
    ), targets AS (
      INSERT INTO article_workflow_targets (article_id, project_id, destination_id, bot_id)
      SELECT id, project_id, workflow_destination_id, ${draft.botId} FROM created
      ON CONFLICT (article_id, destination_id) DO UPDATE SET bot_id = EXCLUDED.bot_id
    ), deliveries AS (
      INSERT INTO article_deliveries (article_id, project_id, destination_id, origin, status, bot_id)
      SELECT id, project_id, workflow_destination_id, 'auto', 'queued', NULLIF(${draft.botId}, '')
      FROM created WHERE status = 'scheduled'
    )
    SELECT id, status FROM created
    UNION ALL
    SELECT id, status FROM articles WHERE id = ${id} AND project_id = ${run.project_id}
      AND workflow_parent_id = ${run.article_id} AND workflow_destination_id = ${draft.destinationId}
    LIMIT 1
  `;
  if (!rows.length) throw new Error("پروژه، شاخه یا مقصد در زمان ثبت خروجی فعال نبود.");
  return { articleId: id, status: String(rows[0].status) };
}

// The last terminal run closes the source. A paused or waiting sibling still owns it.
export async function settleSource(projectId: string, articleId: string) {
  await db()`
    WITH summary AS (
      SELECT bool_or(status IN ('running','waiting','paused','queued')) AS active,
        bool_or(status = 'failed') AS failed, bool_and(status = 'cancelled') AS cancelled,
        max(error) FILTER (WHERE status = 'failed') AS reason
      FROM graph_runs WHERE project_id = ${projectId} AND article_id = ${articleId} AND mode = 'live'
    )
    UPDATE articles a SET
      status = CASE WHEN s.failed THEN 'processing_failed'
        WHEN EXISTS (SELECT 1 FROM articles child WHERE child.project_id = a.project_id AND child.workflow_parent_id = a.id)
          THEN 'routed'
        WHEN s.cancelled THEN 'rejected' ELSE 'filtered' END,
      error_message = left(s.reason, 500), updated_at = NOW()
    FROM summary s WHERE a.id = ${articleId} AND a.project_id = ${projectId}
      AND a.status = 'processing' AND s.active IS FALSE
  `;
}
