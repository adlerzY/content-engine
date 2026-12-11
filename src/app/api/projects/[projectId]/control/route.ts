import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { authorizeProject } from "@/lib/workspaces";
import { hasPermission, permissionsFor, logActivity, type Permission, type Role } from "@/lib/access";
import { ensureDefaultDestination, newId, readSwitch } from "@/lib/publisher";
import { escapeHtml, telegramRequest } from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;
const NO_STORE = { "Cache-Control": "no-store" };
function fail(error: string, status = 400) { return Response.json({ ok: false, error }, { status, headers: NO_STORE }); }
function text(value: unknown, max = 160): string { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
function integer(value: unknown, min: number, max: number): number | null {
  const parsed = Number(value); return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}
function optionalLimit(value: unknown, max: number): number | null | undefined {
  if (value === null || value === "" || value === undefined) return null;
  return integer(value, 1, max) ?? undefined;
}
function flag(value: unknown, fallback: boolean): boolean { return typeof value === "boolean" ? value : fallback; }
function validTimezone(value: string): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}
function validChatId(value: string): boolean {
  return /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value) || /^-?\d{5,20}$/.test(value);
}
function stringList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 80))].slice(0, limit);
}
async function inspectChat(chatId: string) {
  const me = await telegramRequest<{ id: number; username?: string }>("getMe", {}, 10_000);
  const chat = await telegramRequest<{ id: number; type: string; title?: string; username?: string }>("getChat", { chat_id: chatId }, 10_000);
  const member = await telegramRequest<{ status: string; can_post_messages?: boolean }>("getChatMember", { chat_id: chatId, user_id: me.id }, 10_000);
  const privileged = member.status === "creator" || member.status === "administrator";
  let ok = false; let reason = "";
  if (chat.type === "private") ok = true;
  else if (chat.type === "channel") {
    ok = privileged && (member.status === "creator" || member.can_post_messages === true);
    if (!ok) reason = "ربات باید در کانال ادمین باشد و مجوز ارسال پیام داشته باشد.";
  } else {
    ok = ["creator", "administrator", "member"].includes(member.status);
    if (!ok) reason = "ربات عضو فعال این گروه نیست.";
  }
  return { ok, reason, title: chat.title || chat.username || String(chat.id), type: chat.type, botStatus: member.status, botUsername: me.username || "" };
}
function requiredPermission(action: string): Permission | null {
  if (["save_destination", "delete_destination", "check_destination", "test_destination"].includes(action)) return "destinations.manage";
  if (["save_rule", "delete_rule"].includes(action)) return "rules.manage";
  if (["set_switch", "set_review_chat"].includes(action)) return "system.manage";
  return null;
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  try {
    const access = await authorizeProject(request, "queue.view", projectId);
    if (!access) return fail("Unauthorized", 401);
    await ensureDefaultDestination(projectId);
    const sql = db();
    const [destinations, rules, sources, deliveries, activity, projectRows] = await Promise.all([
      sql`
        SELECT d.id, d.name, d.kind, d.chat_id, d.enabled, d.is_default, d.hourly_limit, d.daily_limit,
               d.min_gap_minutes, d.window_start_hour, d.window_end_hour, d.timezone, d.allowed_days,
               d.last_status, d.last_error, d.last_checked_at, d.last_published_at,
               (SELECT COUNT(*)::int FROM article_deliveries x
                 WHERE x.project_id = ${projectId} AND x.destination_id = d.id AND x.status IN ('queued', 'sending', 'failed')) AS queued_count,
               (SELECT COUNT(*)::int FROM article_deliveries x
                 WHERE x.project_id = ${projectId} AND x.destination_id = d.id AND x.status = 'sent'
                   AND x.sent_at > NOW() - INTERVAL '24 hours') AS sent_24h
        FROM destinations d WHERE d.project_id = ${projectId} ORDER BY d.created_at ASC
      `,
      sql`
        SELECT r.id, r.name, r.mode, r.enabled, r.all_sources,
               COALESCE((SELECT json_agg(rs.source_id) FROM rule_sources rs WHERE rs.rule_id = r.id AND rs.project_id = ${projectId}), '[]'::json) AS source_ids,
               COALESCE((SELECT json_agg(rd.destination_id) FROM rule_destinations rd WHERE rd.rule_id = r.id AND rd.project_id = ${projectId}), '[]'::json) AS destination_ids
        FROM publish_rules r WHERE r.project_id = ${projectId} ORDER BY r.created_at ASC
      `,
      sql`SELECT id, name FROM news_sources WHERE project_id = ${projectId} AND archived_at IS NULL ORDER BY created_at ASC`,
      sql`
        SELECT del.article_id, del.status, del.origin, del.attempts, del.error_message,
               del.queued_at, del.sent_at, d.name AS destination_name,
               COALESCE(a.draft_title, a.source_title) AS title
        FROM article_deliveries del
        INNER JOIN destinations d ON d.id = del.destination_id AND d.project_id = del.project_id
        INNER JOIN articles a ON a.id = del.article_id AND a.project_id = del.project_id
        WHERE del.project_id = ${projectId}
        ORDER BY del.updated_at DESC LIMIT 30
      `,
      sql`SELECT id, actor_id::text AS actor_id, action, target, detail, created_at
          FROM activity_log WHERE project_id = ${projectId} ORDER BY created_at DESC LIMIT 30`,
      sql`SELECT status, last_tick_at, last_maintenance_at FROM workspace_projects WHERE id = ${projectId} LIMIT 1`
    ]);
    const settingRows = await sql`
      SELECT setting_key, value FROM project_settings
      WHERE project_id = ${projectId} AND setting_key IN ('review_chat_id', 'auto_publish_enabled', 'global_kill_switch')
    ` as unknown as Array<{ setting_key: string; value: unknown }>;
    const setting = (key: string): unknown => settingRows.find((row) => row.setting_key === key)?.value;
    const reviewValue = setting("review_chat_id");
    const reviewChatId = typeof reviewValue === "string" ? reviewValue : "";
    return Response.json({
      ok: true,
      me: { id: access.id, role: access.role, permissions: permissionsFor(access.role) },
      ownerId: config.telegramAdminId,
      admins: [], destinations, rules, sources, deliveries, activity,
      settings: {
        autoPublishEnabled: await readSwitch("auto_publish_enabled", false, projectId),
        killSwitch: await readSwitch("global_kill_switch", true, projectId),
        reviewChatId,
        projectStatus: (projectRows[0] as { status?: string } | undefined)?.status || "setup",
        lastTickAt: (projectRows[0] as { last_tick_at?: string | null } | undefined)?.last_tick_at || null,
        lastMaintenanceAt: (projectRows[0] as { last_maintenance_at?: string | null } | undefined)?.last_maintenance_at || null
      }
    }, { headers: NO_STORE });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown database error";
    console.error("Project control snapshot failed:", { projectId, detail });
    return Response.json({
      ok: false,
      code: "PROJECT_CONTROL_LOAD_FAILED",
      error: "بارگذاری مقصدها و قوانین پروژه انجام نشد. Migrationهای Workspace و Project Isolation را بررسی کن.",
      ...(process.env.NODE_ENV !== "production" ? { detail: detail.slice(0, 400) } : {})
    }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  let payload: Record<string, unknown>;
  try { payload = await request.json() as Record<string, unknown>; }
  catch { return fail("درخواست JSON معتبر نیست."); }
  const action = text(payload.action, 40);
  const permission = requiredPermission(action);
  if (!permission) return fail("عملیات ناشناخته است.");
  const access = await authorizeProject(request, permission, projectId);
  if (!access) return fail("دسترسی کافی برای این عملیات ندارید.", 403);
  const sql = db();

  try {
    if (action === "save_destination") {
      const id = text(payload.destinationId, 80) || newId();
      const name = text(payload.name, 100); const chatId = text(payload.chatId, 64);
      const hourly = optionalLimit(payload.hourlyLimit, 1_000); const daily = optionalLimit(payload.dailyLimit, 10_000);
      const gap = integer(payload.minGapMinutes ?? 0, 0, 1_440);
      const start = integer(payload.windowStartHour ?? 0, 0, 23); const end = integer(payload.windowEndHour ?? 24, 1, 24);
      const timezone = text(payload.timezone, 64) || "Asia/Tehran";
      const days = Array.isArray(payload.allowedDays) ? [...new Set(payload.allowedDays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))] : [];
      const enabled = flag(payload.enabled, true); const isDefaultRequested = flag(payload.isDefault, false);
      if (!name || !validChatId(chatId)) return fail("نام یا شناسه مقصد معتبر نیست.");
      if (hourly === undefined || daily === undefined || gap === null || start === null || end === null) return fail("مقادیر محدودیت انتشار معتبر نیستند.");
      if (!validTimezone(timezone)) return fail("منطقه زمانی معتبر نیست.");
      if (days.length === 0) return fail("حداقل یک روز مجاز انتخاب کن.");
      const existingDefault = await sql`SELECT id FROM destinations WHERE project_id = ${projectId} AND is_default = TRUE AND enabled = TRUE AND id <> ${id} LIMIT 1`;
      const isDefault = enabled && (isDefaultRequested || existingDefault.length === 0);
      const rows = await sql`
        INSERT INTO destinations (
          id, project_id, name, kind, chat_id, enabled, is_default, hourly_limit, daily_limit, min_gap_minutes,
          window_start_hour, window_end_hour, timezone, allowed_days, updated_at
        ) VALUES (
          ${id}, ${projectId}, ${name}, 'telegram', ${chatId}, ${enabled}, ${isDefault}, ${hourly}, ${daily}, ${gap},
          ${start}, ${end}, ${timezone}, ${JSON.stringify(days.sort())}::jsonb, NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name, chat_id = EXCLUDED.chat_id, enabled = EXCLUDED.enabled,
          is_default = EXCLUDED.is_default, hourly_limit = EXCLUDED.hourly_limit,
          daily_limit = EXCLUDED.daily_limit, min_gap_minutes = EXCLUDED.min_gap_minutes,
          window_start_hour = EXCLUDED.window_start_hour, window_end_hour = EXCLUDED.window_end_hour,
          timezone = EXCLUDED.timezone, allowed_days = EXCLUDED.allowed_days, updated_at = NOW()
        WHERE destinations.project_id = EXCLUDED.project_id
        RETURNING id
      `;
      if (!rows.length) return fail("شناسه مقصد به پروژه دیگری تعلق دارد.", 409);
      if (isDefault) await sql`UPDATE destinations SET is_default = FALSE WHERE project_id = ${projectId} AND id <> ${id}`;
      await logActivity(access.id, "destination.save", id, name, projectId);
      return Response.json({ ok: true, destinationId: id }, { headers: NO_STORE });
    }

    if (action === "delete_destination") {
      const id = text(payload.destinationId, 80);
      if (!id) return fail("شناسه مقصد معتبر نیست.");
      const pending = await sql`
        SELECT COUNT(*)::int AS total FROM article_deliveries
        WHERE project_id = ${projectId} AND destination_id = ${id}
      ` as unknown as Array<{ total: number }>;
      if (Number(pending[0]?.total || 0) > 0) return fail("برای حفظ تاریخچه، مقصدی که به آن خبر متصل شده حذف نمی‌شود. آن را غیرفعال کن.");
      const rows = await sql`DELETE FROM destinations WHERE id = ${id} AND project_id = ${projectId} RETURNING id`;
      if (!rows.length) return fail("مقصد پیدا نشد.", 404);
      await logActivity(access.id, "destination.delete", id, "", projectId);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "check_destination" || action === "test_destination") {
      const id = text(payload.destinationId, 80);
      const rows = await sql`SELECT id, name, chat_id FROM destinations WHERE id = ${id} AND project_id = ${projectId} LIMIT 1` as unknown as Array<{ id: string; name: string; chat_id: string }>;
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
          UPDATE destinations SET last_status = ${info.ok ? "ok" : "error"}, last_error = ${info.ok ? null : info.reason},
            last_checked_at = NOW(), updated_at = NOW()
          WHERE id = ${id} AND project_id = ${projectId}
        `;
        await logActivity(access.id, action === "test_destination" ? "destination.test" : "destination.check", id, info.ok ? "ok" : info.reason, projectId);
        return Response.json({ ok: true, result: info }, { headers: NO_STORE });
      } catch (error) {
        const reason = (error instanceof Error ? error.message : "Telegram check failed").slice(0, 500);
        await sql`UPDATE destinations SET last_status = 'error', last_error = ${reason}, last_checked_at = NOW(), updated_at = NOW() WHERE id = ${id} AND project_id = ${projectId}`;
        return fail(reason, 502);
      }
    }

    if (action === "save_rule") {
      const id = text(payload.ruleId, 80) || randomUUID();
      const name = text(payload.name, 100); const mode = text(payload.mode, 20);
      const enabled = flag(payload.enabled, true); const allSources = flag(payload.allSources, false);
      const sourceIds = allSources ? [] : stringList(payload.sourceIds, 80);
      const destinationIds = stringList(payload.destinationIds, 40);
      if (!name || !["review", "auto", "paused"].includes(mode) || destinationIds.length === 0 || (!allSources && sourceIds.length === 0)) {
        return fail("نام، حالت، منبع و مقصدهای Rule را بررسی کن.");
      }
      const sourceRows = await sql`
        SELECT COUNT(*)::int AS total FROM news_sources
        WHERE project_id = ${projectId} AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(sourceIds)}::jsonb))
          AND archived_at IS NULL
      ` as unknown as Array<{ total: number }>;
      const destinationRows = await sql`
        SELECT COUNT(*)::int AS total FROM destinations
        WHERE project_id = ${projectId} AND enabled = TRUE AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(destinationIds)}::jsonb))
      ` as unknown as Array<{ total: number }>;
      if (!allSources && Number(sourceRows[0]?.total || 0) !== sourceIds.length) return fail("یکی از منابع انتخاب‌شده به این پروژه تعلق ندارد.", 409);
      if (Number(destinationRows[0]?.total || 0) !== destinationIds.length) return fail("یکی از مقصدهای انتخاب‌شده به این پروژه تعلق ندارد یا غیرفعال است.", 409);

      const conflictingRule = await sql`SELECT id FROM publish_rules WHERE id = ${id} AND project_id <> ${projectId} LIMIT 1`;
      if (conflictingRule.length) return fail("این شناسه Rule به پروژه دیگری تعلق دارد.", 409);
      await sql.transaction((tx) => [
        tx`
          INSERT INTO publish_rules (id, project_id, name, mode, enabled, all_sources, updated_at)
          VALUES (${id}, ${projectId}, ${name}, ${mode}, ${enabled}, ${allSources}, NOW())
          ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, mode = EXCLUDED.mode,
            enabled = EXCLUDED.enabled, all_sources = EXCLUDED.all_sources, updated_at = NOW()
          WHERE publish_rules.project_id = EXCLUDED.project_id
        `,
        tx`DELETE FROM rule_sources WHERE rule_id = ${id} AND project_id = ${projectId}`,
        tx`DELETE FROM rule_destinations WHERE rule_id = ${id} AND project_id = ${projectId}`,
        tx`
          INSERT INTO rule_sources (rule_id, source_id, project_id)
          SELECT ${id}::text, s.value, ${projectId}
          FROM jsonb_array_elements_text(${JSON.stringify(sourceIds)}::jsonb) AS s(value)
          ON CONFLICT DO NOTHING
        `,
        tx`
          INSERT INTO rule_destinations (rule_id, destination_id, project_id)
          SELECT ${id}::text, d.value, ${projectId}
          FROM jsonb_array_elements_text(${JSON.stringify(destinationIds)}::jsonb) AS d(value)
          ON CONFLICT DO NOTHING
        `
      ]);
      const verify = await sql`SELECT id FROM publish_rules WHERE id = ${id} AND project_id = ${projectId} LIMIT 1`;
      if (!verify.length) return fail("این Rule به پروژه دیگری تعلق دارد.", 409);
      await logActivity(access.id, "rule.save", id, `${name} · ${mode}`, projectId);
      return Response.json({ ok: true, ruleId: id }, { headers: NO_STORE });
    }

    if (action === "delete_rule") {
      const id = text(payload.ruleId, 80);
      const rows = await sql`DELETE FROM publish_rules WHERE id = ${id} AND project_id = ${projectId} RETURNING id`;
      if (!rows.length) return fail("Rule پیدا نشد.", 404);
      await logActivity(access.id, "rule.delete", id, "", projectId);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "set_switch") {
      const key = text(payload.key, 40);
      if (!["global_kill_switch", "auto_publish_enabled"].includes(key) || typeof payload.value !== "boolean") return fail("تنظیم درخواستی معتبر نیست.");
      if (key === "auto_publish_enabled" && payload.value === true && await readSwitch("global_kill_switch", true, projectId)) {
        return fail("برای فعال کردن انتشار خودکار، ابتدا Kill Switch را خاموش کن.", 409);
      }
      await sql`
        INSERT INTO project_settings (project_id, setting_key, value, updated_at)
        VALUES (${projectId}, ${key}, ${JSON.stringify(payload.value)}::jsonb, NOW())
        ON CONFLICT (project_id, setting_key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `;
      await logActivity(access.id, "system.switch", key, String(payload.value), projectId);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "set_review_chat") {
      const chatId = text(payload.reviewChatId, 64);
      if (!validChatId(chatId)) return fail("شناسه چت بازبینی معتبر نیست. از شناسه عددی یا @username استفاده کن.");
      try {
        const inspected = await inspectChat(chatId);
        if (!inspected.ok) return fail(inspected.reason || "ربات به چت بازبینی دسترسی لازم ندارد.", 409);
      } catch (error) {
        return fail(error instanceof Error ? error.message : "بررسی دسترسی ربات به چت ناموفق بود.", 502);
      }
      await sql`
        INSERT INTO project_settings (project_id, setting_key, value, updated_at)
        VALUES (${projectId}, 'review_chat_id', ${JSON.stringify(chatId)}::jsonb, NOW())
        ON CONFLICT (project_id, setting_key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `;
      await logActivity(access.id, "project.review_chat", chatId, "Review destination updated", projectId);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    return fail("عملیات ناشناخته است.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Project control action failed";
    console.error("Project control action failed:", message);
    return fail(message.slice(0, 600), 500);
  }
}
