import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { authorizeProject } from "@/lib/workspaces";
import { hasPermission, logActivity } from "@/lib/access";
import { previewPrompt, testPrompt } from "@/lib/ai";
import { requireAiForPublish } from "@/lib/prompt-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

const NO_STORE = { "Cache-Control": "no-store" };

type RuleRow = {
  id: string;
  scope: string;
  name: string;
  description: string;
  content: string;
  auto_attach: boolean;
  linked: boolean;
  link_enabled: boolean | null;
  priority: number | string;
  source_ids: unknown;
};

type ForkRow = {
  name: string;
  description: string;
  content: string;
  sort_order: number | string;
  auto_attach: boolean;
  link_enabled: boolean | null;
  link_priority: number | string | null;
  link_sources: unknown;
};

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE });
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function priorityValue(value: unknown): number | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 1000 ? parsed : undefined;
}

function idList(value: unknown): string[] {
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value) as unknown; } catch { parsed = []; }
  }
  if (!Array.isArray(parsed)) return [];
  return [...new Set(parsed.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 80))].slice(0, 100);
}

async function findRule(projectId: string, ruleId: string) {
  if (!ruleId) return null;
  const rows = await db()`
    SELECT id, scope, auto_attach, enabled
    FROM prompt_rules
    WHERE id = ${ruleId} AND (scope = 'global' OR project_id = ${projectId})
    LIMIT 1
  ` as unknown as Array<{ id: string; scope: string; auto_attach: boolean; enabled: boolean }>;
  return rows[0] || null;
}

async function validSources(projectId: string, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const rows = await db()`
    SELECT COUNT(*)::int AS total FROM news_sources
    WHERE project_id = ${projectId} AND archived_at IS NULL
      AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
  ` as unknown as Array<{ total: number }>;
  return Number(rows[0]?.total || 0) === ids.length;
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  try {
    const access = await authorizeProject(request, "queue.view", projectId);
    if (!access) return fail("Unauthorized", 401);
    const canManage = hasPermission(access.role, "prompts.manage");
    const sql = db();
    const [ruleRows, sources, requireAi] = await Promise.all([
      sql`
        SELECT r.id, r.scope, r.name, r.description, r.content, r.auto_attach,
               l.rule_id IS NOT NULL AS linked,
               l.enabled AS link_enabled,
               COALESCE(l.priority, r.sort_order) AS priority,
               COALESCE(l.source_ids, '[]'::jsonb) AS source_ids
        FROM prompt_rules r
        LEFT JOIN project_prompt_rules l ON l.rule_id = r.id AND l.project_id = ${projectId}
        WHERE (r.scope = 'global' AND r.enabled = TRUE)
           OR (r.scope = 'project' AND r.project_id = ${projectId})
        ORDER BY CASE WHEN r.scope = 'project' THEN 2 WHEN r.auto_attach THEN 0 ELSE 1 END,
                 COALESCE(l.priority, r.sort_order) ASC, r.created_at ASC
      `,
      sql`SELECT id, name FROM news_sources WHERE project_id = ${projectId} AND archived_at IS NULL ORDER BY created_at ASC`,
      requireAiForPublish(projectId)
    ]);

    const rules = (ruleRows as unknown as RuleRow[]).map((row) => ({
      id: row.id,
      scope: row.scope,
      tier: row.scope === "project" ? "project" : row.auto_attach ? "core" : "library",
      name: row.name,
      description: row.description,
      content: canManage ? row.content : "",
      auto_attach: row.auto_attach,
      linked: row.linked,
      link_enabled: row.link_enabled !== false,
      priority: Number(row.priority),
      source_ids: idList(row.source_ids)
    }));

    return Response.json({ ok: true, rules, sources, settings: { requireAi }, canManage }, { headers: NO_STORE });
  } catch (error) {
    console.error("Project prompt rules load failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری قوانین پرامپت پروژه انجام نشد. Migration مربوط به قوانین پرامپت را بررسی کن.", 500);
  }
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const access = await authorizeProject(request, "prompts.manage", projectId);
  if (!access) return fail("برای مدیریت قوانین پرامپت این پروژه دسترسی نداری.", 403);

  let payload: Record<string, unknown>;
  try { payload = await request.json() as Record<string, unknown>; }
  catch { return fail("درخواست JSON معتبر نیست."); }

  const action = text(payload.action, 30);
  const sql = db();

  try {
    if (action === "attach" || action === "toggle") {
      const ruleId = text(payload.ruleId, 80);
      const rule = await findRule(projectId, ruleId);
      if (!rule || (rule.scope === "global" && !rule.enabled)) return fail("قانون پیدا نشد.", 404);
      if (action === "attach" && rule.scope !== "global") return fail("قانون اختصاصی نیازی به اتصال ندارد.");
      if (action === "toggle" && typeof payload.enabled !== "boolean") return fail("وضعیت درخواستی معتبر نیست.");
      const enabled = action === "attach" ? true : payload.enabled === true;
      await sql`
        INSERT INTO project_prompt_rules (project_id, rule_id, enabled, updated_at)
        VALUES (${projectId}, ${ruleId}, ${enabled}, NOW())
        ON CONFLICT (project_id, rule_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()
      `;
      await logActivity(access.id, `prompt.${action}`, ruleId, String(enabled), projectId);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "detach") {
      const ruleId = text(payload.ruleId, 80);
      const rule = await findRule(projectId, ruleId);
      if (!rule || rule.scope !== "global") return fail("قانون پیدا نشد.", 404);
      await sql`DELETE FROM project_prompt_rules WHERE project_id = ${projectId} AND rule_id = ${ruleId}`;
      await logActivity(access.id, "prompt.detach", ruleId, "", projectId);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "update_link") {
      const ruleId = text(payload.ruleId, 80);
      const priority = priorityValue(payload.priority);
      const ids = idList(payload.sourceIds);
      if (priority === undefined) return fail("اولویت باید عددی بین ۱ تا ۱۰۰۰ باشد.");
      const rule = await findRule(projectId, ruleId);
      if (!rule || (rule.scope === "global" && !rule.enabled)) return fail("قانون پیدا نشد.", 404);
      if (!(await validSources(projectId, ids))) return fail("یکی از منابع انتخاب‌شده به این پروژه تعلق ندارد.", 409);
      await sql`
        INSERT INTO project_prompt_rules (project_id, rule_id, enabled, priority, source_ids, updated_at)
        VALUES (${projectId}, ${ruleId}, TRUE, ${priority}, ${JSON.stringify(ids)}::jsonb, NOW())
        ON CONFLICT (project_id, rule_id) DO UPDATE SET
          priority = EXCLUDED.priority, source_ids = EXCLUDED.source_ids, updated_at = NOW()
      `;
      await logActivity(access.id, "prompt.update_link", ruleId, "", projectId);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "fork_rule") {
      const ruleId = text(payload.ruleId, 80);
      const rows = await sql`
        SELECT r.name, r.description, r.content, r.sort_order, r.auto_attach,
               l.enabled AS link_enabled, l.priority AS link_priority, l.source_ids AS link_sources
        FROM prompt_rules r
        LEFT JOIN project_prompt_rules l ON l.rule_id = r.id AND l.project_id = ${projectId}
        WHERE r.id = ${ruleId} AND r.scope = 'global' AND r.enabled = TRUE
        LIMIT 1
      ` as unknown as ForkRow[];
      const source = rows[0];
      if (!source) return fail("قانون پیدا نشد.", 404);

      const id = randomUUID();
      const sortOrder = Number(source.sort_order) || 100;
      const priority = source.link_priority === null || source.link_priority === undefined
        ? sortOrder
        : Number(source.link_priority) || sortOrder;
      const enabled = source.link_enabled !== false;
      const ids = idList(source.link_sources);
      const copyName = `${source.name} (اختصاصی)`.slice(0, 100);

      await sql.transaction((tx) => [
        tx`
          INSERT INTO prompt_rules (id, scope, project_id, name, description, content, auto_attach, enabled, sort_order, created_by)
          VALUES (${id}, 'project', ${projectId}, ${copyName}, ${source.description}, ${source.content}, FALSE, TRUE, ${sortOrder}, ${access.id})
        `,
        tx`
          INSERT INTO project_prompt_rules (project_id, rule_id, enabled, priority, source_ids)
          VALUES (${projectId}, ${id}, ${enabled}, ${priority}, ${JSON.stringify(ids)}::jsonb)
        `,
        source.auto_attach
          ? tx`
              INSERT INTO project_prompt_rules (project_id, rule_id, enabled, updated_at)
              VALUES (${projectId}, ${ruleId}, FALSE, NOW())
              ON CONFLICT (project_id, rule_id) DO UPDATE SET enabled = FALSE, updated_at = NOW()
            `
          : tx`DELETE FROM project_prompt_rules WHERE project_id = ${projectId} AND rule_id = ${ruleId}`
      ]);
      await logActivity(access.id, "prompt.fork_rule", id, source.name, projectId);
      return Response.json({ ok: true, ruleId: id }, { headers: NO_STORE });
    }

    if (action === "save_rule") {
      const ruleId = text(payload.ruleId, 80);
      const name = text(payload.name, 100);
      const description = text(payload.description, 300);
      const content = text(payload.content, 4000);
      const priority = priorityValue(payload.priority);
      const ids = idList(payload.sourceIds);
      if (!name || !content || priority === undefined) return fail("نام، متن یا اولویت قانون معتبر نیست.");
      if (!(await validSources(projectId, ids))) return fail("یکی از منابع انتخاب‌شده به این پروژه تعلق ندارد.", 409);

      if (ruleId) {
        const existing = await findRule(projectId, ruleId);
        if (!existing || existing.scope !== "project") return fail("قانون اختصاصی پیدا نشد.", 404);
        await sql.transaction((tx) => [
          tx`
            UPDATE prompt_rules
            SET name = ${name}, description = ${description}, content = ${content},
                sort_order = ${priority ?? 100}, updated_at = NOW()
            WHERE id = ${ruleId} AND scope = 'project' AND project_id = ${projectId}
          `,
          tx`
            INSERT INTO project_prompt_rules (project_id, rule_id, enabled, priority, source_ids, updated_at)
            VALUES (${projectId}, ${ruleId}, TRUE, ${priority}, ${JSON.stringify(ids)}::jsonb, NOW())
            ON CONFLICT (project_id, rule_id) DO UPDATE SET
              priority = EXCLUDED.priority, source_ids = EXCLUDED.source_ids, updated_at = NOW()
          `
        ]);
        await logActivity(access.id, "prompt.save_rule", ruleId, name, projectId);
        return Response.json({ ok: true, ruleId }, { headers: NO_STORE });
      }

      const id = randomUUID();
      await sql.transaction((tx) => [
        tx`
          INSERT INTO prompt_rules (id, scope, project_id, name, description, content, auto_attach, enabled, sort_order, created_by)
          VALUES (${id}, 'project', ${projectId}, ${name}, ${description}, ${content}, FALSE, TRUE, ${priority ?? 100}, ${access.id})
        `,
        tx`
          INSERT INTO project_prompt_rules (project_id, rule_id, enabled, priority, source_ids)
          VALUES (${projectId}, ${id}, TRUE, ${priority}, ${JSON.stringify(ids)}::jsonb)
        `
      ]);
      await logActivity(access.id, "prompt.save_rule", id, name, projectId);
      return Response.json({ ok: true, ruleId: id }, { headers: NO_STORE });
    }

    if (action === "delete_rule") {
      const ruleId = text(payload.ruleId, 80);
      const rows = await sql`
        DELETE FROM prompt_rules WHERE id = ${ruleId} AND scope = 'project' AND project_id = ${projectId} RETURNING id
      `;
      if (!rows.length) return fail("قانون اختصاصی پیدا نشد.", 404);
      await logActivity(access.id, "prompt.delete_rule", ruleId, "", projectId);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "set_require_ai") {
      if (typeof payload.value !== "boolean") return fail("مقدار تنظیم معتبر نیست.");
      await sql`
        INSERT INTO project_settings (project_id, setting_key, value, updated_at)
        VALUES (${projectId}, 'require_ai_for_publish', ${JSON.stringify(payload.value)}::jsonb, NOW())
        ON CONFLICT (project_id, setting_key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `;
      await logActivity(access.id, "prompt.require_ai", "require_ai_for_publish", String(payload.value), projectId);
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "preview" || action === "test") {
      const sourceId = text(payload.sourceId, 80) || null;
      if (sourceId && !(await validSources(projectId, [sourceId]))) return fail("منبع انتخاب‌شده به این پروژه تعلق ندارد.", 409);
      const input = {
        title: text(payload.sampleTitle, 300) || "Example game studio announces a new release date",
        excerpt: text(payload.sampleExcerpt, 2500) || "The studio said the game will launch on PC later this year. It did not provide an exact date in the announcement.",
        link: "https://example.com/news"
      };
      if (action === "preview") {
        const result = await previewPrompt(input, projectId, sourceId);
        return Response.json({ ok: true, prompt: result.prompt, ruleIds: result.ruleIds }, { headers: NO_STORE });
      }
      const result = await testPrompt(input, projectId, sourceId);
      return Response.json({ ok: true, ...result }, { headers: NO_STORE });
    }

    return fail("عملیات ناشناخته است.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Prompt rules action failed";
    console.error("Project prompt rules action failed:", message);
    return fail(message.slice(0, 600), 400);
  }
}