import { createHash } from "node:crypto";
import Parser from "rss-parser";
import { load } from "cheerio";
import type { FeedArticle } from "@/lib/types";

const parser = new Parser({
  timeout: 15_000,
  customFields: {
    item: [["content:encoded", "contentEncoded"], ["media:content", "mediaContent"]]
  }
});

type RawItem = Record<string, unknown>;
type DomLike = {
  name?: string;
  tagName?: string;
  parent?: DomLike | null;
  attribs?: Record<string, string>;
};

const ALLOWED_FEED_HOSTS = new Set(["www.wowhead.com", "wowhead.com"]);
const ALLOWED_IMAGE_HOSTS = new Set(["wowhead.com", "wow.zamimg.com"]);

const AD_MARKER_RE = /(^|[\s_-])(?:ad|ads|advert|advertisement|sponsored|sponsor|promo|promotion|affiliate)(?=$|[\s_-])/i;
const EXPLICIT_AD_RE = /\b(?:sponsored|advertisement|advertorial|paid partnership|promoted content|affiliate content)\b/i;
const PROMOTIONAL_TITLE_RE = /\b(?:sponsored|advertorial|advertisement|paid partnership|promoted content|promo(?:tional)?\s+(?:offer|content)|coupon(?:\s+code)?|promo code|save up to|(?:\d{1,2}|100)%\s*off|black friday|cyber monday|gear store|shop now|buy now|buy\s+\d+\s+(?:days?|months?|years?)|limited[- ]time\s+(?:offer|sale)|store sale|on sale|discounts?)\b/i;

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanText(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";

  const $ = load(value);
  $("script, style, noscript, iframe, object, embed, form, svg").remove();

  $("*").each((_, element) => {
    const attrs = (element as unknown as DomLike).attribs || {};
    const marker = [
      attrs.id || "",
      attrs.class || "",
      attrs["aria-label"] || "",
      ...Object.entries(attrs)
        .filter(([name]) => name.toLowerCase().startsWith("data-ad") || name.toLowerCase().startsWith("data-sponsored"))
        .map(([name, attrValue]) => `${name} ${attrValue}`)
    ].join(" ");

    if (AD_MARKER_RE.test(marker)) $(element).remove();
  });

  return $.root().text().replace(/\s+/g, " ").trim();
}

function normalizeArticleLink(value: unknown): string | null {
  const raw = asString(value);
  if (!raw) return null;

  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (!ALLOWED_FEED_HOSTS.has(url.hostname.toLowerCase())) return null;
    if (!/^\/news\//i.test(url.pathname) || /^\/news\/rss(?:\/|$)/i.test(url.pathname)) return null;

    url.protocol = "https:";
    url.hostname = "www.wowhead.com";
    url.hash = "";
    // Drop tracking parameters; the canonical article URL is enough.
    url.search = "";
    return url.toString();
  } catch {
    return null;
  }
}

function isPromotionalItem(item: RawItem, title: string): boolean {
  const categories = Array.isArray(item.categories)
    ? item.categories.map(asString).join(" ")
    : asString(item.category);

  const description = asString(item.description) || asString(item.contentEncoded) || asString(item.content);
  const openingText = cleanText(description).slice(0, 240);

  return (
    EXPLICIT_AD_RE.test(categories) ||
    EXPLICIT_AD_RE.test(openingText) ||
    PROMOTIONAL_TITLE_RE.test(title)
  );
}

function isAllowedImage(value: unknown): string | null {
  const raw = asString(value);
  if (!raw) return null;

  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    const allowed = ALLOWED_IMAGE_HOSTS.has(host) || host.endsWith(".wowhead.com") || host.endsWith(".wow.zamimg.com");
    return url.protocol === "https:" && allowed ? url.toString() : null;
  } catch {
    return null;
  }
}

function getImage(item: RawItem, html: string): string | null {
  const enclosure = item.enclosure as { url?: string } | undefined;
  const enclosureUrl = isAllowedImage(enclosure?.url);
  if (enclosureUrl) return enclosureUrl;

  const media = item.mediaContent as { $?: { url?: string }; url?: string } | undefined;
  const mediaUrl = isAllowedImage(media?.$?.url || media?.url);
  if (mediaUrl) return mediaUrl;

  const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return match?.[1] ? isAllowedImage(match[1]) : null;
}

function looksLikeFeed(xml: string): boolean {
  return /<\s*(?:rss|rdf:RDF|feed)\b/i.test(xml.slice(0, 12_000));
}

function parseWithTolerantHtml(xml: string): RawItem[] {
  const normalized = xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1");
  const $ = load(normalized);
  const nodes = $.root().find("item").toArray();

  const isFeedItem = (node: unknown): boolean => {
    let parent = (node as DomLike).parent;
    while (parent) {
      const name = String(parent.name || parent.tagName || "").toLowerCase();
      if (name === "channel" || name === "rdf:rdf") return true;
      parent = parent.parent || null;
    }
    return false;
  };

  return nodes.filter(isFeedItem).map((node) => {
    const $item = $(node);
    const children = $item.children().toArray();

    const childName = (child: unknown) => {
      const dom = child as DomLike;
      return String(dom.name || dom.tagName || "").toLowerCase();
    };
    const childText = (...names: string[]) => {
      const found = children.find((child) => names.includes(childName(child)));
      return found ? $(found).text().trim() : "";
    };
    const childAttributes = (...names: string[]) => {
      const found = children.find((child) => names.includes(childName(child)));
      return found ? ((found as unknown as DomLike).attribs || {}) : {};
    };

    const categories = children
      .filter((child) => childName(child) === "category")
      .map((child) => $(child).text().trim())
      .filter(Boolean);

    const enclosure = childAttributes("enclosure");
    const media = childAttributes("media:content");

    return {
      title: childText("title"),
      link: childText("link"),
      guid: childText("guid", "id"),
      pubDate: childText("pubdate", "published", "updated"),
      description: childText("description", "summary"),
      contentEncoded: childText("content:encoded", "content"),
      categories,
      enclosure: enclosure.url ? { url: enclosure.url } : undefined,
      mediaContent: media.url ? { $: { url: media.url } } : undefined
    } satisfies RawItem;
  });
}

async function parseFeedItems(xml: string): Promise<RawItem[]> {
  if (!looksLikeFeed(xml)) {
    throw new Error("Wowhead did not return RSS/XML. The response may be an HTML challenge or block page.");
  }

  try {
    const parsed = await parser.parseString(xml);
    if (Array.isArray(parsed.items) && parsed.items.length > 0) {
      return parsed.items as unknown as RawItem[];
    }
  } catch {
  }

  const tolerantItems = parseWithTolerantHtml(xml);
  if (tolerantItems.length > 0) return tolerantItems;

  throw new Error("Wowhead returned an RSS-shaped document, but no feed items could be parsed.");
}

async function downloadFeed(feedUrl: string): Promise<string> {
  const requestedUrl = new URL(feedUrl);
  if (
    requestedUrl.protocol !== "https:" ||
    !ALLOWED_FEED_HOSTS.has(requestedUrl.hostname.toLowerCase()) ||
    !["/news/rss/all", "/news&rss"].includes(requestedUrl.pathname)
  ) {
    throw new Error("WOWHEAD_RSS_URL must point to an official Wowhead news RSS endpoint.");
  }

  const response = await fetch(requestedUrl, {
    headers: {
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      accept: "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8",
      "accept-language": "en-US,en;q=0.9"
    },
    redirect: "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(20_000)
  });

  if (!response.ok) throw new Error(`Wowhead RSS returned HTTP ${response.status}.`);

  const finalUrl = new URL(response.url);
  if (!ALLOWED_FEED_HOSTS.has(finalUrl.hostname.toLowerCase())) {
    throw new Error("Wowhead RSS redirected outside the official Wowhead domain; response rejected.");
  }

  const xml = await response.text();
  if (!looksLikeFeed(xml)) {
    const contentType = response.headers.get("content-type") || "unknown";
    throw new Error(`Wowhead returned a non-RSS response (content-type: ${contentType}).`);
  }

  return xml;
}

export async function fetchWowheadArticles(feedUrl: string): Promise<FeedArticle[]> {
  const candidates = [
    feedUrl,
    "https://www.wowhead.com/news&rss"
  ].filter((url, index, list) => list.indexOf(url) === index);

  let lastError = "Unknown RSS error";
  let rawItems: RawItem[] = [];

  for (const candidate of candidates) {
    try {
      const xml = await downloadFeed(candidate);
      rawItems = await parseFeedItems(xml);
      if (rawItems.length > 0) break;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "Unknown RSS error";
    }
  }

  if (rawItems.length === 0) {
    throw new Error(`Unable to read a valid Wowhead news feed. ${lastError}`);
  }

  return rawItems.flatMap((item) => {
    const title = cleanText(asString(item.title));
    const link = normalizeArticleLink(item.link);

    if (!title || !link || isPromotionalItem(item, title)) return [];

    const guid = asString(item.guid) || asString(item.id) || link;
    const contentHtml =
      asString(item.contentEncoded) ||
      asString(item.content) ||
      asString(item.description) ||
      asString(item.summary) ||
      asString(item.contentSnippet);
    const excerpt = cleanText(contentHtml).slice(0, 2_500);

    const id = createHash("sha256").update(`wowhead:${guid}`).digest("hex").slice(0, 32);
    const publishedRaw = asString(item.isoDate) || asString(item.pubDate) || asString(item.published);
    const parsedDate = publishedRaw ? new Date(publishedRaw) : null;
    const publishedAt = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null;

    return [{
      id,
      guid,
      link,
      title,
      excerpt,
      imageUrl: getImage(item, contentHtml),
      publishedAt
    }];
  }).slice(0, 30);
}
