import { load } from "cheerio";
import { safeHttp } from "@/lib/safe-http";
import { classifyUrl, type Classified } from "@/lib/media";

export type ExtractedMedia = Classified & { order: number; via: string };
export type ExtractionReport = {
  items: ExtractedMedia[];
  tier: "scoped" | "body" | "raw" | "none";
  scope: string;
  finalUrl: string;
  htmlBytes: number;
};

type Raw = { key: string; url: string; kind: "image" | "video"; platform: string; position: number; via: string };

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SCOPES = [".news-post-content", "#news-post-content", ".news-post", "[itemprop='articleBody']", ".blog-post-content", "article", ".post-content", "main"];
const NOISE = "script, style, noscript, nav, header, footer, aside, form, .sidebar, .related, .comments, .wh-ad, [class*='advert'], [class*='sponsor'], [class*='related']";
const SKIP_IMAGE = /(\/icons?\/|\/avatars?\/|\/flags?\/|sprite|emoji|spacer|pixel|blank\.gif|\/logo|badge|doubleclick|googlesyndication)/i;
const YOUTUBE = /(?:youtube\.com\/(?:embed|shorts|live)\/|youtube-nocookie\.com\/embed\/|youtube\.com\/watch\?(?:[^"'<>\s]*?&)?v=|youtu\.be\/|i\.ytimg\.com\/vi(?:_webp)?\/|img\.youtube\.com\/vi\/|\[youtube=)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/g;
const TWEET = /\/\/(?:mobile\.|www\.)?(?:twitter|x)\.com\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{5,25})/g;

async function fetchPage(link: string, timeoutMs: number): Promise<{ html: string; finalUrl: string }> {
  let current = link;
  for (let hop = 0; hop < 3; hop += 1) {
    const response = await safeHttp({
      url: current,
      timeoutMs,
      maxBytes: 3_000_000,
      headers: {
        "user-agent": BROWSER_UA,
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
        "accept-language": "en-US,en;q=0.9"
      }
    });
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.location) {
      current = new URL(response.headers.location, current).toString();
      continue;
    }
    if (response.status < 200 || response.status >= 300) throw new Error(`صفحه مقاله با HTTP ${response.status} پاسخ داد.`);
    return { html: response.body, finalUrl: current };
  }
  throw new Error("تعداد تغییرمسیرهای صفحه مقاله بیش از حد مجاز است.");
}

function absolute(raw: string, base: string): string | null {
  const value = raw.trim().replace(/&amp;/g, "&");
  if (!value || value.startsWith("data:") || value.startsWith("javascript:")) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function keyOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}${parsed.pathname}`.toLowerCase();
  } catch {
    return url;
  }
}

function locate(html: string, raw: string): number {
  const direct = html.indexOf(raw);
  if (direct >= 0) return direct;
  const escaped = html.indexOf(raw.replace(/&/g, "&amp;"));
  return escaped >= 0 ? escaped : html.length;
}

function scan(source: string, base: string): Raw[] {
  const html = source.replace(/\\\//g, "/").replace(/\\u002[Ff]/g, "/");
  const found: Raw[] = [];

  for (const match of html.matchAll(YOUTUBE)) {
    found.push({
      key: `yt:${match[1]}`,
      url: `https://www.youtube.com/watch?v=${match[1]}`,
      kind: "video",
      platform: "youtube",
      position: match.index ?? 0,
      via: "youtube"
    });
  }

  for (const match of html.matchAll(TWEET)) {
    found.push({
      key: `tw:${match[2]}`,
      url: `https://x.com/${match[1]}/status/${match[2]}`,
      kind: "video",
      platform: "twitter",
      position: match.index ?? 0,
      via: "tweet"
    });
  }

  const $ = load(html);

  $("img").each((_, element) => {
    const node = $(element);
    const raw = node.attr("data-src") || node.attr("data-original") || node.attr("data-lazy-src") || node.attr("src") || "";
    const url = absolute(raw, base);
    if (!url || SKIP_IMAGE.test(url) || /ytimg\.com\/vi/.test(url)) return;
    const marker = `${node.attr("class") || ""} ${node.attr("id") || ""}`;
    if (/avatar|icon|emoji|logo/i.test(marker)) return;
    const width = Number(node.attr("width") || 0);
    if (width > 0 && width < 80) return;
    found.push({ key: `img:${keyOf(url)}`, url, kind: "image", platform: "", position: locate(html, raw), via: "img" });
  });

  $("video[src], video source[src]").each((_, element) => {
    const raw = $(element).attr("src") || "";
    const url = absolute(raw, base);
    if (!url) return;
    found.push({ key: `vid:${keyOf(url)}`, url, kind: "video", platform: "", position: locate(html, raw), via: "video" });
  });

  $("iframe[src]").each((_, element) => {
    const raw = $(element).attr("src") || "";
    const url = absolute(raw, base);
    const info = url ? classifyUrl(url) : null;
    if (!url || !info || !info.platform || info.platform === "youtube" || info.platform === "twitter") return;
    found.push({ key: `if:${keyOf(url)}`, url, kind: "video", platform: info.platform, position: locate(html, raw), via: "iframe" });
  });

  return found;
}

function merge(raw: Raw[], lead: string | null, base: string, limit: number): ExtractedMedia[] {
  const ordered: Raw[] = [];
  const leadUrl = lead ? absolute(lead, base) : null;
  if (leadUrl) ordered.push({ key: `img:${keyOf(leadUrl)}`, url: leadUrl, kind: "image", platform: "", position: -1, via: "lead" });
  ordered.push(...[...raw].sort((a, b) => a.position - b.position));

  const seen = new Set<string>();
  const out: ExtractedMedia[] = [];
  for (const entry of ordered) {
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    let host = "";
    try {
      host = new URL(entry.url).hostname.toLowerCase();
    } catch {
      continue;
    }
    const info = classifyUrl(entry.url);
    out.push({ url: entry.url, host, kind: entry.kind, platform: entry.platform || info?.platform || "", order: out.length, via: entry.via });
    if (out.length >= limit) break;
  }
  return out;
}

export function scanText(source: string, base: string): Raw[] {
  return scan(source, base);
}

export async function extractArticleMedia(input: {
  link: string;
  lead?: string | null;
  timeoutMs?: number;
  limit?: number;
}): Promise<ExtractionReport> {
  const page = await fetchPage(input.link, input.timeoutMs ?? 8_000);
  const limit = input.limit ?? 8;
  const lead = input.lead ?? null;
  const $ = load(page.html);

  const start = page.html.search(/<h1[\s>]/i);
  const from = start >= 0 ? start : 0;
  const rawSlice = page.html.slice(from, from + 60_000);

  let primary: Raw[] = [];
  let tier: ExtractionReport["tier"] = "none";
  let scope = "";

  for (const selector of SCOPES) {
    const element = $(selector).first();
    if (!element.length) continue;
    const clone = element.clone();
    clone.find(NOISE).remove();
    const inner = clone.html() || "";
    if (inner.length < 300) continue;
    const found = scan(inner, page.finalUrl);
    if (found.length) {
      primary = found;
      tier = "scoped";
      scope = selector;
      break;
    }
  }

  if (primary.length === 0) {
    const body = $("body").first().clone();
    body.find(NOISE).remove();
    const found = scan(body.html() || "", page.finalUrl);
    if (found.length) {
      primary = found;
      tier = "body";
      scope = "body";
    }
  }

  if (!primary.some((entry) => entry.kind === "video")) {
    const extra = scan(rawSlice, page.finalUrl).filter((entry) => entry.kind === "video").map((entry) => ({ ...entry, via: "raw-video" }));
    if (extra.length) {
      primary = [...primary, ...extra];
      if (tier === "none") tier = "raw";
    }
  }

  return {
    items: merge(primary, lead, page.finalUrl, limit),
    tier,
    scope,
    finalUrl: page.finalUrl,
    htmlBytes: page.html.length
  };
}
