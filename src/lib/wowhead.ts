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

function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  const $ = load(value);
  $("script, style, noscript").remove();
  return $.text().replace(/\s+/g, " ").trim();
}

function getImage(item: RawItem, html: string): string | null {
  const enclosure = item.enclosure as { url?: string } | undefined;
  if (enclosure?.url && /^https:\/\//i.test(enclosure.url)) return enclosure.url;

  const media = item.mediaContent as { $?: { url?: string }; url?: string } | undefined;
  const mediaUrl = media?.$?.url || media?.url;
  if (mediaUrl && /^https:\/\//i.test(mediaUrl)) return mediaUrl;

  const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return match?.[1] && /^https:\/\//i.test(match[1]) ? match[1] : null;
}

export async function fetchWowheadArticles(feedUrl: string): Promise<FeedArticle[]> {
  const response = await fetch(feedUrl, {
    headers: {
      "user-agent": "PersonalContentEngine/0.1 (+personal RSS reader)",
      accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8"
    },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000)
  });

  if (!response.ok) throw new Error(`Wowhead RSS returned HTTP ${response.status}`);
  const xml = await response.text();
  const feed = await parser.parseString(xml);

  return (feed.items || []).slice(0, 30).flatMap((raw) => {
    const item = raw as unknown as RawItem;
    const title = cleanText(item.title);
    const link = typeof item.link === "string" ? item.link.trim() : "";
    const guid = String(item.guid || item.id || link || title).trim();
    const html = String(item.contentEncoded || item.content || item.description || item.summary || "");
    const excerpt = cleanText(item.contentSnippet || html).slice(0, 2_500);

    if (!title || !link || !/^https:\/\/www\.wowhead\.com\//i.test(link)) return [];

    const id = createHash("sha256").update(`wowhead:${guid}`).digest("hex").slice(0, 32);
    const publishedRaw = item.isoDate || item.pubDate;
    const parsedDate = publishedRaw ? new Date(String(publishedRaw)) : null;
    const publishedAt = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null;

    return [{
      id,
      guid,
      link,
      title,
      excerpt,
      imageUrl: getImage(item, html),
      publishedAt
    }];
  });
}
