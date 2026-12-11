import { db } from "@/lib/db";
import { config } from "@/lib/config";
import {
  authorizeAdmin,
  deleteAdmin,
  getAdmin,
  hasPermission,
  isRole,
  listAdmins,
  logActivity,
  permissionsFor,
  upsertAdmin,
  type Admin,
  type Permission
} from "@/lib/access";
import { ensureDefaultDestination, newId, readSwitch } from "@/lib/publisher";
import { escapeHtml, telegramRequest } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

const NO_STORE = { "Cache-Control": "no-store" };

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE });
}

function text(value: unknown, max = 160): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function integer(value: unknown, minimum: number, maximum: number): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number >= minimum && number <= maximum ? number : null;
}

function optionalLimit(value: unknown, maximum: number): number | null | undefined {
  if (value === null || value === "" || value === undefined) return null;
  return integer(value, 1, maximum) ?? undefined;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function stringList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 80))].slice(0, limit);
}

function validTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function validChatId(value: string): boolean {
  return /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value) || /^-?\d{5,20}$/.test(value);
}

async function inspectChat(chatId: string) {
  const me = await telegramRequest<{ id: number; username?: string }>("getMe", {}, 10_000);
  const chat = await telegramRequest<{ id: number; type: string; title?: string; username?: string }>("getChat", { chat_id: chatId }, 10_000);
  const member = await telegramRequest<{ status: string; can_post_messages?: boolean }>("getChatMember", { chat_id: chatId, user_id: me.id }, 10_000);

  const privileged = member.status === "creator" || member.status === "administrator";
  let ok = false;
  let reason = "";

  if (chat.type === "private") {
    ok = true;
  } else if (chat.type === "channel") {
    ok = privileged && (member.status === "creator" || member.can_post_messages === true);
    if (!ok) reason = "ربات باید در کانال ادمین باشد و مجوز ارسال پیام (can_post_messages) داشته باشد.";
  } else {
    ok = ["creator", "administrator", "member"].includes(member.status);
    if (!ok) reason = "ربات عضو فعال این گروه نیست.";
  }

  return {
    ok,
    reason,
    title: chat.title || chat.username || String(chat.id),
    type: chat.type,
    botStatus: member.status,
    botUsername: me.username || ""
  };
}

export async function GET(request: Request) {
  const admin = await authorizeAdmin(request, "queue.view");
  if (!admin) return fail("Unauthorized", 401);

  try {
    await ensureDefaultDestination();
    const sql = db();

    const [destinations, rules, sources, deliveries] = await Promise.all([
      sql`
        SELECT d.id, d.name, d.kind, d.chat_id, d.enabled, d.is_default, d.hourly_limit, d.daily_limit,
               d.min_gap_minutes, d.window_start_hour, d.window_end_hour, d.timezone, d.allowed_days,
               d.last_status, d.last_error, d.last_checked_at, d.last_published_at,
               (SELECT COUNT(*)::int FROM article_deliveries x
                 WHERE x.destination_id = d.id AND x.status IN ('queued', 'sending', 'failed')) AS queued_count,
               (SELECT COUNT(*)::int FROM article_deliveries x
                 WHERE x.destination_id = d.id AND x.status = 'sent'
                   AND x.sent_at > NOW() - INTERVAL '24 hours') AS sent_24h
        FROM destinations d
        ORDER BY d.created_at ASC
      `,
      sql`
        SELECT r.id, r.name, r.mode, r.enabled, r.all_sources,
               COALESCE((SELECT json_agg(rs.source_id) FROM rule_sources rs WHERE rs.rule_id = r.id), '[]'::json) AS source_ids,
               COALESCE((SELECT json_agg(rd.destination_id) FROM rule_destinations rd WHERE rd.rule_id = r.id), '[]'::json) AS destination_ids
        FROM publish_rules r
        ORDER BY r.created_at ASC
      `,
      sql`SELECT id, name FROM news_sources WHERE archived_at IS NULL ORDER BY created_at ASC`,
      sql`
        SELECT del.article_id, del.status, del.origin, del.attempts, del.error_message,
               del.queued_at, del.sent_at, d.name AS destination_name,
               COALESCE(a.draft_title, a.source_title) AS title
        FROM article_deliveries del
        INNER JOIN destinations d ON d.id = del.destination_id
        INNER JOIN articles a ON a.id = del.article_id
        ORDER BY del.updated_at DESC
        LIMIT 30
      `
    ]);

    const workspaceAdmin = await getAdmin(admin.id);
    const canAdmins = Boolean(workspaceAdmin && hasPermission(workspaceAdmin.role, "admins.manage"));
    const admins = canAdmins ? await listAdmins() : [];
    const activity = canAdmins
      ? await sql`
          SELECT id, actor_id::text AS actor_id, action, target, detail, created_at
          FROM activity_log ORDER BY created_at DESC LIMIT 30
        `
      : [];

    return Response.json({
      ok: true,
      me: { id: admin.id, role: admin.role, permissions: permissionsFor(admin.role) },
      ownerId: config.telegramAdminId,
      admins,
      destinations,
      rules,
      sources,
      deliveries,
      activity,
      settings: {
        autoPublishEnabled: await readSwitch("auto_publish_enabled", false),
        killSwitch: await readSwitch("global_kill_switch", true)
      }
    }, { headers: NO_STORE });
  } catch (error) {
    console.error("Control snapshot failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری اطلاعات انجام نشد. مطمئن شو Migration جدید اجرا شده است.", 500);
  }
}

function need(admin: Admin, permission: Permission): Response | null {
  return hasPermission(admin.role, permission) ? null : fail("دسترسی کافی برای این عملیات ندارید.", 403);
}

export async function POST(request: Request) {
  const admin = await authorizeAdmin(request, "queue.view");
  if (!admin) return fail("Unauthorized", 401);

  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return fail("درخواست JSON معتبر نیست.");
  }

  const action = text(payload.action, 40);
  const sql = db();

  try {
    if (action === "save_admin") {
      const workspaceAdmin = await getAdmin(admin.id);
      if (!workspaceAdmin || !hasPermission(workspaceAdmin.role, "admins.manage")) return fail("مدیریت کاربران فقط از تنظیمات Workspace امکان‌پذیر است.", 403);
      const denied = need(workspaceAdmin, "admins.manage");
      if (denied) return denied;
      const role = text(payload.role, 20);
      if (!isRole(role)) return fail("نقش انتخاب‌شده معتبر نیست.");
      const error = await upsertAdmin(workspaceAdmin, {
        userId: Number(payload.userId),
        displayName: text(payload.displayName, 80),
        role,
        enabled: flag(payload.enabled, true)
      });
      return error ? fail(error, 403) : Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "remove_admin") {
      const workspaceAdmin = await getAdmin(admin.id);
      if (!workspaceAdmin || !hasPermission(workspaceAdmin.role, "admins.manage")) return fail("مدیریت کاربران فقط از تنظیمات Workspace امکان‌پذیر است.", 403);
      const denied = need(workspaceAdmin, "admins.manage");
      if (denied) return denied;
      const error = await deleteAdmin(workspaceAdmin, Number(payload.userId));
      return error ? fail(error, 403) : Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "save_destination") {
      const denied = need(admin, "destinations.manage");
      if (denied) return denied;

      const id = text(payload.destinationId, 80) || newId();
      const name = text(payload.name, 100);
      const chatId = text(payload.chatId, 64);
      const hourly = optionalLimit(payload.hourlyLimit, 1_000);
      const daily = optionalLimit(payload.dailyLimit, 10_000);
      const gap = integer(payload.minGapMinutes ?? 0, 0, 1_440);
      const start = integer(payload.windowStartHour ?? 0, 0, 23);
      const end = integer(payload.windowEndHour ?? 24, 1, 24);
      const timezone = text(payload.timezone, 64) || "Asia/Tehran";
      const days = Array.isArray(payload.allowedDays)
        ? [...new Set(payload.allowedDays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))]
        : [];
      const enabled = flag(payload.enabled, true);
      const isDefault = flag(payload.isDefault, false);

      if (!name || !validChatId(chatId)) return fail("نام یا شناسه مقصد معتبر نیست. از @username یا شناسه عددی استفاده کن.");
      if (hourly === undefined || daily === undefined || gap === null || start === null || end === null) {
        return fail("مقادیر محدودیت انتشار معتبر نیستند.");
      }
      if (!validTimezone(timezone)) return fail("منطقه زمانی معتبر نیست.");
      if (days.length === 0) return fail("حداقل یک روز مجاز انتخاب کن.");

      await sql`
        INSERT INTO destinations (
          id, name, kind, chat_id, enabled, is_default, hourly_limit, daily_limit, min_gap_minutes,
          window_start_hour, window_end_hour, timezone, allowed_days, updated_at
        ) VALUES (
          ${id}, ${name}, 'telegram', ${chatId}, ${enabled}, ${isDefault}, ${hourly}, ${daily}, ${gap},
          ${start}, ${end}, ${timezone}, ${JSON.stringify(days.sort())}::jsonb, NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name, chat_id = EXCLUDED.chat_id, enabled = EXCLUDED.enabled,
          is_default = EXCLUDED.is_default, hourly_limit = EXCLUDED.hourly_limit,
          daily_limit = EXCLUDED.daily_limit, min_gap_minutes = EXCLUDED.min_gap_minutes,
          window_start_hour = EXCLUDED.window_start_hour, window_end_hour = EXCLUDED.window_end_hour,
          timezone = EXCLUDED.timezone, allowed_days = EXCLUDED.allowed_days, updated_at = NOW()
      `;
      if (isDefault) await sql`UPDATE destinations SET is_default = FALSE WHERE id <> ${id}`;
      await logActivity(admin.id, "destination.save", id, name);
      return Response.json({ ok: true, destinationId: id }, { headers: NO_STORE });
    }

    if (action === "delete_destination") {
      const denied = need(admin, "destinations.manage");
      if (denied) return denied;
      const id = text(payload.destinationId, 80);
      if (!id) return fail("شناسه مقصد معتبر نیست.");
      const pending = await sql`
        SELECT COUNT(*)::int AS total FROM article_deliveries
        WHERE destination_id = ${id} AND status IN ('queued', 'sending', 'failed')
      ` as unknown as Array<{ total: number }>;
      if (Number(pending[0]?.total || 0) > 0) return fail("این مقصد هنوز خبر در صف انتشار دارد. ابتدا غیرفعالش کن یا صف را خالی بگذار.");
      const rows = await sql`DELETE FROM destinations WHERE id = ${id} RETURNING id`;
      if (!rows.length) return fail("مقصد پیدا نشد.", 404);
      await logActivity(admin.id, "destination.delete", id);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "check_destination" || action === "test_destination") {
      const denied = need(admin, "destinations.manage");
      if (denied) return denied;
      const id = text(payload.destinationId, 80);
      const rows = await sql`SELECT id, name, chat_id FROM destinations WHERE id = ${id} LIMIT 1` as unknown as Array<{ id: string; name: string; chat_id: string }>;
      const destination = rows[0];
      if (!destination) return fail("مقصد پیدا نشد.", 404);

      try {
        const info = await inspectChat(destination.chat_id);
        if (action === "test_destination" && info.ok) {
          await telegramRequest("sendMessage", {
            chat_id: destination.chat_id,
            text: `✅ <b>پیام آزمایشی Content Engine</b>\n\nمقصد: ${escapeHtml(destination.name)}`,
            parse_mode: "HTML"
          }, 15_000);
        }
        await sql`
          UPDATE destinations
          SET last_status = ${info.ok ? "ok" : "error"}, last_error = ${info.ok ? null : info.reason},
              last_checked_at = NOW(), updated_at = NOW()
          WHERE id = ${id}
        `;
        await logActivity(admin.id, action === "test_destination" ? "destination.test" : "destination.check", id, info.ok ? "ok" : info.reason);
        return Response.json({ ok: true, result: info }, { headers: NO_STORE });
      } catch (error) {
        const reason = (error instanceof Error ? error.message : "Telegram check failed").slice(0, 500);
        await sql`
          UPDATE destinations SET last_status = 'error', last_error = ${reason}, last_checked_at = NOW(), updated_at = NOW()
          WHERE id = ${id}
        `;
        return fail(`بررسی اتصال ناموفق بود: ${reason}`);
      }
    }

    if (action === "save_rule") {
      const denied = need(admin, "rules.manage");
      if (denied) return denied;

      const id = text(payload.ruleId, 80) || newId();
      const name = text(payload.name, 100);
      const mode = text(payload.mode, 20);
      const enabled = flag(payload.enabled, true);
      const allSources = flag(payload.allSources, false);
      const sourceIds = allSources ? [] : stringList(payload.sourceIds, 200);
      const destinationIds = stringList(payload.destinationIds, 50);

      if (!name || !["review", "auto", "paused"].includes(mode)) return fail("نام یا حالت Rule معتبر نیست.");
      if (!allSources && sourceIds.length === 0) return fail("حداقل یک منبع انتخاب کن یا گزینه «همه منابع» را فعال کن.");
      if (destinationIds.length === 0) return fail("حداقل یک مقصد انتخاب کن.");

      await sql.transaction((tx) => [
        tx`
          INSERT INTO publish_rules (id, name, mode, enabled, all_sources, updated_at)
          VALUES (${id}, ${name}, ${mode}, ${enabled}, ${allSources}, NOW())
          ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name, mode = EXCLUDED.mode, enabled = EXCLUDED.enabled,
            all_sources = EXCLUDED.all_sources, updated_at = NOW()
        `,
        tx`DELETE FROM rule_sources WHERE rule_id = ${id}`,
        tx`DELETE FROM rule_destinations WHERE rule_id = ${id}`,
        tx`
          INSERT INTO rule_sources (rule_id, source_id)
          SELECT ${id}::text, s.value
          FROM jsonb_array_elements_text(${JSON.stringify(sourceIds)}::jsonb) AS s(value)
          ON CONFLICT DO NOTHING
        `,
        tx`
          INSERT INTO rule_destinations (rule_id, destination_id)
          SELECT ${id}::text, d.value
          FROM jsonb_array_elements_text(${JSON.stringify(destinationIds)}::jsonb) AS d(value)
          ON CONFLICT DO NOTHING
        `
      ]);
      await logActivity(admin.id, "rule.save", id, `${name} · ${mode}`);
      return Response.json({ ok: true, ruleId: id }, { headers: NO_STORE });
    }

    if (action === "delete_rule") {
      const denied = need(admin, "rules.manage");
      if (denied) return denied;
      const id = text(payload.ruleId, 80);
      const rows = await sql`DELETE FROM publish_rules WHERE id = ${id} RETURNING id`;
      if (!rows.length) return fail("Rule پیدا نشد.", 404);
      await logActivity(admin.id, "rule.delete", id);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "set_switch") {
      const denied = need(admin, "system.manage");
      if (denied) return denied;
      const key = text(payload.key, 40);
      if (!["global_kill_switch", "auto_publish_enabled"].includes(key) || typeof payload.value !== "boolean") {
        return fail("تنظیم درخواستی معتبر نیست.");
      }
      await sql`
        INSERT INTO app_settings (setting_key, value, updated_at)
        VALUES (${key}, ${JSON.stringify(payload.value)}::jsonb, NOW())
        ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `;
      await logActivity(admin.id, "system.switch", key, String(payload.value));
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    return fail("عملیات ناشناخته است.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Control action failed";
    console.error("Control action failed:", message);
    return fail(message.slice(0, 600));
  }
}