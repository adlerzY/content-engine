import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { createPersianDraft, isAiConfigured } from "@/lib/ai";
import {
  editArticleStatusMessage,
  editReviewMessage,
  sendChannelPost,
  sendReviewMessage
} from "@/lib/telegram";
import { isAuthorizedTelegramAdmin } from "@/lib/telegram-webapp-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type DeskArticle = {
  id: string;
  link: string;
  source_name?: string | null;
  source_title: string;
  source_excerpt: string | null;
  published_at: string | null;
  status: string;
  draft_title: string | null;
  draft_body: string | null;
  ai_mode: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  published_at_actual: string | null;
  review_chat_id: string | null;
  review_message_id: number | string | null;
};

type DeskAction = "save" | "regenerate" | "publish" | "reject" | "restore";

function unauthorized() {
  return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
}

function getInitData(request: Request): string {
  return request.headers.get("x-telegram-init-data") || "";
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value == null ? fallback : value as T;
}

function validateArticleId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{32}$/i.test(value);
}

function validateDraft(title: unknown, body: unknown): { title: string; body: string } | null {
  if (typeof title !== "string" || typeof body !== "string") return null;
  const cleanTitle = title.trim();
  const cleanBody = body.trim();
  if (!cleanTitle || cleanTitle.length > 180 || !cleanBody || cleanBody.length > 2_800) return null;
  return { title: cleanTitle, body: cleanBody };
}

async function getArticle(id: string): Promise<DeskArticle | null> {
  const result = await db()`
    SELECT id, link, source_title, source_excerpt,
           published_at, status, draft_title, draft_body, ai_mode,
           error_message, created_at, updated_at, published_at_actual,
           review_chat_id, review_message_id
    FROM articles
    WHERE id = ${id} AND source_key = 'wowhead'
    LIMIT 1
  ` as unknown as DeskArticle[];
  return result[0] || null;
}

async function updatePrivateReviewStatus(
  article: Pick<DeskArticle, "review_chat_id" | "review_message_id" | "id" | "draft_title" | "source_title">
    & { status: "rejected" | "published" }
) {
  if (!article.review_chat_id || !article.review_message_id) return;
  try {
    const message = await editArticleStatusMessage(
      article.review_chat_id,
      Number(article.review_message_id),
      article.id,
      article.status,
      article.draft_title || article.source_title
    );
    await db()`
      UPDATE articles
      SET review_chat_id = ${String(message.chat.id)},
          review_message_id = ${message.message_id}, updated_at = NOW()
      WHERE id = ${article.id} AND status = ${article.status}
    `;
  } catch (error) {
    // The database state is authoritative. A temporary failure to edit the
    // private preview must not undo a successful reject or channel publish.
    console.error("Could not update the Telegram review message:", error instanceof Error ? error.message : error);
  }
}

export async function GET(request: Request) {
  if (!isAuthorizedTelegramAdmin(getInitData(request))) return unauthorized();

  try {
    const rows = await db()`
      SELECT
        COUNT(*) FILTER (WHERE status IN ('discovered', 'pending_review', 'processing', 'processing_failed', 'review_sending'))::int AS pending_count,
        COUNT(*) FILTER (WHERE status = 'published')::int AS published_count,
        COUNT(*) FILTER (WHERE status IN ('rejected', 'filtered'))::int AS rejected_count,
        COUNT(*) FILTER (WHERE status IN ('processing_failed', 'review_sending', 'publishing'))::int AS attention_count,
        COALESCE((
          SELECT json_agg(row_to_json(recent))
          FROM (
            SELECT id, origin_source_name AS source_name, source_title, source_excerpt, draft_title, draft_body,
                   link, ai_mode,
                   CASE WHEN status = 'discovered' THEN 'processing' ELSE status END AS status,
                   error_message, published_at, published_at_actual, created_at, updated_at
            FROM articles
            WHERE source_key = 'wowhead'
              AND status <> 'superseded'
              AND (
                status NOT IN ('published', 'rejected', 'filtered')
                OR id IN (
                  SELECT id
                  FROM (
                    SELECT id,
                           ROW_NUMBER() OVER (
                             PARTITION BY origin_source_id
                             ORDER BY updated_at DESC, created_at DESC
                           ) AS terminal_position
                    FROM articles
                    WHERE source_key = 'wowhead'
                      AND status IN ('published', 'rejected', 'filtered')
                  ) AS recent_terminal
                  WHERE terminal_position <= 40
                )
              )
            ORDER BY updated_at DESC, created_at DESC
          ) recent
        ), '[]'::json) AS articles,
        (
          SELECT row_to_json(last_run)
          FROM (
            SELECT status, scanned_count, inserted_count, drafted_count,
                   error_message, started_at, finished_at
            FROM automation_runs
            WHERE source_key = 'wowhead'
            ORDER BY started_at DESC
            LIMIT 1
          ) last_run
        ) AS latest_run
      FROM articles
      WHERE source_key = 'wowhead'
    `;

    const row = rows[0] as unknown as {
      pending_count: number;
      published_count: number;
      rejected_count: number;
      attention_count: number;
      articles: unknown;
      latest_run: unknown;
    } | undefined;

    if (!row) {
      return Response.json({
        ok: true,
        stats: { pending: 0, published: 0, rejected: 0, attention: 0 },
        articles: [],
        latestRun: null
      }, { headers: { "Cache-Control": "no-store" } });
    }

    return Response.json({
      ok: true,
      stats: {
        pending: Number(row.pending_count || 0),
        published: Number(row.published_count || 0),
        rejected: Number(row.rejected_count || 0),
        attention: Number(row.attention_count || 0)
      },
      articles: parseJson<DeskArticle[]>(row.articles, []),
      latestRun: parseJson<Record<string, unknown> | null>(row.latest_run, null)
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Dashboard request failed";
    console.error("News desk load failed:", message);
    return Response.json({ ok: false, error: "بارگذاری اطلاعات انجام نشد." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: Request) {
  if (!isAuthorizedTelegramAdmin(getInitData(request))) return unauthorized();

  let payload: { action?: unknown; articleId?: unknown; title?: unknown; body?: unknown };
  try {
    payload = await request.json() as typeof payload;
  } catch {
    return Response.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 });
  }

  const action = payload.action as DeskAction;
  if (!["save", "regenerate", "publish", "reject", "restore"].includes(action)) {
    return Response.json({ ok: false, error: "عملیات ناشناخته است." }, { status: 400 });
  }
  if (!validateArticleId(payload.articleId)) {
    return Response.json({ ok: false, error: "شناسه خبر معتبر نیست." }, { status: 400 });
  }

  const id = payload.articleId;
  const sql = db();

  try {

    if (action === "restore") {
      const previousArticle = await getArticle(id);
      if (!previousArticle || !["rejected", "published"].includes(previousArticle.status)) {
        return Response.json({ ok: false, error: "این خبر در وضعیت قابل بازگردانی نیست." }, { status: 409 });
      }
      const previousStatus = previousArticle.status;

      const claimedRows = await sql`
        UPDATE articles
        SET status = 'review_sending', error_message = NULL, updated_at = NOW()
        WHERE id = ${id} AND source_key = 'wowhead'
          AND status = ${previousStatus}
        RETURNING id, link, source_title, source_excerpt, published_at,
                  draft_title, draft_body, ai_mode, review_chat_id,
                  review_message_id, created_at, updated_at, published_at_actual
      ` as unknown as DeskArticle[];
      const claimed = claimedRows[0];
      if (!claimed) {
        return Response.json({ ok: false, error: "این خبر در وضعیت قابل بازگردانی نیست." }, { status: 409 });
      }

      let chatId = claimed.review_chat_id || "";
      let messageId = claimed.review_message_id ? Number(claimed.review_message_id) : 0;
      const reviewInput = {
        title: claimed.draft_title || claimed.source_title,
        body: claimed.draft_body || claimed.source_excerpt || "برای این خبر هنوز پیش‌نویس فارسی ثبت نشده است.",
        link: claimed.link,
        aiMode: claimed.ai_mode || "original"
      };

      try {
        if (chatId && messageId) {
          try {
            await editReviewMessage(chatId, messageId, id, reviewInput);
          } catch {
            const preview = await sendReviewMessage(id, reviewInput);
            chatId = String(preview.chat.id);
            messageId = preview.message_id;
          }
        } else {
          const preview = await sendReviewMessage(id, reviewInput);
          chatId = String(preview.chat.id);
          messageId = preview.message_id;
        }

        const restoredRows = await sql`
          UPDATE articles
          SET status = 'pending_review', review_chat_id = ${chatId},
              review_message_id = ${messageId}, error_message = NULL,
              updated_at = NOW()
          WHERE id = ${id} AND status = 'review_sending'
          RETURNING id, link, source_title, source_excerpt, published_at,
                    status, draft_title, draft_body, ai_mode, error_message,
                    created_at, updated_at, published_at_actual
        ` as unknown as DeskArticle[];
        if (!restoredRows[0]) {
          throw new Error("Review message was prepared, but the article status could not be saved.");
        }
        return Response.json({ ok: true, action, article: restoredRows[0] }, { headers: { "Cache-Control": "no-store" } });
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Unable to restore the article";
        await sql`
          UPDATE articles
          SET status = ${previousStatus}, error_message = ${reason}, updated_at = NOW()
          WHERE id = ${id} AND status = 'review_sending'
        `;
        if (chatId && messageId) {
          try {
            const statusMessage = await editArticleStatusMessage(
              chatId,
              messageId,
              id,
              previousStatus as "rejected" | "published",
              claimed.draft_title || claimed.source_title
            );
            await sql`
              UPDATE articles
              SET review_chat_id = ${String(statusMessage.chat.id)},
                  review_message_id = ${statusMessage.message_id}, updated_at = NOW()
              WHERE id = ${id} AND status = ${previousStatus}
            `;
          } catch (restoreMessageError) {
            console.error("Could not restore the Telegram recovery action:", restoreMessageError instanceof Error ? restoreMessageError.message : restoreMessageError);
          }
        }
        return Response.json({ ok: false, error: `بازگردانی خبر ناموفق بود: ${reason}` }, { status: 502 });
      }
    }

    if (action === "save") {
      const draft = validateDraft(payload.title, payload.body);
      if (!draft) {
        return Response.json({ ok: false, error: "عنوان یا متن پیش‌نویس معتبر نیست." }, { status: 400 });
      }

      const rows = await sql`
        UPDATE articles
        SET draft_title = ${draft.title}, draft_body = ${draft.body}, updated_at = NOW(), error_message = NULL
        WHERE id = ${id} AND source_key = 'wowhead' AND status = 'pending_review'
        RETURNING id, link, source_title, source_excerpt, published_at, status,
                  draft_title, draft_body, ai_mode, error_message,
                  created_at, updated_at, published_at_actual
      ` as unknown as DeskArticle[];
      if (!rows[0]) return Response.json({ ok: false, error: "این خبر دیگر در صف ویرایش نیست." }, { status: 409 });
      return Response.json({ ok: true, action, article: rows[0] }, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "regenerate") {
      if (!(await isAiConfigured())) {
        return Response.json({ ok: false, error: "هیچ پروفایل AI فعال و قابل استفاده‌ای تنظیم نشده است." }, { status: 503 });
      }
      const article = await getArticle(id);
      if (!article || article.status !== "pending_review") {
        return Response.json({ ok: false, error: "این خبر دیگر در صف بررسی نیست." }, { status: 409 });
      }
      const draft = await createPersianDraft({
        title: article.source_title,
        excerpt: article.source_excerpt || "",
        link: article.link
      });
      const rows = await sql`
        UPDATE articles
        SET draft_title = ${draft.title}, draft_body = ${draft.body},
            ai_mode = ${draft.mode}, error_message = NULL, updated_at = NOW()
        WHERE id = ${id} AND status = 'pending_review'
        RETURNING id, link, source_title, source_excerpt, published_at, status,
                  draft_title, draft_body, ai_mode, error_message,
                  created_at, updated_at, published_at_actual
      ` as unknown as DeskArticle[];
      if (!rows[0]) return Response.json({ ok: false, error: "وضعیت خبر در زمان بازسازی تغییر کرد." }, { status: 409 });
      return Response.json({ ok: true, action, article: rows[0] }, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "reject") {
      const rows = await sql`
        UPDATE articles
        SET status = 'rejected', updated_at = NOW(), error_message = NULL
        WHERE id = ${id} AND source_key = 'wowhead' AND status = 'pending_review'
        RETURNING id, link, source_title, source_excerpt, published_at, status,
                  draft_title, draft_body, ai_mode, error_message,
                  created_at, updated_at, published_at_actual,
                  review_chat_id, review_message_id
      ` as unknown as DeskArticle[];
      if (!rows[0]) return Response.json({ ok: false, error: "این خبر دیگر در صف تأیید نیست." }, { status: 409 });
      await updatePrivateReviewStatus({ ...rows[0], status: "rejected" });
      return Response.json({ ok: true, action, article: rows[0] }, { headers: { "Cache-Control": "no-store" } });
    }

    const draft = validateDraft(payload.title, payload.body);
    if (!draft) {
      return Response.json({ ok: false, error: "عنوان یا متن پیش‌نویس معتبر نیست." }, { status: 400 });
    }

    // Atomic claim prevents a simultaneous Telegram-button click from publishing twice.
    const claimedRows = await sql`
      UPDATE articles
      SET draft_title = ${draft.title}, draft_body = ${draft.body},
          status = 'publishing', error_message = NULL, updated_at = NOW()
      WHERE id = ${id} AND source_key = 'wowhead' AND status = 'pending_review'
      RETURNING id, source_title, link, draft_title, draft_body,
                review_chat_id, review_message_id
    ` as unknown as Array<Pick<DeskArticle,
      "id" | "source_title" | "link" | "draft_title" | "draft_body" | "review_chat_id" | "review_message_id"
    >>;

    const claimed = claimedRows[0];
    if (!claimed) return Response.json({ ok: false, error: "این خبر قبلاً تعیین تکلیف شده است." }, { status: 409 });

    let published: { message_id: number; chat: { id: number } };
    try {
      published = await sendChannelPost({
        title: claimed.draft_title || claimed.source_title,
        body: claimed.draft_body || "",
        link: claimed.link
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Telegram publishing failed";
      await sql`
        UPDATE articles
        SET status = 'pending_review', error_message = ${reason}, updated_at = NOW()
        WHERE id = ${id} AND status = 'publishing'
      `;
      return Response.json({ ok: false, error: `ارسال به کانال ناموفق بود: ${reason}` }, { status: 502 });
    }

    const publishedRows = await sql`
      UPDATE articles
      SET status = 'published', published_chat_id = ${String(published.chat.id)},
          published_message_id = ${published.message_id}, published_at_actual = NOW(),
          error_message = NULL, updated_at = NOW()
      WHERE id = ${id} AND status = 'publishing'
      RETURNING id, link, source_title, source_excerpt, published_at, status,
                draft_title, draft_body, ai_mode, error_message,
                created_at, updated_at, published_at_actual
    ` as unknown as DeskArticle[];

    if (!publishedRows[0]) {
      // Do not retry publication automatically: Telegram has already accepted the post.
      return Response.json({ ok: false, error: "پست در تلگرام ارسال شد، اما ثبت وضعیت در دیتابیس کامل نشد. برای جلوگیری از انتشار تکراری، دوباره دکمه را نزن." }, { status: 500 });
    }

    await updatePrivateReviewStatus({
      ...claimed,
      draft_title: claimed.draft_title,
      source_title: claimed.source_title,
      status: "published"
    });

    return Response.json({ ok: true, action, article: publishedRows[0] }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "News desk action failed";
    console.error("News desk action failed:", message);
    return Response.json({ ok: false, error: "اجرای عملیات انجام نشد. گزارش خطا در Vercel ثبت شد." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
