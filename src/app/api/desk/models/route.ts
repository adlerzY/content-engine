import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { authorizeProject, projectIdFromRequest } from "@/lib/workspaces";
import { assertSafeFeedUrl } from "@/lib/feed-security";
import { encryptSecret, encryptionReady, encryptionStatus, keyHint } from "@/lib/secret-box";
import { testProfile } from "@/lib/ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

type Provider = "gemini" | "openai" | "anthropic" | "openai_compatible";

function unauthorized() {
  return Response.json({ ok: false, error: "Unauthorized" }, {
    status: 401,
    headers: { "Cache-Control": "no-store" }
  });
}

function getInitData(request: Request): string {
  return request.headers.get("x-telegram-init-data") || "";
}

function text(value: unknown, max = 160): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function integer(value: unknown, minimum: number, maximum: number): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number >= minimum && number <= maximum ? number : null;
}

function optionalLimit(value: unknown, maximum: number): number | null | undefined {
  if (value === null || value === "") return null;
  if (value === undefined) return undefined;
  return integer(value, 1, maximum) ?? undefined;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

async function safeBaseUrl(value: unknown): Promise<string | null> {
  const raw = text(value, 2_000);
  if (!raw) return null;
  const safe = await assertSafeFeedUrl(raw);
  safe.pathname = safe.pathname.replace(/\/+$/, "");
  safe.search = "";
  safe.hash = "";
  return safe.toString().replace(/\/$/, "");
}

async function loadSnapshot(projectId: string) {
  const [connections, profiles, events] = await Promise.all([
    db()`
      SELECT c.id, c.name, c.provider, c.base_url, c.key_hint, c.enabled,
             c.daily_request_limit, c.daily_token_limit, c.usage_date,
             c.requests_today, c.input_tokens_today, c.output_tokens_today,
             c.last_status, c.last_error, c.last_used_at, c.exhausted_until,
             c.created_at, c.updated_at,
             COUNT(p.id)::int AS profile_count
      FROM ai_connections AS c
      LEFT JOIN ai_profiles AS p ON p.connection_id = c.id AND p.project_id = ${projectId}
      WHERE c.project_id = ${projectId}
      GROUP BY c.id
      ORDER BY c.created_at ASC
    `,
    db()`
      SELECT p.id, p.name, p.task, p.connection_id, c.name AS connection_name,
             c.provider, p.model_id, p.temperature, p.max_output_tokens,
             p.timeout_seconds, p.priority, p.enabled, p.created_at, p.updated_at
      FROM ai_profiles AS p
      INNER JOIN ai_connections AS c ON c.id = p.connection_id AND c.project_id = ${projectId}
      WHERE p.project_id = ${projectId}
      ORDER BY p.priority ASC, p.created_at ASC
    `,
    db()`
      SELECT id, connection_id, profile_id, provider, model_id, status,
             input_tokens, output_tokens, latency_ms, error_message, created_at
      FROM ai_usage_events
      WHERE project_id = ${projectId}
      ORDER BY created_at DESC
      LIMIT 30
    `
  ]);
  return { connections, profiles, events };
}

export async function GET(request: Request) {
  const projectId = projectIdFromRequest(request);
  try {
    if (!(await authorizeProject(request, "models.manage", projectId))) return unauthorized();
    return Response.json({ ok: true, ...(await loadSnapshot(projectId)), encryptionReady: encryptionReady(), encryptionStatus: encryptionStatus() }, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    console.error("AI settings load failed:", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "بارگذاری تنظیمات مدل‌های AI انجام نشد." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const projectId = projectIdFromRequest(request);
  try {
    if (!(await authorizeProject(request, "models.manage", projectId))) return unauthorized();
  } catch (error) {
    console.error("AI settings authorization failed:", error instanceof Error ? error.message : error);
    return Response.json({ ok: false, error: "بررسی دسترسی به تنظیمات مدل‌ها با خطای پایگاه داده مواجه شد." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "درخواست JSON معتبر نیست." }, { status: 400 });
  }

  const action = text(payload.action, 40);
  const sql = db();

  try {
    if (action === "save_connection") {
      const connectionId = text(payload.connectionId, 80) || randomUUID();
      const name = text(payload.name, 100);
      const provider = text(payload.provider, 40) as Provider;
      const apiKey = text(payload.apiKey, 4_000);
      const enabled = booleanValue(payload.enabled, true);
      const dailyRequestLimit = optionalLimit(payload.dailyRequestLimit, 1_000_000);
      const dailyTokenLimit = optionalLimit(payload.dailyTokenLimit, 1_000_000_000);

      if (!name || !["gemini", "openai", "anthropic", "openai_compatible"].includes(provider)) {
        return Response.json({ ok: false, error: "نام اتصال یا نوع ارائه‌دهنده معتبر نیست." }, { status: 400 });
      }
      if (dailyRequestLimit === undefined || dailyTokenLimit === undefined) {
        return Response.json({ ok: false, error: "سقف مصرف روزانه باید عدد صحیح مثبت باشد یا خالی بماند." }, { status: 400 });
      }
      if (!encryptionReady()) {
        return Response.json({ ok: false, error: "APP_ENCRYPTION_KEY در محیط اجرای فعلی در دسترس نیست یا کمتر از ۳۲ کاراکتر است. مقدار قبلی کلید را در Environment Variables همان محیط Vercel حفظ و سپس Redeploy کن؛ کلید جدید نساز." }, { status: 503 });
      }

      const baseUrl = provider === "openai_compatible" ? await safeBaseUrl(payload.baseUrl) : null;
      if (provider === "openai_compatible" && !baseUrl) {
        return Response.json({ ok: false, error: "برای OpenAI-Compatible وارد کردن Base URL عمومی HTTPS الزامی است." }, { status: 400 });
      }

      const existingRows = await sql`
        SELECT id, provider, api_key_encrypted FROM ai_connections WHERE id = ${connectionId} AND project_id = ${projectId} LIMIT 1
      ` as unknown as Array<{ id: string; provider: Provider; api_key_encrypted: string }>;
      const existing = existingRows[0];
      if (!existing && !apiKey) {
        return Response.json({ ok: false, error: "برای اتصال جدید باید API Key وارد شود." }, { status: 400 });
      }
      if (existing && existing.provider !== provider && !apiKey) {
        return Response.json({ ok: false, error: "با تغییر نوع ارائه‌دهنده، وارد کردن API Key جدید الزامی است." }, { status: 400 });
      }
      if (apiKey && apiKey.length < 8) {
        return Response.json({ ok: false, error: "API Key واردشده معتبر به نظر نمی‌رسد." }, { status: 400 });
      }

      const encryptedKey = apiKey ? encryptSecret(apiKey) : existing?.api_key_encrypted;
      const hint = apiKey ? keyHint(apiKey) : undefined;
      if (!encryptedKey) throw new Error("Unable to resolve the encrypted API key.");

      await sql`
        INSERT INTO ai_connections (
          id, project_id, name, provider, base_url, api_key_encrypted, key_hint, enabled,
          daily_request_limit, daily_token_limit, updated_at
        ) VALUES (
          ${connectionId}, ${projectId}, ${name}, ${provider}, ${baseUrl}, ${encryptedKey},
          ${hint ?? "••••"}, ${enabled}, ${dailyRequestLimit}, ${dailyTokenLimit}, NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          provider = EXCLUDED.provider,
          base_url = EXCLUDED.base_url,
          api_key_encrypted = EXCLUDED.api_key_encrypted,
          key_hint = CASE WHEN ${hint ?? null}::text IS NULL THEN ai_connections.key_hint ELSE EXCLUDED.key_hint END,
          enabled = EXCLUDED.enabled,
          daily_request_limit = EXCLUDED.daily_request_limit,
          daily_token_limit = EXCLUDED.daily_token_limit,
          exhausted_until = NULL,
          last_error = NULL,
          updated_at = NOW()
        WHERE ai_connections.project_id = EXCLUDED.project_id
      `;

      return Response.json({ ok: true, connectionId }, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "delete_connection") {
      const connectionId = text(payload.connectionId, 80);
      if (!connectionId) return Response.json({ ok: false, error: "شناسه اتصال معتبر نیست." }, { status: 400 });
      const rows = await sql`DELETE FROM ai_connections WHERE id = ${connectionId} AND project_id = ${projectId} RETURNING id`;
      if (!rows.length) return Response.json({ ok: false, error: "اتصال پیدا نشد." }, { status: 404 });
      return Response.json({ ok: true, deleted: true });
    }

    if (action === "save_profile") {
      const profileId = text(payload.profileId, 80) || randomUUID();
      const name = text(payload.name, 100);
      const connectionId = text(payload.connectionId, 80);
      const modelId = text(payload.modelId, 160);
      const temperature = Number(payload.temperature ?? 0.2);
      const maxOutputTokens = integer(payload.maxOutputTokens ?? 700, 128, 8_000);
      const timeoutSeconds = integer(payload.timeoutSeconds ?? 7, 5, 7);
      const priority = integer(payload.priority ?? 100, 1, 1_000);
      const enabled = booleanValue(payload.enabled, true);

      if (!name || !connectionId || !modelId || !Number.isFinite(temperature) || temperature < 0 || temperature > 2 ||
          maxOutputTokens === null || timeoutSeconds === null || priority === null) {
        return Response.json({ ok: false, error: "مقادیر پروفایل مدل معتبر نیستند." }, { status: 400 });
      }

      const connectionRows = await sql`SELECT id FROM ai_connections WHERE id = ${connectionId} AND project_id = ${projectId} LIMIT 1`;
      if (!connectionRows.length) return Response.json({ ok: false, error: "اتصال انتخاب‌شده وجود ندارد." }, { status: 404 });

      await sql`
        INSERT INTO ai_profiles (
          id, project_id, name, task, connection_id, model_id, temperature,
          max_output_tokens, timeout_seconds, priority, enabled, updated_at
        ) VALUES (
          ${profileId}, ${projectId}, ${name}, 'news_draft', ${connectionId}, ${modelId}, ${temperature},
          ${maxOutputTokens}, ${timeoutSeconds}, ${priority}, ${enabled}, NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          connection_id = EXCLUDED.connection_id,
          model_id = EXCLUDED.model_id,
          temperature = EXCLUDED.temperature,
          max_output_tokens = EXCLUDED.max_output_tokens,
          timeout_seconds = EXCLUDED.timeout_seconds,
          priority = EXCLUDED.priority,
          enabled = EXCLUDED.enabled,
          updated_at = NOW()
        WHERE ai_profiles.project_id = EXCLUDED.project_id
      `;
      return Response.json({ ok: true, profileId }, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "toggle_profile") {
      const profileId = text(payload.profileId, 80);
      if (!profileId || typeof payload.enabled !== "boolean") {
        return Response.json({ ok: false, error: "شناسه یا وضعیت پروفایل معتبر نیست." }, { status: 400 });
      }
      const rows = await sql`
        UPDATE ai_profiles SET enabled = ${payload.enabled}, updated_at = NOW()
        WHERE id = ${profileId} AND project_id = ${projectId} RETURNING id
      `;
      if (!rows.length) return Response.json({ ok: false, error: "پروفایل پیدا نشد." }, { status: 404 });
      return Response.json({ ok: true });
    }

    if (action === "delete_profile") {
      const profileId = text(payload.profileId, 80);
      if (!profileId) return Response.json({ ok: false, error: "شناسه پروفایل معتبر نیست." }, { status: 400 });
      const rows = await sql`DELETE FROM ai_profiles WHERE id = ${profileId} AND project_id = ${projectId} RETURNING id`;
      if (!rows.length) return Response.json({ ok: false, error: "پروفایل پیدا نشد." }, { status: 404 });
      return Response.json({ ok: true, deleted: true });
    }

    if (action === "test_profile") {
      const profileId = text(payload.profileId, 80);
      if (!profileId) return Response.json({ ok: false, error: "شناسه پروفایل معتبر نیست." }, { status: 400 });
      const result = await testProfile(profileId, projectId);
      return Response.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
    }

    return Response.json({ ok: false, error: "عملیات ناشناخته است." }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI settings action failed";
    console.error("AI settings action failed:", message);
    return Response.json({ ok: false, error: message.slice(0, 800) }, {
      status: 400,
      headers: { "Cache-Control": "no-store" }
    });
  }
}
