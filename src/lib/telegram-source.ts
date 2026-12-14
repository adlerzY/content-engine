import { db } from "./db";
import { telegramRequest } from "./telegram";
import { ensureSchema } from "./schema-runner";
import { ensureWorkflowSchema } from "./workflow/schema";

const statements = [
  `CREATE UNIQUE INDEX IF NOT EXISTS news_sources_telegram_channel_idx
  ON news_sources (project_id, feed_url) WHERE kind = 'telegram' AND archived_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS telegram_source_posts (
  source_id TEXT NOT NULL REFERENCES news_sources(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
  message_id BIGINT NOT NULL,
  update_id BIGINT NOT NULL,
  group_key TEXT NOT NULL,
  content TEXT NOT NULL,
  media JSONB,
  link TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  revision BIGINT NOT NULL,
  ready_at TIMESTAMPTZ NOT NULL,
  processed_at TIMESTAMPTZ,
  PRIMARY KEY (project_id, source_id, message_id),
  UNIQUE (project_id, source_id, update_id)
)`,
  `CREATE INDEX IF NOT EXISTS telegram_posts_due_idx
  ON telegram_source_posts (project_id, source_id, group_key, ready_at) WHERE processed_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS telegram_posts_cleanup_idx ON telegram_source_posts (project_id, published_at)`
];
export const ensureChannelSchema = () => ensureSchema("telegram-sources", statements, ensureWorkflowSchema);

type Photo = { file_id: string };
export type ChannelPost = {
  message_id: number; date: number; edit_date?: number;
  chat: { id: number; type: string; username?: string };
  media_group_id?: string; text?: string; caption?: string;
  photo?: Photo[]; video?: Photo; animation?: Photo;
  has_protected_content?: boolean; via_bot?: unknown;
  entities?: Array<{ type: string; url?: string }>;
  caption_entities?: Array<{ type: string; url?: string }>;
};

const isChannel = (ref: string) => /^-100[1-9]\d{4,13}$/.test(ref) && Number.isSafeInteger(Number(ref));
const channelUrl = (id: string) => "https://t.me/c/" + id.slice(4);

export function channelRef(raw: string) {
  const ref = raw.trim();
  if (isChannel(ref)) return ref;
  const stored = /^https:\/\/t\.me\/c\/(\d+)\/?$/.exec(ref);
  if (stored && isChannel("-100" + stored[1])) return "-100" + stored[1];
  const username = /^(?:@|https:\/\/t\.me\/)([a-z][a-z0-9_]{3,31})\/?$/i.exec(ref);
  if (username) return "@" + username[1].toLowerCase();
  throw new Error("شناسهٔ عددی کانال یا نام کاربری با @ را وارد کن.");
}

function channelAliases(chatId: string, username?: string) {
  const aliases = [chatId, ...(username ? ["@" + username.toLowerCase()] : [])];
  const legacy = [process.env.TELEGRAM_CHANNEL_ID, process.env.TELEGRAM_ADMIN_CHAT_ID]
    .some((ref) => ref && aliases.includes(ref.trim().toLowerCase()));
  return { refs: JSON.stringify(aliases), legacy };
}

export async function inspectChannel(raw: string, projectId: string, userId?: number) {
  const ref = channelRef(raw);
  let channel: { id: number; username?: string };
  try {
    const [chat, bot] = await Promise.all([
      telegramRequest<{ id: number; type: string; has_protected_content?: boolean; username?: string }>("getChat", { chat_id: ref }, 5500),
      telegramRequest<{ id: number }>("getMe", {}, 5500)
    ]);
    if (chat.type !== "channel" || !isChannel(String(chat.id)) || chat.has_protected_content) throw new Error();
    const members = await Promise.all([bot.id, ...(userId ? [userId] : [])].map((id) =>
      telegramRequest<{ status: string }>("getChatMember", { chat_id: chat.id, user_id: id }, 5500)));
    if (!members.every((m) => ["administrator", "creator"].includes(m.status))) throw new Error();
    channel = chat;
  } catch {
    throw new Error("کانال قابل اتصال نیست. دسترسی مدیریت بات و حساب خودت و محدودیت بازنشر کانال را بررسی کن.");
  }
  const { refs, legacy } = channelAliases(String(channel.id), channel.username);
  const conflict = await db()`
    WITH aliases AS (SELECT jsonb_array_elements_text(${refs}::jsonb) AS ref)
    SELECT 1 FROM destinations d WHERE d.project_id = ${projectId} AND d.enabled
      AND lower(btrim(d.chat_id)) IN (SELECT ref FROM aliases)
    UNION ALL
    SELECT 1 FROM project_settings ps WHERE ps.project_id = ${projectId}
      AND ((ps.setting_key = 'review_chat_id' AND lower(ps.value #>> '{}') IN (SELECT ref FROM aliases))
        OR (ps.setting_key = 'review_extra_chat_ids' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(ps.value) = 'array' THEN ps.value ELSE '[]'::jsonb END) v
          WHERE lower(v) IN (SELECT ref FROM aliases))))
    LIMIT 1
  `;
  if (conflict.length || (legacy && projectId === "content-engine")) {
    throw new Error("این کانال مقصد انتشار یا بررسی همین پروژه است. برای جلوگیری از تکرار خبر، کانال دیگری انتخاب کن.");
  }
  return channelUrl(String(channel.id));
}

function attachment(post: ChannelPost) {
  const photo = post.photo?.at(-1);
  const fileId = post.video?.file_id || post.animation?.file_id || photo?.file_id;
  if (!fileId || typeof fileId !== "string" || fileId.length > 1024) return null;
  return { kind: photo ? "image" : "video", fileKind: photo ? "photo" : post.animation ? "animation" : "video",
    botId: "system", method: "telegram", fileId };
}

function contentOf(post: ChannelPost) {
  const content = (post.text || post.caption || "").trim();
  const links = (post.entities || post.caption_entities || [])
    .filter((e) => e.type === "text_link" && typeof e.url === "string" && /^https:\/\//i.test(e.url) && !content.includes(e.url))
    .map((e) => e.url).slice(0, 5);
  return [content, ...new Set(links)].filter(Boolean).join("\n").slice(0, 6000);
}

// Delivery is by webhook only. Keep the receiver fast and never call a model or
// downloader during an update. Multiple projects can subscribe to the same chat.
export async function receiveChannelPost(updateId: number, post: ChannelPost) {
  const chatId = String(post.chat?.id);
  if (!Number.isSafeInteger(updateId) || updateId < 0 || !Number.isSafeInteger(post.message_id) || post.message_id < 1 ||
      !Number.isSafeInteger(post.date) || post.date < Date.now() / 1000 - 172800 || post.date > Date.now() / 1000 + 300 ||
      !isChannel(chatId) || post.chat.type !== "channel" || post.has_protected_content || post.via_bot) return 0;
  const text = contentOf(post);
  const media = attachment(post);
  if (!text && !media) return 0;
  const channel = channelUrl(chatId);
  const username = post.chat.username?.toLowerCase();
  const { refs, legacy } = channelAliases(chatId, username);
  const publicUrl = username && /^[a-z0-9_]+$/.test(username) ? "https://t.me/" + username : channel;
  const group = post.media_group_id ? "album:" + post.media_group_id.slice(0, 80) : "post:" + post.message_id;
  await ensureChannelSchema();
  const rows = await db()`
    WITH aliases AS (SELECT jsonb_array_elements_text(${refs}::jsonb) AS ref)
    INSERT INTO telegram_source_posts AS existing (
      project_id, source_id, message_id, update_id, group_key, content, media, link, published_at, revision, ready_at
    )
    SELECT s.project_id, s.id, ${post.message_id}, ${updateId}, ${group}, ${text}, ${media ? JSON.stringify(media) : null}::jsonb,
      ${publicUrl + "/" + post.message_id}, to_timestamp(${post.date}), ${post.edit_date || post.date},
      NOW() + make_interval(secs => ${post.media_group_id ? 10 : 0})
    FROM news_sources s JOIN workspace_projects p ON p.id = s.project_id AND p.status = 'active'
    WHERE s.kind = 'telegram' AND s.enabled AND s.archived_at IS NULL AND s.feed_url = ${channel}
      AND NOT (s.project_id = 'content-engine' AND ${legacy}::boolean)
      AND NOT EXISTS (
        SELECT 1 FROM destinations d WHERE d.enabled AND lower(btrim(d.chat_id)) IN (SELECT ref FROM aliases)
          AND (d.project_id = s.project_id OR EXISTS (
            SELECT 1 FROM article_deliveries del WHERE del.project_id = d.project_id AND del.destination_id = d.id
              AND (del.status = 'sending' OR (del.status = 'sent' AND del.message_id = ${post.message_id}))
          ))
      )
      AND NOT EXISTS (SELECT 1 FROM project_settings ps WHERE ps.project_id = s.project_id
        AND ((ps.setting_key = 'review_chat_id' AND lower(ps.value #>> '{}') IN (SELECT ref FROM aliases))
          OR (ps.setting_key = 'review_extra_chat_ids' AND EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(ps.value) = 'array' THEN ps.value ELSE '[]'::jsonb END) v
            WHERE lower(v) IN (SELECT ref FROM aliases)))))
      AND EXISTS (
        SELECT 1 FROM graph_connections c JOIN graph_versions v ON v.id = c.published_version_id AND v.project_id = c.project_id
        CROSS JOIN LATERAL jsonb_array_elements(v.snapshot->'nodes') n
        WHERE c.project_id = s.project_id AND c.enabled AND n->>'kind' = 'source'
          AND n->>'connectionId' = c.id AND n->>'refId' = s.id
      )
    ON CONFLICT (project_id, source_id, message_id) DO UPDATE SET
      update_id = EXCLUDED.update_id, content = EXCLUDED.content, media = EXCLUDED.media,
      revision = EXCLUDED.revision, ready_at = EXCLUDED.ready_at
    WHERE existing.processed_at IS NULL AND (existing.revision, existing.update_id) < (EXCLUDED.revision, EXCLUDED.update_id)
    RETURNING source_id
  `;
  return rows.length;
}
