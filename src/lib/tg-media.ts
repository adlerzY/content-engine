import { telegramCall } from "@/lib/bots";

export type PostMedia = {
  kind: "image" | "video";
  ref: string;
  fileKind: "photo" | "video" | "animation" | "document";
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function parsePostMedia(value: unknown, botId: string | null): PostMedia[] {
  let list = value;
  if (typeof list === "string") {
    try { list = JSON.parse(list) as unknown; } catch { return []; }
  }
  if (!Array.isArray(list)) return [];
  const botKey = botId && botId !== "" ? botId : "system";
  const result: PostMedia[] = [];

  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const kind = record.kind === "video" ? "video" : record.kind === "image" ? "image" : null;
    if (!kind) continue;
    const fileId = str(record.fileId);
    const url = str(record.url);

    if (fileId) {
      if ((str(record.botId) || "system") !== botKey) continue;
      const raw = str(record.fileKind);
      const fileKind = raw === "photo" || raw === "video" || raw === "animation" || raw === "document"
        ? raw
        : kind === "image" ? "photo" : "video";
      result.push({ kind, ref: fileId, fileKind });
    } else if (url && str(record.method) !== "downloader") {
      result.push({ kind, ref: url, fileKind: kind === "image" ? "photo" : "video" });
    }
  }
  return result.slice(0, 10);
}

const SINGLE: Record<PostMedia["fileKind"], { method: string; field: string }> = {
  photo: { method: "sendPhoto", field: "photo" },
  video: { method: "sendVideo", field: "video" },
  animation: { method: "sendAnimation", field: "animation" },
  document: { method: "sendDocument", field: "document" }
};

async function sendSingle(token: string, chatId: string, item: PostMedia, caption: string | null): Promise<number> {
  const spec = SINGLE[item.fileKind];
  const result = await telegramCall<{ message_id: number }>(token, spec.method, {
    chat_id: chatId,
    [spec.field]: item.ref,
    ...(item.fileKind === "video" ? { supports_streaming: true } : {}),
    ...(caption ? { caption, parse_mode: "HTML" } : {})
  }, 40_000);
  return result.message_id;
}

export async function deliverPost(input: {
  token: string;
  chatId: string;
  html: string;
  media: PostMedia[];
}): Promise<{ messageId: number }> {
  const captionFits = input.html.length <= 1000;
  const albumable = input.media.filter((item) => item.fileKind === "photo" || item.fileKind === "video");
  let firstId: number | null = null;
  let captionUsed = false;
  let remaining: PostMedia[] = input.media;

  if (albumable.length >= 2) {
    const rest = input.media.filter((item) => !albumable.includes(item));
    try {
      const sent = await telegramCall<Array<{ message_id: number }>>(input.token, "sendMediaGroup", {
        chat_id: input.chatId,
        media: albumable.map((item, index) => ({
          type: item.fileKind === "photo" ? "photo" : "video",
          media: item.ref,
          ...(item.fileKind === "video" ? { supports_streaming: true } : {}),
          ...(index === 0 && captionFits ? { caption: input.html, parse_mode: "HTML" } : {})
        }))
      }, 60_000);
      firstId = sent[0]?.message_id ?? null;
      captionUsed = captionFits;
      remaining = rest;
    } catch {
      remaining = input.media;
    }
  }

  for (const item of remaining) {
    try {
      const id = await sendSingle(input.token, input.chatId, item, captionFits && !captionUsed ? input.html : null);
      if (firstId === null) firstId = id;
      captionUsed = captionUsed || captionFits;
    } catch {
      continue;
    }
  }

  if (!captionUsed) {
    const text = await telegramCall<{ message_id: number }>(input.token, "sendMessage", {
      chat_id: input.chatId,
      text: input.html,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: firstId !== null }
    }, 15_000);
    return { messageId: firstId ?? text.message_id };
  }
  return { messageId: firstId as number };
}
