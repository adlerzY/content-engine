import { config } from "@/lib/config";
import { db } from "@/lib/db";
import {
  answerCallback,
  editArticleStatusMessage,
  editReviewMessage,
  escapeHtml,
  sendChannelPost,
  sendReviewMessage,
  telegramRequest
} from "@/lib/telegram";
import type { ArticleRow } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

type TelegramMessage = {
  message_id: number;
  text?: string;
  chat: { id: number };
  from?: { id: number };
  reply_to_message?: { message_id: number };
};

type TelegramUpdate = {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: {
    id: string;
    data?: string;
    from: { id: number };
    message?: TelegramMessage;
  };
};

function isAdmin(userId: number, chatId: number): boolean {
  return userId === config.telegramAdminId && String(chatId) === config.telegramAdminChatId;
}

async function getArticle(id: string): Promise<ArticleRow | null> {
  const rows = await db()`
    SELECT id, source_key, link, source_title, source_excerpt, image_url,
           draft_title, draft_body, ai_mode, status, review_chat_id, review_message_id
    FROM articles WHERE id = ${id} AND source_key = 'wowhead' LIMIT 1
  ` as ArticleRow[];
  return rows[0] || null;
}

async function handleReplyEdit(message: TelegramMessage) {
  if (!message.text || !message.reply_to_message) return false;
  const rows = await db()`
    SELECT id, source_key, link, source_title, source_excerpt, image_url,
           draft_title, draft_body, ai_mode, status, review_chat_id, review_message_id
    FROM articles
    WHERE review_chat_id = ${String(message.chat.id)}
      AND review_message_id = ${message.reply_to_message.message_id}
      AND status = 'pending_review'
    LIMIT 1
  ` as ArticleRow[];
  const article = rows[0];
  if (!article) return false;

  const replacement = message.text.trim();
  if (!replacement || replacement.length > 3_500) {
    await telegramRequest("sendMessage", {
      chat_id: message.chat.id,
      text: "متن ویرایش باید بین ۱ تا ۳۵۰۰ کاراکتر باشد.",
      reply_to_message_id: message.message_id
    });
    return true;
  }

  await db()`
    UPDATE articles SET draft_body = ${replacement}, updated_at = NOW()
    WHERE id = ${article.id} AND status = 'pending_review'
  `;

  await editReviewMessage(String(message.chat.id), Number(article.review_message_id), article.id, {
    title: article.draft_title || article.source_title,
    body: replacement,
    link: article.link,
    aiMode: article.ai_mode
  });
  await telegramRequest("sendMessage", {
    chat_id: message.chat.id,
    text: "✅ متن پیش‌نویس به‌روزرسانی شد. حالا از دکمه تأیید استفاده کن.",
    reply_to_message_id: message.message_id
  });
  return true;
}

async function handleMessage(message: TelegramMessage) {
  const userId = message.from?.id;
  if (!userId || !isAdmin(userId, message.chat.id)) return;

  if (await handleReplyEdit(message)) return;

  const text = message.text?.trim() || "";
  if (text === "/start" || text === "/help") {
    await telegramRequest("sendMessage", {
      chat_id: message.chat.id,
      text: "ربات مدیریت خبر آماده است. خبرهای جدید پس از پردازش برای تأیید ارسال می‌شوند. برای ویرایش، روی پیام پیش‌نمایش Reply کن و متن جایگزین را بفرست؛ سپس تأیید یا رد را بزن. خبرهای ردشده و منتشرشده نیز از طریق دکمهٔ بازگردانی قابل بررسی و انتشار مجدد هستند."
    });
  }
}

async function restoreArticle(
  updateId: string,
  message: TelegramMessage,
  article: ArticleRow
) {
  if (!['rejected', 'published'].includes(article.status)) {
    await answerCallback(updateId, "این خبر در وضعیت قابل بازگردانی نیست.");
    return;
  }

  if (
    (article.review_chat_id && article.review_chat_id !== String(message.chat.id)) ||
    (article.review_message_id && Number(article.review_message_id) !== message.message_id)
  ) {
    await answerCallback(updateId, "این دکمه قدیمی است؛ از آخرین پیام خبر استفاده کن.");
    return;
  }

  const claimed = await db()`
    UPDATE articles
    SET status = 'review_sending', error_message = NULL, updated_at = NOW()
    WHERE id = ${article.id}
      AND source_key = 'wowhead'
      AND status IN ('rejected', 'published')
    RETURNING id
  `;

  if (claimed.length === 0) {
    await answerCallback(updateId, "وضعیت خبر تغییر کرده است؛ فهرست را تازه‌سازی کن.");
    return;
  }

  let reviewChatId = String(message.chat.id);
  let reviewMessageId = message.message_id;

  try {
    try {
      await editReviewMessage(reviewChatId, reviewMessageId, article.id, {
        title: article.draft_title || article.source_title,
        body: article.draft_body || article.source_excerpt || "برای این خبر هنوز پیش‌نویس فارسی ثبت نشده است.",
        link: article.link,
        aiMode: article.ai_mode
      });
    } catch {
      // If the original review message was removed or cannot be edited, create
      // a fresh review message. A duplicate preview is safer than losing access.
      const preview = await sendReviewMessage(article.id, {
        title: article.draft_title || article.source_title,
        body: article.draft_body || article.source_excerpt || "برای این خبر هنوز پیش‌نویس فارسی ثبت نشده است.",
        link: article.link,
        aiMode: article.ai_mode
      });
      reviewChatId = String(preview.chat.id);
      reviewMessageId = preview.message_id;
    }

    await db()`
      UPDATE articles
      SET status = 'pending_review', review_chat_id = ${reviewChatId},
          review_message_id = ${reviewMessageId}, error_message = NULL,
          updated_at = NOW()
      WHERE id = ${article.id} AND status = 'review_sending'
    `;
    await answerCallback(updateId, "خبر دوباره به صف بررسی برگشت.");
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unable to restore the article";
    await db()`
      UPDATE articles
      SET status = ${article.status}, error_message = ${reason}, updated_at = NOW()
      WHERE id = ${article.id} AND status = 'review_sending'
    `;
    try {
      const statusMessage = await editArticleStatusMessage(
        reviewChatId,
        reviewMessageId,
        article.id,
        article.status as "rejected" | "published",
        article.draft_title || article.source_title
      );
      await db()`
        UPDATE articles
        SET review_chat_id = ${String(statusMessage.chat.id)},
            review_message_id = ${statusMessage.message_id}, updated_at = NOW()
        WHERE id = ${article.id} AND status = ${article.status}
      `;
    } catch (restoreMessageError) {
      console.error("Could not restore the Telegram recovery action:", restoreMessageError instanceof Error ? restoreMessageError.message : restoreMessageError);
    }
    await answerCallback(updateId, "بازگردانی ناموفق بود؛ خبر در بایگانی باقی ماند.");
  }
}

async function handleCallback(update: NonNullable<TelegramUpdate["callback_query"]>) {
  const message = update.message;
  if (!message || !isAdmin(update.from.id, message.chat.id)) return;

  const data = update.data || "";
  const [action, articleId] = data.split(":");
  if (!articleId || !/^[a-f0-9]{32}$/.test(articleId) || !["approve", "reject", "restore"].includes(action)) {
    await answerCallback(update.id, "درخواست نامعتبر است.");
    return;
  }

  const article = await getArticle(articleId);
  if (!article) {
    await answerCallback(update.id, "خبر پیدا نشد یا از آرشیو نگهداری خارج شده است.");
    return;
  }

  if (action === "restore") {
    await restoreArticle(update.id, message, article);
    return;
  }

  if (
    (article.review_chat_id && article.review_chat_id !== String(message.chat.id)) ||
    (article.review_message_id && Number(article.review_message_id) !== message.message_id)
  ) {
    await answerCallback(update.id, "این دکمه قدیمی است؛ از آخرین پیام خبر استفاده کن.");
    return;
  }

  if (article.status !== "pending_review") {
    await answerCallback(update.id, "این خبر قبلاً تعیین تکلیف شده است.");
    return;
  }

  if (action === "reject") {
    const result = await db()`
      UPDATE articles SET status = 'rejected', updated_at = NOW(), error_message = NULL
      WHERE id = ${articleId} AND status = 'pending_review'
      RETURNING id
    `;
    if (result.length === 0) {
      await answerCallback(update.id, "این خبر قبلاً تعیین تکلیف شده است.");
      return;
    }

    try {
      const statusMessage = await editArticleStatusMessage(
        String(message.chat.id), message.message_id, articleId, "rejected",
        article.draft_title || article.source_title
      );
      await db()`
        UPDATE articles
        SET review_chat_id = ${String(statusMessage.chat.id)},
            review_message_id = ${statusMessage.message_id}, updated_at = NOW()
        WHERE id = ${articleId} AND status = 'rejected'
      `;
    } catch (error) {
      console.error("Could not attach the restore action to a rejected article:", error instanceof Error ? error.message : error);
    }
    await answerCallback(update.id, "خبر رد شد و در بایگانی باقی ماند.");
    return;
  }

  await answerCallback(update.id, "در حال انتشار در کانال...");
  const claimed = await db()`
    UPDATE articles SET status = 'publishing', updated_at = NOW()
    WHERE id = ${articleId} AND status = 'pending_review'
    RETURNING id
  `;
  if (claimed.length === 0) {
    await telegramRequest("sendMessage", {
      chat_id: message.chat.id,
      text: "این خبر قبلاً تعیین تکلیف شده است."
    });
    return;
  }

  let published: { message_id: number; chat: { id: number } };
  try {
    published = await sendChannelPost({
      title: article.draft_title || article.source_title,
      body: article.draft_body || article.source_excerpt || "",
      link: article.link
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown Telegram publishing error";
    await db()`
      UPDATE articles SET status = 'pending_review', error_message = ${reason}, updated_at = NOW()
      WHERE id = ${articleId} AND status = 'publishing'
    `;
    await telegramRequest("sendMessage", {
      chat_id: message.chat.id,
      text: `⚠️ ارسال به کانال ناموفق بود: ${reason}\nخبر در صف تأیید باقی ماند.`
    });
    return;
  }

  // Keep the row in "publishing" if the database update fails after Telegram
  // accepted the post. This prevents a webhook retry from publishing twice.
  const updated = await db()`
    UPDATE articles
    SET status = 'published', published_chat_id = ${String(published.chat.id)},
        published_message_id = ${published.message_id}, published_at_actual = NOW(),
        error_message = NULL, updated_at = NOW()
    WHERE id = ${articleId} AND status = 'publishing'
    RETURNING id
  `;

  if (updated.length > 0) {
    try {
      const statusMessage = await editArticleStatusMessage(
        String(message.chat.id), message.message_id, articleId, "published",
        article.draft_title || article.source_title
      );
      await db()`
        UPDATE articles
        SET review_chat_id = ${String(statusMessage.chat.id)},
            review_message_id = ${statusMessage.message_id}, updated_at = NOW()
        WHERE id = ${articleId} AND status = 'published'
      `;
    } catch (error) {
      console.error("Could not attach the republish action to a published article:", error instanceof Error ? error.message : error);
    }
  } else {
    await telegramRequest("sendMessage", {
      chat_id: message.chat.id,
      text: `پست ارسال شد، اما ثبت نتیجه در دیتابیس کامل نشد. برای جلوگیری از انتشار تکراری، دوباره روی دکمه انتشار نزن.\n\n${escapeHtml(article.draft_title || article.source_title)}`
    });
  }
}

export async function POST(request: Request) {
  const expected = config.telegramWebhookSecret;
  const supplied = request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (supplied !== expected) return Response.json({ ok: false }, { status: 401 });

  let update: TelegramUpdate;
  try {
    update = await request.json() as TelegramUpdate;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  try {
    if (update.callback_query) await handleCallback(update.callback_query);
    else if (update.message) await handleMessage(update.message);
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown webhook error";
    console.error("Telegram webhook error:", message);
    return Response.json({ ok: false }, { status: 500 });
  }
}
