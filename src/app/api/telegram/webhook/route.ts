import { receiveChannelPost, type ChannelPost } from "@/lib/telegram-source";
import { timingSafeEqual } from "node:crypto";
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
  telegramRequest
} from "@/lib/telegram";
import { resolveProjectAccess } from "@/lib/workspaces";
import { closeReviewMirrors, findMirrorArticleId, refreshReviewMessages } from "@/lib/review-mirrors";
import type { ArticleRow } from "@/lib/types";

import { executeSpecificRun } from "@/lib/workflow/executor";
import { handleReply } from "@/lib/tg-downloader";

export const runtime = "nodejs";
export const maxDuration = 60;

type TelegramMessage = {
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

type TelegramUpdate = {
  update_id: number;
  channel_post?: ChannelPost;
  edited_channel_post?: ChannelPost;
  message?: TelegramMessage;
  callback_query?: {
    id: string;
    data?: string;
    from: { id: number };
    message?: TelegramMessage;
  };
};

type ProjectArticle = ArticleRow & { project_id: string };

async function sendText(chatId: number, text: string, replyTo?: number) {
  await telegramRequest("sendMessage", {
    chat_id: chatId,
    text,
    ...(replyTo ? { reply_to_message_id: replyTo } : {})
  });
}

async function getArticle(id: string): Promise<ProjectArticle | null> {
  const rows = await db()`
    SELECT id, project_id, source_key, link, source_title, source_excerpt, image_url,
           draft_title, draft_body, ai_mode, status, review_chat_id, review_message_id
    FROM articles WHERE id = ${id} LIMIT 1
  ` as unknown as ProjectArticle[];
  return rows[0] || null;
}

async function handleReplyEdit(message: TelegramMessage): Promise<boolean> {
  if (!message.text || !message.reply_to_message) return false;
  const chatId = String(message.chat.id);
  const repliedId = message.reply_to_message.message_id;
  const mirrorArticleId = await findMirrorArticleId(chatId, repliedId);
  const rows = await db()`
    SELECT id, project_id, source_key, link, source_title, source_excerpt, image_url,
           draft_title, draft_body, ai_mode, status, review_chat_id, review_message_id
    FROM articles
    WHERE status = 'pending_review'
      AND (
        (review_chat_id = ${chatId} AND review_message_id = ${repliedId})
        OR id = ${mirrorArticleId ?? ""}
      )
    LIMIT 1
  ` as unknown as ProjectArticle[];
  const article = rows[0];
  if (!article) return false;

  const access = message.from?.id
    ? await resolveProjectAccess(message.from.id, article.project_id)
    : null;
  if (!access || !hasPermission(access.role, "queue.edit")) {
    await sendText(message.chat.id, "دسترسی ویرایش متن را در این پروژه نداری.", message.message_id);
    return true;
  }

  const replacement = message.text.trim();
  if (!replacement || replacement.length > 3_500) {
    await sendText(message.chat.id, "متن ویرایش باید بین ۱ تا ۳۵۰۰ کاراکتر باشد.", message.message_id);
    return true;
  }

  const updated = await db()`
    UPDATE articles SET draft_body = ${replacement}, updated_at = NOW()
    WHERE id = ${article.id} AND project_id = ${article.project_id} AND status = 'pending_review'
    RETURNING id
  `;
  if (!updated.length) {
    await sendText(message.chat.id, "وضعیت خبر تغییر کرده است؛ پیام جدید را بررسی کن.", message.message_id);
    return true;
  }
  const input = {
    title: article.draft_title || article.source_title,
    body: replacement,
    link: article.link,
    aiMode: article.ai_mode
  };
  await editReviewMessage(chatId, repliedId, article.id, input);
  await refreshReviewMessages(article.id, input, chatId);
  await logActivity(access.id, "article.edit", article.id, "Telegram reply edit", article.project_id);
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
  if (message.from?.is_bot) {
    const reply = await handleReply(message);
    if (reply.handled && reply.wake) {
      try {
        await executeSpecificRun(reply.wake.projectId, reply.wake.runId, 25_000);
      } catch (error) {
        console.error("Resume after downloader reply failed:", error instanceof Error ? error.message : error);
      }
    }
    return;
  }
  const text = message.text?.trim() || "";

  if (/^\/myid(@\w+)?$/i.test(text) && message.chat.id === userId) {
    await sendText(message.chat.id, `شناسه عددی تلگرام شما: ${userId}`);
    return;
  }

  // Project review chats are resolved through the replied-to article, not a
  // single global TELEGRAM_ADMIN_CHAT_ID.
  if (message.reply_to_message && await handleReplyEdit(message)) return;

  const admin = await getAdmin(userId);
  if (!admin) return;
  if (message.chat.id !== userId && String(message.chat.id) !== config.telegramAdminChatId) return;
  if (text.startsWith("/")) await handleCommand(message, admin, text);
}

async function restoreArticle(updateId: string, message: TelegramMessage, article: ProjectArticle, admin: { id: number }) {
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
    WHERE id = ${article.id} AND project_id = ${article.project_id}
      AND status IN ('rejected', 'published')
    RETURNING id
  `;
  if (!claimed.length) {
    await answerCallback(updateId, "وضعیت خبر تغییر کرده است؛ فهرست را تازه‌سازی کن.");
    return;
  }

  const input = {
    title: article.draft_title || article.source_title,
    body: article.draft_body || article.source_excerpt || "برای این خبر هنوز پیش‌نویس فارسی ثبت نشده است.",
    link: article.link,
    aiMode: article.ai_mode
  };
  try {
    await editReviewMessage(String(message.chat.id), message.message_id, article.id, input);
    await db()`
      UPDATE articles
      SET status = 'pending_review', review_chat_id = ${String(message.chat.id)},
          review_message_id = ${message.message_id}, error_message = NULL, updated_at = NOW()
      WHERE id = ${article.id} AND project_id = ${article.project_id} AND status = 'review_sending'
    `;
    await logActivity(admin.id, "article.restore", article.id, "Restored from Telegram", article.project_id);
    await answerCallback(updateId, "خبر دوباره به صف بررسی برگشت.");
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unable to restore the article";
    await db()`
      UPDATE articles SET status = ${article.status}, error_message = ${reason}, updated_at = NOW()
      WHERE id = ${article.id} AND project_id = ${article.project_id} AND status = 'review_sending'
    `;
    try {
      await editArticleStatusMessage(
        String(message.chat.id), message.message_id, article.id,
        article.status as "rejected" | "published",
        article.draft_title || article.source_title
      );
    } catch (restoreError) {
      console.error("Could not restore the Telegram recovery action:", restoreError instanceof Error ? restoreError.message : restoreError);
    }
    await answerCallback(updateId, "بازگردانی ناموفق بود؛ خبر در آرشیو باقی ماند.");
  }
}

async function handleCallback(update: NonNullable<TelegramUpdate["callback_query"]>) {
  const message = update.message;
  if (!message) return;
  const [action, articleId] = (update.data || "").split(":");
  if (!articleId || !/^[a-f0-9]{32}$/i.test(articleId) || !["approve", "reject", "restore"].includes(action)) {
    await answerCallback(update.id, "درخواست نامعتبر است.");
    return;
  }

  const article = await getArticle(articleId);
  if (!article) {
    await answerCallback(update.id, "خبر پیدا نشد یا از آرشیو نگهداری خارج شده است.");
    return;
  }
  const access = await resolveProjectAccess(update.from.id, article.project_id);
  if (!access || !hasPermission(access.role, "queue.publish")) {
    await answerCallback(update.id, "برای تأیید یا رد خبر در این پروژه دسترسی نداری.");
    return;
  }

  const chatKey = String(message.chat.id);
  const onPrimary =
    (!article.review_chat_id || article.review_chat_id === chatKey) &&
    (!article.review_message_id || Number(article.review_message_id) === message.message_id);
  const fromMirror = !onPrimary && (await findMirrorArticleId(chatKey, message.message_id)) === article.id;
  if (!onPrimary && !fromMirror) {
    await answerCallback(update.id, "این دکمه قدیمی است؛ از آخرین پیام خبر استفاده کن.");
    return;
  }

  if (action === "restore") {
    await restoreArticle(update.id, message, article, access);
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
      WHERE id = ${articleId} AND project_id = ${article.project_id} AND status = 'pending_review'
      RETURNING id
    `;
    if (!result.length) {
      await answerCallback(update.id, "این خبر قبلاً تعیین تکلیف شده است.");
      return;
    }
    await logActivity(access.id, "article.reject", articleId, title, article.project_id);
    const targetChat = fromMirror && article.review_chat_id ? article.review_chat_id : chatKey;
    const targetMessage = fromMirror && article.review_message_id ? Number(article.review_message_id) : message.message_id;
    try {
      const statusMessage = await editArticleStatusMessage(targetChat, targetMessage, articleId, "rejected", title);
      await db()`
        UPDATE articles
        SET review_chat_id = ${String(statusMessage.chat.id)},
            review_message_id = ${statusMessage.message_id}, updated_at = NOW()
        WHERE id = ${articleId} AND project_id = ${article.project_id} AND status = 'rejected'
      `;
    } catch (error) {
      console.error("Could not attach the restore action:", error instanceof Error ? error.message : error);
    }
    await closeReviewMirrors(articleId, `🗑 <b>خبر رد شد</b>\n\n${escapeHtml(title)}`).catch(() => undefined);
    await answerCallback(update.id, "خبر رد شد و در بایگانی باقی ماند.");
    return;
  }

  await answerCallback(update.id, "در حال ثبت در صف انتشار...");
  const claimed = await db()`
    UPDATE articles SET status = 'publishing', updated_at = NOW()
    WHERE id = ${articleId} AND project_id = ${article.project_id} AND status = 'pending_review'
    RETURNING id
  `;
  if (!claimed.length) {
    await sendText(message.chat.id, "این خبر قبلاً تعیین تکلیف شده است.");
    return;
  }
  try {
    await enqueueArticle(articleId, "manual", ["publishing"], article.project_id);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown queue error";
    await db()`
      UPDATE articles SET status = 'pending_review', error_message = ${reason}, updated_at = NOW()
      WHERE id = ${articleId} AND project_id = ${article.project_id} AND status = 'publishing'
    `;
    await sendText(message.chat.id, `⚠️ ثبت در صف انتشار ناموفق بود: ${reason}\nخبر در صف تأیید باقی ماند.`);
    return;
  }
  await logActivity(access.id, "article.approve", articleId, title, article.project_id);
  try {
    await dispatchDeliveries({ articleId, projectId: article.project_id, max: 5 });
  } catch (error) {
    console.error("Immediate dispatch failed:", error instanceof Error ? error.message : error);
  }
}

export async function POST(request: Request) {
  const expected = config.telegramWebhookSecret;
  const supplied = request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return Response.json({ ok: false }, { status: 401 });

  let update: TelegramUpdate;
  try {
    update = await request.json() as TelegramUpdate;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  try {
    const post = update.channel_post ?? update.edited_channel_post;
    if (post) await receiveChannelPost(update.update_id, post);
    else if (update.callback_query) await handleCallback(update.callback_query);
    else if (update.message) await handleMessage(update.message);
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown webhook error";
    console.error("Telegram webhook error:", message);
    return Response.json({ ok: false }, { status: 500 });
  }
}
