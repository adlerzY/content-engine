import { config } from "@/lib/config";
import { db } from "@/lib/db";
import {
  ROLES,
  deleteAdmin,
  getAdmin,
  hasPermission,
  isRole,
  listAdmins,
  logActivity,
  upsertAdmin,
  type Admin
} from "@/lib/access";
import { dispatchDeliveries, enqueueArticle } from "@/lib/publisher";
import {
  answerCallback,
  editArticleStatusMessage,
  editReviewMessage,
  escapeHtml,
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

const ARTICLE_FIELDS = `id, source_key, link, source_title, source_excerpt, image_url,
           draft_title, draft_body, ai_mode, status, review_chat_id, review_message_id`;

function isReviewChat(chatId: number): boolean {
  return String(chatId) === config.telegramAdminChatId;
}

async function sendText(chatId: number, text: string, replyTo?: number) {
  await telegramRequest("sendMessage", {
    chat_id: chatId,
    text,
    ...(replyTo ? { reply_to_message_id: replyTo } : {})
  });
}

async function getArticle(id: string): Promise<ArticleRow | null> {
  const rows = await db()`
    SELECT id, source_key, link, source_title, source_excerpt, image_url,
           draft_title, draft_body, ai_mode, status, review_chat_id, review_message_id
    FROM articles WHERE id = ${id} AND source_key = 'wowhead' LIMIT 1
  ` as unknown as ArticleRow[];
  return rows[0] || null;
}

async function handleReplyEdit(message: TelegramMessage, admin: Admin): Promise<boolean> {
  if (!message.text || !message.reply_to_message || !isReviewChat(message.chat.id)) return false;
  const rows = await db()`
    SELECT id, source_key, link, source_title, source_excerpt, image_url,
           draft_title, draft_body, ai_mode, status, review_chat_id, review_message_id
    FROM articles
    WHERE review_chat_id = ${String(message.chat.id)}
      AND review_message_id = ${message.reply_to_message.message_id}
      AND status = 'pending_review'
    LIMIT 1
  ` as unknown as ArticleRow[];
  const article = rows[0];
  if (!article) return false;

  if (!hasPermission(admin.role, "queue.edit")) {
    await sendText(message.chat.id, "دسترسی ویرایش متن را نداری.", message.message_id);
    return true;
  }

  const replacement = message.text.trim();
  if (!replacement || replacement.length > 3_500) {
    await sendText(message.chat.id, "متن ویرایش باید بین ۱ تا ۳۵۰۰ کاراکتر باشد.", message.message_id);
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
  await logActivity(admin.id, "article.edit", article.id);
  await sendText(message.chat.id, "✅ متن پیش‌نویس به‌روزرسانی شد. حالا از دکمه تأیید استفاده کن.", message.message_id);
  return true;
}

async function handleCommand(message: TelegramMessage, admin: Admin, text: string) {
  const [rawCommand, ...args] = text.split(/\s+/);
  const command = rawCommand.toLowerCase().replace(/@\w+$/, "");

  if (command === "/start" || command === "/help") {
    await sendText(message.chat.id, [
      "ربات مدیریت خبر آماده است.",
      "خبرهای جدید پس از پردازش برای تأیید ارسال می‌شوند. برای ویرایش، روی پیام پیش‌نمایش Reply کن و متن جایگزین را بفرست؛ سپس تأیید یا رد را بزن.",
      "/myid  نمایش شناسه عددی تلگرام",
      "/admins  فهرست مدیران",
      "/addadmin ID ROLE  افزودن یا تغییر مدیر",
      "/removeadmin ID  حذف مدیر",
      `نقش‌ها: ${ROLES.join(", ")}`
    ].join("\n"));
    return;
  }

  if (command === "/admins") {
    if (!hasPermission(admin.role, "admins.manage")) {
      await sendText(message.chat.id, "دسترسی مدیریت مدیران را نداری.");
      return;
    }
    const admins = await listAdmins();
    const lines = [`${config.telegramAdminId} · owner · اصلی`, ...admins.map((item) =>
      `${item.telegram_user_id} · ${item.role} · ${item.enabled ? "فعال" : "غیرفعال"}${item.display_name ? ` · ${item.display_name}` : ""}`
    )];
    await sendText(message.chat.id, lines.join("\n"));
    return;
  }

  if (command === "/addadmin") {
    const userId = Number(args[0]);
    const role = (args[1] || "").toLowerCase();
    if (!Number.isSafeInteger(userId) || !isRole(role)) {
      await sendText(message.chat.id, `قالب درست: /addadmin 123456789 approver\nنقش‌ها: ${ROLES.join(", ")}`);
      return;
    }
    const error = await upsertAdmin(admin, { userId, displayName: args.slice(2).join(" "), role, enabled: true });
    await sendText(message.chat.id, error ? `⚠️ ${error}` : `✅ مدیر ${userId} با نقش ${role} ثبت شد. او باید یک‌بار /start را برای ربات بفرستد.`);
    return;
  }

  if (command === "/removeadmin") {
    const error = await deleteAdmin(admin, Number(args[0]));
    await sendText(message.chat.id, error ? `⚠️ ${error}` : "✅ مدیر حذف شد.");
  }
}

async function handleMessage(message: TelegramMessage) {
  const userId = message.from?.id;
  if (!userId) return;
  const text = message.text?.trim() || "";

  if (/^\/myid(@\w+)?$/i.test(text) && message.chat.id === userId) {
    await sendText(message.chat.id, `شناسه عددی تلگرام شما: ${userId}`);
    return;
  }

  const admin = await getAdmin(userId);
  if (!admin) return;
  if (message.chat.id !== userId && !isReviewChat(message.chat.id)) return;

  if (await handleReplyEdit(message, admin)) return;
  if (text.startsWith("/")) await handleCommand(message, admin, text);
}

async function restoreArticle(updateId: string, message: TelegramMessage, article: ArticleRow, admin: Admin) {
  if (!["rejected", "published"].includes(article.status)) {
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
    WHERE id = ${article.id} AND source_key = 'wowhead' AND status IN ('rejected', 'published')
    RETURNING id
  `;
  if (claimed.length === 0) {
    await answerCallback(updateId, "وضعیت خبر تغییر کرده است؛ فهرست را تازه‌سازی کن.");
    return;
  }

  const input = {
    title: article.draft_title || article.source_title,
    body: article.draft_body || article.source_excerpt || "برای این خبر هنوز پیش‌نویس فارسی ثبت نشده است.",
    link: article.link,
    aiMode: article.ai_mode
  };
  let reviewChatId = String(message.chat.id);
  let reviewMessageId = message.message_id;

  try {
    try {
      await editReviewMessage(reviewChatId, reviewMessageId, article.id, input);
    } catch {
      const preview = await sendReviewMessage(article.id, input);
      reviewChatId = String(preview.chat.id);
      reviewMessageId = preview.message_id;
    }

    await db()`
      UPDATE articles
      SET status = 'pending_review', review_chat_id = ${reviewChatId},
          review_message_id = ${reviewMessageId}, error_message = NULL, updated_at = NOW()
      WHERE id = ${article.id} AND status = 'review_sending'
    `;
    await logActivity(admin.id, "article.restore", article.id);
    await answerCallback(updateId, "خبر دوباره به صف بررسی برگشت.");
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unable to restore the article";
    await db()`
      UPDATE articles SET status = ${article.status}, error_message = ${reason}, updated_at = NOW()
      WHERE id = ${article.id} AND status = 'review_sending'
    `;
    try {
      const statusMessage = await editArticleStatusMessage(
        reviewChatId, reviewMessageId, article.id,
        article.status as "rejected" | "published",
        article.draft_title || article.source_title
      );
      await db()`
        UPDATE articles
        SET review_chat_id = ${String(statusMessage.chat.id)},
            review_message_id = ${statusMessage.message_id}, updated_at = NOW()
        WHERE id = ${article.id} AND status = ${article.status}
      `;
    } catch (restoreError) {
      console.error("Could not restore the Telegram recovery action:", restoreError instanceof Error ? restoreError.message : restoreError);
    }
    await answerCallback(updateId, "بازگردانی ناموفق بود؛ خبر در بایگانی باقی ماند.");
  }
}

async function handleCallback(update: NonNullable<TelegramUpdate["callback_query"]>) {
  const message = update.message;
  if (!message) return;

  const admin = await getAdmin(update.from.id);
  if (!admin || !isReviewChat(message.chat.id)) {
    await answerCallback(update.id, "دسترسی ندارید.");
    return;
  }
  if (!hasPermission(admin.role, "queue.publish")) {
    await answerCallback(update.id, "دسترسی تأیید یا رد خبر را نداری.");
    return;
  }

  const [action, articleId] = (update.data || "").split(":");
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
    await restoreArticle(update.id, message, article, admin);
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

  const title = article.draft_title || article.source_title;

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
    await logActivity(admin.id, "article.reject", articleId);
    try {
      const statusMessage = await editArticleStatusMessage(String(message.chat.id), message.message_id, articleId, "rejected", title);
      await db()`
        UPDATE articles
        SET review_chat_id = ${String(statusMessage.chat.id)},
            review_message_id = ${statusMessage.message_id}, updated_at = NOW()
        WHERE id = ${articleId} AND status = 'rejected'
      `;
    } catch (error) {
      console.error("Could not attach the restore action:", error instanceof Error ? error.message : error);
    }
    await answerCallback(update.id, "خبر رد شد و در بایگانی باقی ماند.");
    return;
  }

  await answerCallback(update.id, "در حال ثبت در صف انتشار...");
  const claimed = await db()`
    UPDATE articles SET status = 'publishing', updated_at = NOW()
    WHERE id = ${articleId} AND status = 'pending_review'
    RETURNING id
  `;
  if (claimed.length === 0) {
    await sendText(message.chat.id, "این خبر قبلاً تعیین تکلیف شده است.");
    return;
  }

  try {
    await enqueueArticle(articleId, "manual", ["publishing"]);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown queue error";
    await db()`
      UPDATE articles SET status = 'pending_review', error_message = ${reason}, updated_at = NOW()
      WHERE id = ${articleId} AND status = 'publishing'
    `;
    await sendText(message.chat.id, `⚠️ ثبت در صف انتشار ناموفق بود: ${reason}\nخبر در صف تأیید باقی ماند.`);
    return;
  }

  await logActivity(admin.id, "article.approve", articleId, title);
  try {
    await dispatchDeliveries({ articleId, max: 5 });
  } catch (error) {
    console.error("Immediate dispatch failed:", error instanceof Error ? error.message : error);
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