import { config } from "@/lib/config";

type TelegramResult<T> = { ok: true; result: T } | { ok: false; description?: string; error_code?: number };

export async function telegramRequest<T>(method: string, payload: Record<string, unknown>, timeoutMs = 20_000): Promise<T> {
  const token = config.telegramBotToken;
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs)
  });

  const result = await response.json().catch(() => null) as TelegramResult<T> | null;
  if (!response.ok || !result?.ok) {
    const message = result && "description" in result ? result.description : undefined;
    throw new Error(message || `Telegram ${method} failed with HTTP ${response.status}`);
  }
  return result.result;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function renderReviewText(input: {
  title: string;
  body: string;
  link: string;
  aiMode: string;
}): string {
  const modeNotice = input.aiMode === "gemini"
    ? ""
    : "\n\n<i>AI فعال نیست؛ متن فعلی از فید منبع آمده. برای ویرایش، روی همین پیام Reply کن و متن جایگزین را بفرست.</i>";

  return [
    "<b>پیش‌نویس خبر جدید</b>",
    `<b>${escapeHtml(input.title)}</b>`,
    escapeHtml(input.body),
    `<a href="${escapeHtml(input.link)}">مشاهده منبع اصلی</a>`,
    modeNotice
  ].filter(Boolean).join("\n\n");
}

export async function sendReviewMessage(articleId: string, input: {
  title: string;
  body: string;
  link: string;
  aiMode: string;
}) {
  return telegramRequest<{ message_id: number; chat: { id: number } }>("sendMessage", {
    chat_id: config.telegramAdminChatId,
    text: renderReviewText(input),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: false },
    reply_markup: {
      inline_keyboard: [[
        { text: "✅ تأیید و انتشار", callback_data: `approve:${articleId}` },
        { text: "🗑 رد خبر", callback_data: `reject:${articleId}` }
      ]]
    }
  });
}

export async function editReviewMessage(chatId: string, messageId: number, articleId: string, input: {
  title: string;
  body: string;
  link: string;
  aiMode: string;
}) {
  return telegramRequest<boolean | { message_id: number }>("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text: renderReviewText(input),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: false },
    reply_markup: {
      inline_keyboard: [[
        { text: "✅ تأیید و انتشار", callback_data: `approve:${articleId}` },
        { text: "🗑 رد خبر", callback_data: `reject:${articleId}` }
      ]]
    }
  });
}

/**
 * Keep a recovery action on reviewed Telegram messages. Rejected stories remain
 * recoverable, and previously published stories can be queued for a deliberate
 * second review/publication instead of being silently discarded.
 */
export async function editArticleStatusMessage(
  chatId: string,
  messageId: number,
  articleId: string,
  status: "rejected" | "published",
  title: string
) {
  const rejected = status === "rejected";
  const heading = rejected ? "🗑 <b>خبر رد شد و در بایگانی باقی ماند</b>" : "✅ <b>خبر منتشر شد</b>";
  const actionLabel = rejected ? "↩️ بازگردانی به صف بررسی" : "🔁 بررسی و انتشار مجدد";

  const payload = {
    chat_id: chatId,
    text: `${heading}\n\n${escapeHtml(title)}`,
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [[
        { text: actionLabel, callback_data: `restore:${articleId}` }
      ]]
    }
  };

  try {
    await telegramRequest<boolean | { message_id: number }>("editMessageText", {
      ...payload,
      message_id: messageId
    });
    return { chat: { id: Number(chatId) }, message_id: messageId };
  } catch {
    // If the original review message was deleted or cannot be edited, keep a
    // usable restore control in a new private message instead of losing access.
    return telegramRequest<{ message_id: number; chat: { id: number } }>("sendMessage", payload);
  }
}

export async function sendChannelPost(input: { title: string; body: string; link: string }) {
  const title = input.title.slice(0, 180);
  const body = input.body.slice(0, 3_000);
  const text = `<b>${escapeHtml(title)}</b>\n\n${escapeHtml(body)}\n\n<a href="${escapeHtml(input.link)}">منبع اصلی: Wowhead</a>`;
  return telegramRequest<{ message_id: number; chat: { id: number } }>("sendMessage", {
    chat_id: config.telegramChannelId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: false }
  });
}

export async function answerCallback(callbackQueryId: string, text: string) {
  return telegramRequest<boolean>("answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    text,
    show_alert: false
  });
}
