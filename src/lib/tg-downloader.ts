import { createHash, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { telegramRequest } from "@/lib/telegram";
import { classifyUrl } from "@/lib/media";
import { ensureSchema } from "@/lib/schema-runner";
import { ensureWorkflowSchema } from "@/lib/workflow/schema";

export type TgBot = {
  id: string;
  name: string;
  enabled: boolean;
  chatRef: string;
  template: string;
  waitSeconds: number;
  platforms: string[];
};

export type JobRow = {
  id: string;
  project_id: string;
  run_id: string;
  node_id: string;
  article_id: string | null;
  item_order: number;
  source_url: string;
  kind: string;
  platform: string;
  method: string;
  bot_id: string | null;
  chat_ref: string | null;
  status: string;
  file_id: string | null;
  file_kind: string | null;
  request_message_id: number | string | null;
  reply_message_id: number | string | null;
  last_text: string | null;
  error: string | null;
  wait_seconds: number;
  created_at: string;
  sent_at: string | null;
  done_at: string | null;
  deadline_at: string | null;
};

export type JobSeed = {
  order: number;
  url: string;
  kind: "image" | "video";
  platform: string;
  method: "direct" | "downloader" | "cache" | "skip";
  botId?: string;
  chatRef?: string;
  waitSeconds?: number;
  fileId?: string;
  fileKind?: string;
  reason?: string;
};

export type IncomingMessage = {
  message_id: number;
  text?: string;
  caption?: string;
  chat: { id: number };
  from?: { id: number; is_bot?: boolean; username?: string };
  reply_to_message?: { message_id: number };
  video?: { file_id: string };
  animation?: { file_id: string };
  document?: { file_id: string; mime_type?: string };
  photo?: Array<{ file_id: string }>;
};

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS media_jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    article_id TEXT,
    item_order INTEGER NOT NULL DEFAULT 0,
    source_url TEXT NOT NULL,
    kind TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL,
    bot_id TEXT,
    chat_ref TEXT,
    status TEXT NOT NULL,
    file_id TEXT,
    file_kind TEXT,
    request_message_id BIGINT,
    reply_message_id BIGINT,
    last_text TEXT,
    error TEXT,
    wait_seconds INTEGER NOT NULL DEFAULT 180,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_at TIMESTAMPTZ,
    done_at TIMESTAMPTZ,
    deadline_at TIMESTAMPTZ
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS media_jobs_unique_idx ON media_jobs (run_id, node_id, source_url)`,
  `CREATE INDEX IF NOT EXISTS media_jobs_bot_status_idx ON media_jobs (project_id, bot_id, status, created_at)`,
  `CREATE INDEX IF NOT EXISTS media_jobs_run_idx ON media_jobs (run_id, node_id)`
];

export function ensureMediaJobSchema(): Promise<void> {
  return ensureSchema("media_jobs", STATEMENTS, ensureWorkflowSchema);
}

function obj(value: unknown): Record<string, unknown> {
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed) as unknown; } catch { return {}; }
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}

function hashOf(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

function hint(message: string): string {
  return /bot/i.test(message) && /(forbidden|can't|cannot|not allowed|disabled)/i.test(message)
    ? `${message} — بات مقصد باید Bot-to-Bot Communication Mode را در BotFather فعال داشته باشد.`
    : message;
}

async function lock(name: string, seconds: number): Promise<boolean> {
  const rows = await db()`
    INSERT INTO job_locks (name, locked_until)
    VALUES (${name}, NOW() + make_interval(secs => ${seconds}))
    ON CONFLICT (name) DO UPDATE SET locked_until = EXCLUDED.locked_until
    WHERE job_locks.locked_until < NOW()
    RETURNING name
  `;
  return rows.length > 0;
}

async function unlock(name: string): Promise<void> {
  await db()`UPDATE job_locks SET locked_until = NOW() WHERE name = ${name}`;
}

export async function loadTelegramBots(projectId: string): Promise<TgBot[]> {
  await ensureWorkflowSchema();
  const rows = await db()`
    SELECT id, name, enabled, config FROM graph_bots
    WHERE project_id = ${projectId} AND role = 'downloader' AND transport = 'telegram_bot'
    ORDER BY created_at ASC
  ` as unknown as Array<{ id: string; name: string; enabled: boolean; config: unknown }>;
  return rows.map((row) => {
    const cfg = obj(row.config);
    const wait = Number(cfg.waitSeconds);
    return {
      id: row.id,
      name: row.name,
      enabled: Boolean(row.enabled),
      chatRef: typeof cfg.chatRef === "string" ? cfg.chatRef : "",
      template: typeof cfg.template === "string" && cfg.template ? cfg.template : "{url}",
      waitSeconds: Number.isInteger(wait) && wait >= 20 && wait <= 900 ? wait : 180,
      platforms: Array.isArray(cfg.platforms) ? cfg.platforms.filter((item): item is string => typeof item === "string") : []
    };
  });
}

export async function cachedFile(projectId: string, url: string): Promise<{ fileId: string; fileKind: string } | null> {
  await ensureWorkflowSchema();
  const rows = await db()`
    SELECT file_id, kind FROM graph_media_cache
    WHERE project_id = ${projectId} AND bot_id = 'system' AND source_hash = ${hashOf(url)} LIMIT 1
  ` as unknown as Array<{ file_id: string; kind: string }>;
  return rows[0] ? { fileId: rows[0].file_id, fileKind: rows[0].kind } : null;
}

async function rememberFile(projectId: string, url: string, fileId: string, fileKind: string): Promise<void> {
  await db()`
    INSERT INTO graph_media_cache (project_id, bot_id, source_hash, file_id, kind)
    VALUES (${projectId}, 'system', ${hashOf(url)}, ${fileId}, ${fileKind})
    ON CONFLICT (project_id, bot_id, source_hash) DO UPDATE SET file_id = EXCLUDED.file_id, kind = EXCLUDED.kind
  `;
}

export async function createJobs(
  projectId: string,
  runId: string,
  nodeId: string,
  articleId: string | null,
  seeds: JobSeed[]
): Promise<void> {
  await ensureMediaJobSchema();
  if (seeds.length === 0) return;
  const payload = seeds.map((seed) => ({
    id: randomUUID(),
    item_order: seed.order,
    url: seed.url,
    kind: seed.kind,
    platform: seed.platform,
    method: seed.method === "skip" ? "direct" : seed.method,
    bot_id: seed.botId || null,
    chat_ref: seed.chatRef || null,
    status: seed.method === "downloader" ? "queued" : seed.method === "skip" ? "skipped" : "done",
    file_id: seed.fileId || null,
    file_kind: seed.fileKind || null,
    error: seed.reason || null,
    wait_seconds: seed.waitSeconds ?? 180
  }));
  await db()`
    INSERT INTO media_jobs (
      id, project_id, run_id, node_id, article_id, item_order, source_url, kind, platform, method,
      bot_id, chat_ref, status, file_id, file_kind, error, wait_seconds, done_at
    )
    SELECT x.id, ${projectId}, ${runId}, ${nodeId}, ${articleId}, x.item_order, x.url, x.kind, x.platform, x.method,
           x.bot_id, x.chat_ref, x.status, x.file_id, x.file_kind, x.error, x.wait_seconds,
           CASE WHEN x.status IN ('done', 'skipped') THEN NOW() ELSE NULL END
    FROM jsonb_to_recordset(${JSON.stringify(payload)}::jsonb) AS x(
      id text, item_order int, url text, kind text, platform text, method text, bot_id text, chat_ref text,
      status text, file_id text, file_kind text, error text, wait_seconds int
    )
    ON CONFLICT (run_id, node_id, source_url) DO NOTHING
  `;
}

export async function jobsFor(runId: string, nodeId: string): Promise<JobRow[]> {
  await ensureMediaJobSchema();
  return await db()`
    SELECT * FROM media_jobs WHERE run_id = ${runId} AND node_id = ${nodeId} ORDER BY item_order ASC
  ` as unknown as JobRow[];
}

export async function settle(runId: string, nodeId: string): Promise<{ projectId: string; runId: string } | null> {
  const sql = db();
  const pending = await sql`
    SELECT COUNT(*)::int AS total FROM media_jobs
    WHERE run_id = ${runId} AND node_id = ${nodeId} AND status IN ('queued', 'sent')
  ` as unknown as Array<{ total: number }>;
  if (Number(pending[0]?.total || 0) > 0) return null;
  await sql`
    UPDATE graph_run_steps SET next_attempt_at = NOW()
    WHERE run_id = ${runId} AND node_id = ${nodeId} AND status = 'waiting'
  `;
  const rows = await sql`
    UPDATE graph_runs SET resume_at = NOW(), updated_at = NOW()
    WHERE id = ${runId} AND status = 'waiting' RETURNING project_id
  ` as unknown as Array<{ project_id: string }>;
  return rows[0] ? { projectId: String(rows[0].project_id), runId } : null;
}

export async function pump(projectId: string): Promise<number> {
  await ensureMediaJobSchema();
  const sql = db();
  const bots = await sql`
    SELECT DISTINCT bot_id FROM media_jobs
    WHERE project_id = ${projectId} AND status = 'queued' AND bot_id IS NOT NULL
  ` as unknown as Array<{ bot_id: string }>;
  if (bots.length === 0) return 0;
  const known = new Map((await loadTelegramBots(projectId)).map((bot) => [bot.id, bot] as [string, TgBot]));
  let sent = 0;

  for (const entry of bots) {
    const name = `media-pump:${projectId}:${entry.bot_id}`;
    if (!(await lock(name, 25))) continue;
    try {
      for (let guard = 0; guard < 5; guard += 1) {
        const busy = await sql`
          SELECT 1 FROM media_jobs WHERE project_id = ${projectId} AND bot_id = ${entry.bot_id} AND status = 'sent' LIMIT 1
        `;
        if (busy.length) break;
        const next = await sql`
          SELECT * FROM media_jobs
          WHERE project_id = ${projectId} AND bot_id = ${entry.bot_id} AND status = 'queued'
            AND (
              run_id LIKE 'probe:%'
              OR EXISTS (SELECT 1 FROM graph_runs r WHERE r.id = media_jobs.run_id AND r.status IN ('queued', 'running', 'waiting', 'paused'))
            )
          ORDER BY created_at ASC, item_order ASC LIMIT 1
        ` as unknown as JobRow[];
        const job = next[0];
        if (!job) break;
        const bot = known.get(entry.bot_id);
        try {
          if (!bot || !bot.enabled || !job.chat_ref) throw new Error("بات دانلودر پیدا نشد یا غیرفعال است.");
          const template = bot.template.includes("{url}") ? bot.template.replace(/\{url\}/g, job.source_url) : `${bot.template} ${job.source_url}`;
          const result = await telegramRequest<{ message_id: number }>("sendMessage", {
            chat_id: job.chat_ref,
            text: template,
            link_preview_options: { is_disabled: true }
          }, 10_000);
          await sql`
            UPDATE media_jobs
            SET status = 'sent', request_message_id = ${result.message_id}, sent_at = NOW(), error = NULL,
                deadline_at = NOW() + make_interval(secs => ${job.wait_seconds})
            WHERE id = ${job.id} AND status = 'queued'
          `;
          sent += 1;
          break;
        } catch (error) {
          const reason = hint(error instanceof Error ? error.message : "ارسال درخواست به بات دانلودر ناموفق بود.").slice(0, 600);
          await sql`
            UPDATE media_jobs SET status = 'failed', error = ${reason}, done_at = NOW()
            WHERE id = ${job.id} AND status = 'queued'
          `;
          await settle(job.run_id, job.node_id);
        }
      }
    } finally {
      await unlock(name);
    }
  }
  return sent;
}

export async function sweep(projectId: string): Promise<string[]> {
  await ensureMediaJobSchema();
  const sql = db();

  await sql`
    UPDATE media_jobs SET status = 'skipped', done_at = NOW(), error = 'اجرای مرتبط دیگر فعال نیست.'
    WHERE project_id = ${projectId} AND status = 'queued' AND run_id NOT LIKE 'probe:%'
      AND NOT EXISTS (SELECT 1 FROM graph_runs r WHERE r.id = media_jobs.run_id AND r.status IN ('queued', 'running', 'waiting', 'paused'))
  `;

  const expired = await sql`
    UPDATE media_jobs
    SET status = 'timeout', done_at = NOW(), error = COALESCE(error, 'پاسخی از بات دانلودر در مهلت مقرر نیامد.')
    WHERE project_id = ${projectId}
      AND ((status = 'sent' AND deadline_at < NOW()) OR (status = 'queued' AND created_at < NOW() - INTERVAL '20 minutes'))
    RETURNING run_id, node_id
  ` as unknown as Array<{ run_id: string; node_id: string }>;

  const woken: string[] = [];
  const seen = new Set<string>();
  for (const row of expired) {
    const key = `${row.run_id}:${row.node_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const wake = await settle(row.run_id, row.node_id);
    if (wake) woken.push(wake.runId);
  }

  await sql`
    DELETE FROM media_jobs
    WHERE project_id = ${projectId} AND status NOT IN ('queued', 'sent') AND created_at < NOW() - INTERVAL '14 days'
  `;

  await pump(projectId);
  return woken;
}

function pick(message: IncomingMessage): { fileId: string; fileKind: string; kind: "image" | "video" } | null {
  if (message.video) return { fileId: message.video.file_id, fileKind: "video", kind: "video" };
  if (message.animation) return { fileId: message.animation.file_id, fileKind: "animation", kind: "video" };
  if (message.document && (message.document.mime_type || "").startsWith("video/")) {
    return { fileId: message.document.file_id, fileKind: "document", kind: "video" };
  }
  if (message.photo && message.photo.length > 0) {
    return { fileId: message.photo[message.photo.length - 1].file_id, fileKind: "photo", kind: "image" };
  }
  return null;
}

export async function handleReply(message: IncomingMessage): Promise<{
  handled: boolean;
  wake: { projectId: string; runId: string } | null;
}> {
  if (!message.from?.is_bot) return { handled: false, wake: null };
  await ensureMediaJobSchema();
  const sql = db();
  const open = await sql`SELECT * FROM media_jobs WHERE status = 'sent' ORDER BY sent_at ASC` as unknown as JobRow[];
  const fromId = String(message.from.id);
  const chatId = String(message.chat.id);
  const username = (message.from.username || "").toLowerCase();

  const mine = open.filter((job) => {
    const ref = (job.chat_ref || "").replace(/^@/, "").toLowerCase();
    return Boolean(ref) && (ref === fromId || ref === chatId || (username !== "" && ref === username));
  });
  if (mine.length === 0) return { handled: false, wake: null };

  const replied = message.reply_to_message?.message_id;
  const job = replied
    ? mine.find((entry) => Number(entry.request_message_id) === replied)
    : mine.length === 1 ? mine[0] : undefined;
  if (!job) return { handled: false, wake: null };
  const media = pick(message);
  const accepted = media !== null && (media.kind === "video" || job.kind === "image" || job.platform === "twitter");

  if (!media || !accepted) {
    const note = (message.text || message.caption || (media ? "photo" : "پیام بدون فایل")).slice(0, 500);
    await sql`UPDATE media_jobs SET last_text = ${note} WHERE id = ${job.id} AND status = 'sent'`;
    return { handled: true, wake: null };
  }

  const updated = await sql`
    UPDATE media_jobs
    SET status = 'done', file_id = ${media.fileId}, file_kind = ${media.fileKind}, kind = ${media.kind},
        reply_message_id = ${message.message_id}, done_at = NOW(), error = NULL,
        last_text = COALESCE(${message.caption ?? null}, last_text)
    WHERE id = ${job.id} AND status = 'sent'
    RETURNING project_id, run_id, node_id, source_url
  ` as unknown as Array<{ project_id: string; run_id: string; node_id: string; source_url: string }>;
  const row = updated[0];
  if (!row) return { handled: true, wake: null };

  await rememberFile(row.project_id, row.source_url, media.fileId, media.fileKind).catch(() => undefined);
  const wake = await settle(row.run_id, row.node_id);
  await pump(row.project_id).catch(() => undefined);
  return { handled: true, wake };
}

export async function startProbe(projectId: string, bot: TgBot, url: string): Promise<string> {
  const runId = `probe:${randomUUID()}`;
  const info = classifyUrl(url);
  await createJobs(projectId, runId, "probe", null, [{
    order: 0,
    url,
    kind: "video",
    platform: info?.platform || "",
    method: "downloader",
    botId: bot.id,
    chatRef: bot.chatRef,
    waitSeconds: bot.waitSeconds
  }]);
  await pump(projectId);
  return runId;
}

export async function recentJobs(projectId: string, limit = 60) {
  await ensureMediaJobSchema();
  return await db()`
    SELECT j.id, j.run_id, j.node_id, j.source_url, j.kind, j.platform, j.method, j.bot_id, b.name AS bot_name,
           j.status, j.file_id, j.file_kind, j.last_text, j.error, j.created_at, j.sent_at, j.done_at, j.deadline_at
    FROM media_jobs j
    LEFT JOIN graph_bots b ON b.id = j.bot_id AND b.project_id = j.project_id
    WHERE j.project_id = ${projectId}
    ORDER BY j.created_at DESC
    LIMIT ${Math.min(200, Math.max(1, limit))}
  `;
}

export async function jobCounts(projectId: string): Promise<Record<string, number>> {
  await ensureMediaJobSchema();
  const rows = await db()`
    SELECT status, COUNT(*)::int AS total FROM media_jobs
    WHERE project_id = ${projectId} AND created_at > NOW() - INTERVAL '24 hours'
    GROUP BY status
  ` as unknown as Array<{ status: string; total: number }>;
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.total)]));
}

export async function retryJob(projectId: string, jobId: string): Promise<boolean> {
  await ensureMediaJobSchema();
  const rows = await db()`
    UPDATE media_jobs
    SET status = 'queued', error = NULL, last_text = NULL, sent_at = NULL, deadline_at = NULL, done_at = NULL,
        request_message_id = NULL, created_at = NOW()
    WHERE id = ${jobId} AND project_id = ${projectId} AND method = 'downloader' AND status IN ('failed', 'timeout', 'skipped')
    RETURNING id
  `;
  if (rows.length) await pump(projectId);
  return rows.length > 0;
}

export async function cancelJob(projectId: string, jobId: string): Promise<boolean> {
  await ensureMediaJobSchema();
  const rows = await db()`
    UPDATE media_jobs SET status = 'skipped', done_at = NOW(), error = 'توسط کاربر لغو شد.'
    WHERE id = ${jobId} AND project_id = ${projectId} AND status IN ('queued', 'sent')
    RETURNING run_id, node_id
  ` as unknown as Array<{ run_id: string; node_id: string }>;
  if (!rows[0]) return false;
  await settle(rows[0].run_id, rows[0].node_id);
  await pump(projectId);
  return true;
}

export async function previewJobFile(projectId: string, jobId: string): Promise<void> {
  await ensureMediaJobSchema();
  const rows = await db()`
    SELECT file_id, file_kind, source_url FROM media_jobs
    WHERE id = ${jobId} AND project_id = ${projectId} AND status = 'done' AND file_id IS NOT NULL LIMIT 1
  ` as unknown as Array<{ file_id: string; file_kind: string | null; source_url: string }>;
  const job = rows[0];
  if (!job) throw new Error("فایلی برای این کار ثبت نشده است.");
  const settings = await db()`
    SELECT value FROM project_settings WHERE project_id = ${projectId} AND setting_key = 'review_chat_id' LIMIT 1
  ` as unknown as Array<{ value: unknown }>;
  const configured = typeof settings[0]?.value === "string" ? settings[0].value.trim() : "";
  let chatId = configured;
  if (!chatId && projectId === "content-engine") {
    try { chatId = config.telegramAdminChatId; } catch { chatId = ""; }
  }
  if (!chatId) throw new Error("چت بازبینی پروژه تنظیم نشده است.");
  const map: Record<string, [string, string]> = {
    photo: ["sendPhoto", "photo"],
    animation: ["sendAnimation", "animation"],
    document: ["sendDocument", "document"],
    video: ["sendVideo", "video"]
  };
  const [method, field] = map[job.file_kind || "video"] || map.video;
  await telegramRequest(method, { chat_id: chatId, [field]: job.file_id, caption: job.source_url.slice(0, 900) }, 40_000);
}
