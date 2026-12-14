import { tagsOf } from "./workflow/tags";

// A complete message or album, in message_id order. Pure so the offline demo
// and the scheduled receiver use the same conversion without importing the bot.
export type InboxPart = { message_id: string; media: Record<string, unknown> | null; link: string; content: string; published_at: string };

export function normalizeChannelGroup(group: string, parts: InboxPart[]) {
  const content = parts.map((part) => part.content).filter(Boolean).join("\n").trim().slice(0, 6000);
  const media = parts.flatMap((part) => part.media ? [part.media] : []).slice(0, 8);
  const tags = tagsOf("source.telegram", media.map((entry) => entry.kind === "video" ? "media.video" : "media.image"));
  const title = content.split("\n")[0]?.trim().slice(0, 180) || (tags.includes("media.video") ? "ویدیوی کانال" : "تصویر کانال");
  const excerpt = content.length > title.length ? content.slice(title.length).trim() : content;
  return { guid: "telegram:" + group, link: parts[0].link, title, excerpt: excerpt || title,
    imageUrl: null, publishedAt: new Date(parts[0].published_at), media, tags };
}
