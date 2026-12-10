import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { createPersianDraft } from "@/lib/ai";
import { sendChannelPost } from "@/lib/telegram";
import { isAuthorizedTelegramAdmin } from "@/lib/telegram-webapp-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type DeskArticle = {
  id: string;
  link: string;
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
};

type DeskAction = "save" | "regenerate" | "publish" | "reject";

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
           error_message, created_at, updated_at, published_at_actual
    FROM articles
    WHERE id = ${id} AND source_key = 'wowhead'
    LIMIT 1
  ` as unknown as DeskArticle[];
  return result[0] || null;
}

export async function GET(request: Request) {
  if (!isAuthorizedTelegramAdmin(getInitData(request))) return unauthorized();

  try {
    const rows = await db()`
      SELECT
        COUNT(*) FILTER (WHERE status = 'pending_review')::int AS pending_count,
        COUNT(*) FILTER (WHERE status = 'published')::int AS published_count,
        COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected_count,
        COUNT(*) FILTER (WHERE status IN ('processing_failed', 'review_sending', 'publishing'))::int AS attention_count,
        COALESCE((
          SELECT json_agg(row_to_json(recent))
          FROM (
            SELECT id, source_title, source_excerpt, draft_title, draft_body,
                   link, ai_mode, status, error_message,
                   published_at, published_at_actual, created_at, updated_at
            FROM articles
            WHERE source_key = 'wowhead' AND status <> 'superseded'
            ORDER BY updated_at DESC
            LIMIT 60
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
      return Response.json({ ok: true, stats: { pending: 0, published: 0, rejected: 0, attention: 0 }, articles: [], latestRun: null }, { headers: { "Cache-Control": "no-store" } });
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
  if (!["save", "regenerate", "publish", "reject"].includes(action)) {
    return Response.json({ ok: false, error: "عملیات ناشناخته است." }, { status: 400 });
  }
  if (!validateArticleId(payload.articleId)) {
    return Response.json({ ok: false, error: "شناسه خبر معتبر نیست." }, { status: 400 });
  }

  const id = payload.articleId;
  const sql = db();

  try {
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
      if (!config.geminiApiKey) {
        return Response.json({ ok: false, error: "کلید Gemini در محیط سرور تنظیم نشده است." }, { status: 503 });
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
                  created_at, updated_at, published_at_actual
      ` as unknown as DeskArticle[];
      if (!rows[0]) return Response.json({ ok: false, error: "این خبر دیگر در صف تأیید نیست." }, { status: 409 });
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
      RETURNING id, source_title, link, draft_title, draft_body
    ` as unknown as Array<Pick<DeskArticle, "id" | "source_title" | "link" | "draft_title" | "draft_body">>;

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

    return Response.json({ ok: true, action, article: publishedRows[0] }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "News desk action failed";
    console.error("News desk action failed:", message);
    return Response.json({ ok: false, error: "اجرای عملیات انجام نشد. گزارش خطا در Vercel ثبت شد." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
