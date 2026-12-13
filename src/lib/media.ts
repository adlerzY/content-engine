import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { safeHttp } from "@/lib/safe-http";
import { telegramCall } from "@/lib/bots";
import type { MediaRoute } from "@/lib/graph-types";

export type Classified = { url: string; host: string; kind: "image" | "video" | "page"; platform: string };
export type ProbeResult = { ok: boolean; kind: "image" | "video" | "other"; bytes: number; reason: string };
export type PlanItem = {
  url: string;
  kind: Classified["kind"];
  platform: string;
  method: "direct" | "downloader" | "skip";
  botId: string;
  botName: string;
  reason: string;
  routeId: string;
};
export type DownloaderSpec = {
  endpoint: string;
  method: "GET" | "POST";
  authHeader: string;
  authScheme: string;
  requestField: string;
  resultPath: string;
  echoPath: string;
  timeoutSeconds: number;
  token: string;
};

const PLATFORMS: Array<[string, RegExp]> = [
  ["youtube", /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/],
  ["vimeo", /(^|\.)vimeo\.com$/],
  ["twitter", /(^|\.)(twitter\.com|x\.com)$/],
  ["instagram", /(^|\.)instagram\.com$/],
  ["tiktok", /(^|\.)tiktok\.com$/],
  ["twitch", /(^|\.)(twitch\.tv)$/],
  ["reddit", /(^|\.)(reddit\.com|redd\.it)$/]
];

export function classifyUrl(raw: string): Classified | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    url.hash = "";
    const host = url.hostname.toLowerCase();
    const platform = PLATFORMS.find(([, pattern]) => pattern.test(host))?.[0] || "";
    const path = url.pathname.toLowerCase();
    const kind: Classified["kind"] = /\.(jpe?g|png|webp|gif)$/.test(path)
      ? "image"
      : /\.(mp4|webm|mov|m4v)$/.test(path)
        ? "video"
        : platform
          ? "video"
          : "page";
    return { url: url.toString(), host, kind, platform };
  } catch {
    return null;
  }
}

export function extractMediaUrls(input: { imageUrl?: string | null; excerpt?: string | null; link?: string | null }): Classified[] {
  const found = new Set<string>();
  if (input.imageUrl) found.add(input.imageUrl);
  for (const match of (input.excerpt || "").matchAll(/https?:\/\/[^\s<>"')]+/g)) found.add(match[0]);
  if (input.link) found.add(input.link);
  const result: Classified[] = [];
  const seen = new Set<string>();
  for (const raw of found) {
    const item = classifyUrl(raw);
    if (!item || seen.has(item.url)) continue;
    if (item.kind === "page" && item.url !== input.link) continue;
    if (item.kind === "page") continue;
    seen.add(item.url);
    result.push(item);
    if (result.length >= 8) break;
  }
  return result;
}

export function matchRoute(routes: MediaRoute[], item: Classified): MediaRoute | null {
  for (const route of routes) {
    const pattern = route.pattern.trim();
    if (!pattern) continue;
    if (route.type === "domain") {
      const wanted = pattern.toLowerCase().replace(/^www\./, "");
      const host = item.host.replace(/^www\./, "");
      if (host === wanted || host.endsWith(`.${wanted}`)) return route;
    } else if (route.type === "media_type") {
      if (pattern === item.kind || pattern === item.platform) return route;
    } else {
      let hit = false;
      try {
        hit = new RegExp(pattern, "i").test(item.url);
      } catch {
        hit = item.url.toLowerCase().includes(pattern.toLowerCase());
      }
      if (hit) return route;
    }
  }
  return null;
}

export async function probeDirect(url: string, maxMb: number): Promise<ProbeResult> {
  try {
    let current = url;
    for (let hop = 0; hop < 3; hop += 1) {
      let response = await safeHttp({ url: current, method: "HEAD", timeoutMs: 6_000 });
      if ([405, 403, 501].includes(response.status)) {
        response = await safeHttp({ url: current, method: "GET", timeoutMs: 6_000, maxBytes: 512 });
      }
      if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.location) {
        current = new URL(response.headers.location, current).toString();
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        return { ok: false, kind: "other", bytes: 0, reason: `پاسخ HTTP ${response.status}` };
      }
      const type = (response.headers["content-type"] || "").toLowerCase();
      const bytes = Number(response.headers["content-length"] || 0);
      const kind = type.startsWith("image/") ? "image" : type.startsWith("video/") ? "video" : "other";
      if (kind === "other") return { ok: false, kind, bytes, reason: "محتوا تصویر یا ویدیوی مستقیم نیست." };
      const limit = (kind === "image" ? 5 : Math.min(20, Math.max(1, maxMb))) * 1024 * 1024;
      if (bytes > limit) return { ok: false, kind, bytes, reason: "حجم فایل از سقف ارسال مستقیم با URL در تلگرام بیشتر است." };
      return { ok: true, kind, bytes, reason: bytes ? "" : "حجم فایل اعلام نشده است." };
    }
    return { ok: false, kind: "other", bytes: 0, reason: "تعداد تغییرمسیرها بیش از حد مجاز است." };
  } catch (error) {
    return { ok: false, kind: "other", bytes: 0, reason: error instanceof Error ? error.message : "بررسی آدرس ناموفق بود." };
  }
}

export async function planMedia(
  items: Classified[],
  routes: MediaRoute[],
  bots: Map<string, { id: string; name: string; enabled: boolean; platforms?: string[] }>,
  options: { preferDirect: boolean; maxMb: number }
): Promise<PlanItem[]> {
  return Promise.all(items.slice(0, 8).map(async (item): Promise<PlanItem> => {
    const route = matchRoute(routes, item);
    const base = { url: item.url, kind: item.kind, platform: item.platform, botId: "", botName: "", routeId: route?.id || "" };

    if (route?.mode === "downloader") {
      const bot = bots.get(route.botId);
      if (!bot || !bot.enabled) {
        return { ...base, method: "skip", reason: "Downloader Bot این مسیر پیدا نشد یا غیرفعال است." };
      }
      return { ...base, method: "downloader", botId: bot.id, botName: bot.name, reason: "مطابق مسیر تعریف‌شده." };
    }

    const fallback = !route && item.platform
      ? [...bots.values()].find((bot) => bot.enabled && (bot.platforms || []).includes(item.platform))
      : undefined;
    if (fallback) {
      return { ...base, method: "downloader", botId: fallback.id, botName: fallback.name, reason: "مطابق پلتفرم ثبت‌شده برای Bot." };
    }

    if (options.preferDirect || route?.mode === "direct") {
      const probe = await probeDirect(item.url, options.maxMb);
      if (probe.ok) return { ...base, method: "direct", reason: probe.reason || "ارسال مستقیم با URL ممکن است." };
      return {
        ...base,
        method: "skip",
        reason: route ? probe.reason : `${probe.reason} برای این آدرس Downloader Bot تعیین نشده است.`
      };
    }

    return { ...base, method: "skip", reason: "ارسال مستقیم غیرفعال است و مسیر Downloader تعریف نشده." };
  }));
}
function getPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.split(".").filter(Boolean)) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function mediaId(value: string): string {
  try {
    const url = new URL(value);
    if (url.hostname.includes("youtu.be")) return url.pathname.slice(1);
    return url.searchParams.get("v") || url.pathname.replace(/\/+$/, "").split("/").pop() || value;
  } catch {
    return value;
  }
}

function sameMedia(requested: string, echoed: string): boolean {
  if (requested === echoed) return true;
  const id = mediaId(requested);
  return id.length >= 6 && (mediaId(echoed) === id || echoed.includes(id));
}

export async function runDownloader(
  spec: DownloaderSpec,
  requestedUrl: string,
  maxMb = 20
): Promise<{ ok: boolean; fileUrl: string; verified: boolean; reason: string }> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (spec.token) headers[spec.authHeader.toLowerCase()] = `${spec.authScheme ? `${spec.authScheme} ` : ""}${spec.token}`;
  let target = spec.endpoint;
  let body: string | undefined;
  if (spec.method === "POST") {
    headers["content-type"] = "application/json";
    body = JSON.stringify({ [spec.requestField]: requestedUrl });
  } else {
    const url = new URL(target);
    url.searchParams.set(spec.requestField, requestedUrl);
    target = url.toString();
  }

  try {
    const response = await safeHttp({
      url: target,
      method: spec.method,
      headers,
      body,
      timeoutMs: Math.min(20, Math.max(3, spec.timeoutSeconds)) * 1000,
      maxBytes: 500_000
    });
    if (response.status < 200 || response.status >= 300) {
      return { ok: false, fileUrl: "", verified: false, reason: `سرویس Downloader با HTTP ${response.status} پاسخ داد.` };
    }
    let json: unknown;
    try {
      json = JSON.parse(response.body);
    } catch {
      return { ok: false, fileUrl: "", verified: false, reason: "پاسخ سرویس JSON معتبر نیست." };
    }
    const fileUrl = getPath(json, spec.resultPath);
    if (typeof fileUrl !== "string" || !fileUrl.startsWith("https://") || !classifyUrl(fileUrl)) {
      return { ok: false, fileUrl: "", verified: false, reason: "پاسخ سرویس آدرس HTTPS معتبری در فیلد نتیجه ندارد." };
    }
    if (spec.echoPath) {
      const echoed = getPath(json, spec.echoPath);
      if (typeof echoed !== "string" || !sameMedia(requestedUrl, echoed)) {
        return { ok: false, fileUrl, verified: false, reason: "شناسه‌ی ویدیوی پاسخ با درخواست اولیه یکسان نیست." };
      }
    }
    const probe = await probeDirect(fileUrl, maxMb);
    if (!probe.ok) return { ok: false, fileUrl, verified: false, reason: `فایل دریافتی قابل ارسال نیست: ${probe.reason}` };
    return {
      ok: true,
      fileUrl,
      verified: Boolean(spec.echoPath),
      reason: spec.echoPath ? "" : "تطبیق ویدیو با درخواست ممکن نبود؛ echoPath تنظیم نشده است."
    };
  } catch (error) {
    return { ok: false, fileUrl: "", verified: false, reason: error instanceof Error ? error.message : "فراخوانی Downloader ناموفق بود." };
  }
}

const hashOf = (url: string) => createHash("sha256").update(url).digest("hex");

export async function getCachedFileId(projectId: string, botId: string, url: string): Promise<string | null> {
  const rows = await db()`
    SELECT file_id FROM graph_media_cache
    WHERE project_id = ${projectId} AND bot_id = ${botId} AND source_hash = ${hashOf(url)} LIMIT 1
  ` as unknown as Array<{ file_id: string }>;
  return rows[0]?.file_id || null;
}

export async function putCachedFileId(projectId: string, botId: string, url: string, fileId: string, kind: string): Promise<void> {
  await db()`
    INSERT INTO graph_media_cache (project_id, bot_id, source_hash, file_id, kind)
    VALUES (${projectId}, ${botId}, ${hashOf(url)}, ${fileId}, ${kind})
    ON CONFLICT (project_id, bot_id, source_hash) DO UPDATE SET file_id = EXCLUDED.file_id, kind = EXCLUDED.kind
  `;
}

export async function sendMedia(input: {
  token: string;
  chatId: string;
  kind: "image" | "video";
  url?: string;
  fileId?: string;
  caption?: string;
}): Promise<{ messageId: number; fileId: string }> {
  const method = input.kind === "image" ? "sendPhoto" : "sendVideo";
  const field = input.kind === "image" ? "photo" : "video";
  const result = await telegramCall<{
    message_id: number;
    photo?: Array<{ file_id: string }>;
    video?: { file_id: string };
  }>(input.token, method, {
    chat_id: input.chatId,
    [field]: input.fileId || input.url,
    ...(input.caption ? { caption: input.caption, parse_mode: "HTML" } : {})
  }, 25_000);
  const fileId = input.kind === "image"
    ? result.photo?.[result.photo.length - 1]?.file_id || ""
    : result.video?.file_id || "";
  return { messageId: result.message_id, fileId };
}