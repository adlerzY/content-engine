import { ensureChannelSchema, inspectChannel } from "@/lib/telegram-source";
import { db } from "@/lib/db";
import { authorizeProject, projectIdFromRequest } from "@/lib/workspaces";
import { assertSafeFeedUrl } from "@/lib/feed-security";
import { logActivity } from "@/lib/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function unauthorized() {
  return Response.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
}


function parseKeywords(value: unknown): string[] {
  const values = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\n,،]/g)
      : [];
  return [...new Set(values
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean))].slice(0, 40).map((item) => item.slice(0, 80));
}

function validInterval(value: unknown): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 10_080 ? number : null;
}

function validRetention(value: unknown): number | null | undefined {
  if (value === null || value === "") return null;
  if (value === undefined) return undefined;
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 365 ? number : undefined;
}

async function getSetting(key: string, fallback: number, projectId: string): Promise<number> {
  const rows = await db()`
    SELECT value FROM project_settings WHERE project_id = ${projectId} AND setting_key = ${key} LIMIT 1
  ` as unknown as Array<{ value: number | string }>;
  const value = Number(rows[0]?.value ?? fallback);
  return Number.isFinite(value) ? value : fallback;
}

export async function GET(request: Request) {
  const projectId = projectIdFromRequest(request);
  if (!(await authorizeProject(request, "sources.manage", projectId))) return unauthorized();

  try {
    await ensureChannelSchema();
    const sources = await db()`
      SELECT source.id, source.name, source.kind, source.feed_url, source.enabled,
             source.poll_interval_minutes, source.include_keywords, source.exclude_keywords,
             source.retention_days, source.last_status, source.last_error,
             source.last_fetched_at, source.next_fetch_at,
             source.last_item_count, source.last_inserted_count,
             source.archived_at, source.created_at,
             COUNT(article.id) FILTER (WHERE article.workflow_parent_id IS NULL)::int AS total_articles,
             COUNT(article.id) FILTER (WHERE article.status = 'pending_review')::int AS pending_articles
      FROM news_sources AS source
      LEFT JOIN articles AS article ON article.origin_source_id = source.id AND article.project_id = ${projectId}
      WHERE source.project_id = ${projectId}
      GROUP BY source.id
      ORDER BY source.archived_at NULLS FIRST, source.created_at ASC
    `;

    return Response.json({
      ok: true,
      sources,
      settings: {
        retentionDays: await getSetting("retention_days", 14, projectId),
        dedupRetentionDays: await getSetting("dedup_retention_days", 365, projectId),
        logRetentionDays: await getSetting("log_retention_days", 90, projectId)
      }
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Source list failed:", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "بارگذاری منابع خبری انجام نشد." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const projectId = projectIdFromRequest(request);
  const access = await authorizeProject(request, "sources.manage", projectId);
  if (!access) return unauthorized();

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "درخواست JSON معتبر نیست." }, { status: 400 });
  }

  if (payload.action === "settings") {
    const retentionDays = Number(payload.retentionDays);
    const dedupRetentionDays = Number(payload.dedupRetentionDays);
    const logRetentionDays = Number(payload.logRetentionDays);
    if (
      !Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365 ||
      !Number.isInteger(dedupRetentionDays) || dedupRetentionDays < 30 || dedupRetentionDays > 730 ||
      !Number.isInteger(logRetentionDays) || logRetentionDays < 1 || logRetentionDays > 365
    ) {
      return Response.json({ ok: false, error: "مقادیر نگهداری خارج از محدوده مجاز هستند." }, { status: 400 });
    }

    try {
      const settingsPayload = [
        { setting_key: "retention_days", value: retentionDays },
        { setting_key: "dedup_retention_days", value: dedupRetentionDays },
        { setting_key: "log_retention_days", value: logRetentionDays }
      ];
      await db()`
        INSERT INTO project_settings (project_id, setting_key, value, updated_at)
        SELECT ${projectId}, item.setting_key, item.value, NOW()
        FROM jsonb_to_recordset(${JSON.stringify(settingsPayload)}::jsonb)
          AS item(setting_key text, value jsonb)
        ON CONFLICT (project_id, setting_key) DO UPDATE
          SET value = EXCLUDED.value, updated_at = NOW()
      `;
      await logActivity(access.id, "sources.retention", "", `retention=${retentionDays}; dedup=${dedupRetentionDays}; logs=${logRetentionDays}`, projectId);
      return Response.json({ ok: true });
    } catch (error) {
      console.error("Retention settings update failed:", error instanceof Error ? error.message : error);
      return Response.json({ ok: false, error: "ذخیره تنظیمات نگهداری انجام نشد." }, { status: 500 });
    }
  }

  const name = typeof payload.name === "string" ? payload.name.trim() : "";
  const feedUrl = typeof payload.feedUrl === "string" ? payload.feedUrl.trim() : "";
  const telegram = payload.kind === "telegram";
  const pollIntervalMinutes = telegram ? 10 : validInterval(payload.pollIntervalMinutes);
  const retentionDays = validRetention(payload.retentionDays ?? null);
  if (!name || name.length > 80 || !feedUrl || feedUrl.length > 2_000 || pollIntervalMinutes === null || retentionDays === undefined) {
    return Response.json({ ok: false, error: "نام، آدرس فید یا مقادیر زمان‌بندی معتبر نیستند." }, { status: 400 });
  }

  try {
    await ensureChannelSchema();
    const safeUrl = telegram ? await inspectChannel(feedUrl, projectId, access.id) : (await assertSafeFeedUrl(feedUrl)).toString();
    const includeKeywords = parseKeywords(payload.includeKeywords);
    const excludeKeywords = parseKeywords(payload.excludeKeywords);
    const idRows = await db()`
      INSERT INTO news_sources (
        id, project_id, name, kind, feed_url, enabled, poll_interval_minutes,
        include_keywords, exclude_keywords, retention_days, next_fetch_at
      )
      VALUES (
        gen_random_uuid()::text, ${projectId}, ${name}, ${telegram ? "telegram" : "rss"}, ${safeUrl}, TRUE,
        ${pollIntervalMinutes}, ${JSON.stringify(includeKeywords)}::jsonb,
        ${JSON.stringify(excludeKeywords)}::jsonb, ${retentionDays}, NOW()
      )
      RETURNING id
    `;
    await logActivity(access.id, "source.create", String(idRows[0]?.id || ""), name, projectId);
    return Response.json({ ok: true, sourceId: idRows[0]?.id }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error && error.message.includes("news_sources_telegram_channel_idx")
      ? "این کانال از قبل در منابع پروژه ثبت شده است."
      : error instanceof Error ? error.message : "ثبت منبع انجام نشد.";
    return Response.json({ ok: false, error: message }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
}

export async function PATCH(request: Request) {
  const projectId = projectIdFromRequest(request);
  const access = await authorizeProject(request, "sources.manage", projectId);
  if (!access) return unauthorized();

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "درخواست JSON معتبر نیست." }, { status: 400 });
  }

  const sourceId = typeof payload.sourceId === "string" ? payload.sourceId : "";
  if (!sourceId) return Response.json({ ok: false, error: "شناسه منبع معتبر نیست." }, { status: 400 });

  try {
    const existingRows = await db()`
      SELECT id, name, kind, archived_at, feed_url, poll_interval_minutes, include_keywords,
             exclude_keywords, retention_days, enabled
      FROM news_sources WHERE id = ${sourceId} AND project_id = ${projectId} LIMIT 1
    ` as unknown as Array<{
      id: string; name: string; kind: string; archived_at: string | null; feed_url: string; poll_interval_minutes: number;
      include_keywords: unknown; exclude_keywords: unknown; retention_days: number | null; enabled: boolean;
    }>;
    const existing = existingRows[0];
    if (!existing) return Response.json({ ok: false, error: "منبع پیدا نشد." }, { status: 404 });

    const name = typeof payload.name === "string" ? payload.name.trim() : existing.name;
    const rawUrl = typeof payload.feedUrl === "string" ? payload.feedUrl.trim() : existing.feed_url;
    const interval = payload.pollIntervalMinutes === undefined
      ? existing.poll_interval_minutes
      : validInterval(payload.pollIntervalMinutes);
    const retention = payload.retentionDays === undefined
      ? existing.retention_days
      : validRetention(payload.retentionDays);
    const enabled = typeof payload.enabled === "boolean" ? payload.enabled : existing.enabled;

    if (!name || name.length > 80 || !rawUrl || interval === null || retention === undefined) {
      return Response.json({ ok: false, error: "مقادیر منبع معتبر نیستند." }, { status: 400 });
    }

    if (existing.kind === "telegram") {
      if (rawUrl !== existing.feed_url) return Response.json({ ok: false, error: "شناسهٔ کانال قابل تغییر نیست." }, { status: 400 });
      if (enabled && (!existing.enabled || existing.archived_at)) await inspectChannel(existing.feed_url, projectId, access.id);
    }
    const safeUrl = rawUrl === existing.feed_url
      ? new URL(existing.feed_url)
      : await assertSafeFeedUrl(rawUrl);
    const includeKeywords = payload.includeKeywords === undefined
      ? parseKeywords(existing.include_keywords)
      : parseKeywords(payload.includeKeywords);
    const excludeKeywords = payload.excludeKeywords === undefined
      ? parseKeywords(existing.exclude_keywords)
      : parseKeywords(payload.excludeKeywords);

    await db()`
      UPDATE news_sources
      SET name = ${name}, feed_url = ${safeUrl.toString()},
          poll_interval_minutes = ${interval}, enabled = ${enabled},
          include_keywords = ${JSON.stringify(includeKeywords)}::jsonb,
          exclude_keywords = ${JSON.stringify(excludeKeywords)}::jsonb,
          retention_days = ${retention}, archived_at = NULL,
          next_fetch_at = CASE WHEN ${enabled} THEN NOW() ELSE next_fetch_at END,
          updated_at = NOW()
      WHERE id = ${sourceId} AND project_id = ${projectId}
    `;
    await logActivity(access.id, "source.update", sourceId, name, projectId);

    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Source update failed";
    return Response.json({ ok: false, error: message }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
}

export async function DELETE(request: Request) {
  const projectId = projectIdFromRequest(request);
  const access = await authorizeProject(request, "sources.manage", projectId);
  if (!access) return unauthorized();

  let payload: { sourceId?: unknown };
  try {
    payload = await request.json() as { sourceId?: unknown };
  } catch {
    return Response.json({ ok: false, error: "درخواست JSON معتبر نیست." }, { status: 400 });
  }

  if (typeof payload.sourceId !== "string" || !payload.sourceId) {
    return Response.json({ ok: false, error: "شناسه منبع معتبر نیست." }, { status: 400 });
  }

  const rows = await db()`
    UPDATE news_sources
    SET enabled = FALSE, archived_at = NOW(), updated_at = NOW()
    WHERE id = ${payload.sourceId} AND project_id = ${projectId} AND archived_at IS NULL
    RETURNING id
  `;
  if (!rows.length) return Response.json({ ok: false, error: "منبع پیدا نشد یا قبلاً بایگانی شده است." }, { status: 404 });
  await logActivity(access.id, "source.archive", payload.sourceId, "", projectId);
  return Response.json({ ok: true, archived: true }, { headers: { "Cache-Control": "no-store" } });
}
