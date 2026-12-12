import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getAdmin, hasPermission, logActivity } from "@/lib/access";
import { verifyTelegramInitData } from "@/lib/telegram-webapp-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE });
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function authorize(request: Request) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return null;
  const admin = await getAdmin(userId);
  return admin && hasPermission(admin.role, "prompts.manage") ? admin : null;
}

export async function GET(request: Request) {
  const admin = await authorize(request);
  if (!admin) return fail("Unauthorized", 401);
  try {
    const sql = db();
    const [rules, projects] = await Promise.all([
      sql`
        SELECT r.id, r.name, r.description, r.content, r.auto_attach, r.enabled, r.sort_order, r.updated_at,
               (SELECT COUNT(*)::int FROM project_prompt_rules l WHERE l.rule_id = r.id AND l.enabled = TRUE) AS linked_count,
               (SELECT COUNT(*)::int FROM project_prompt_rules l WHERE l.rule_id = r.id AND l.enabled = FALSE) AS disabled_count
        FROM prompt_rules r
        WHERE r.scope = 'global'
        ORDER BY r.auto_attach DESC, r.sort_order ASC, r.created_at ASC
      `,
      sql`SELECT COUNT(*)::int AS total FROM workspace_projects WHERE status <> 'archived'`
    ]);
    return Response.json({
      ok: true,
      rules,
      projectCount: Number((projects[0] as { total?: number } | undefined)?.total || 0)
    }, { headers: NO_STORE });
  } catch (error) {
    console.error("Prompt rules load failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری قوانین پرامپت انجام نشد. Migration مربوط به قوانین پرامپت را بررسی کن.", 500);
  }
}

export async function POST(request: Request) {
  const admin = await authorize(request);
  if (!admin) return fail("Unauthorized", 401);

  let payload: Record<string, unknown>;
  try { payload = await request.json() as Record<string, unknown>; }
  catch { return fail("درخواست JSON معتبر نیست."); }

  const action = text(payload.action, 20);
  const sql = db();

  try {
    if (action === "save") {
      const id = text(payload.ruleId, 80) || randomUUID();
      const name = text(payload.name, 100);
      const description = text(payload.description, 300);
      const content = text(payload.content, 4000);
      const sortOrder = payload.sortOrder === undefined || payload.sortOrder === "" ? 100 : Number(payload.sortOrder);
      const autoAttach = payload.autoAttach === true;
      const enabled = payload.enabled !== false;
      if (!name || !content || !Number.isInteger(sortOrder) || sortOrder < 1 || sortOrder > 1000) {
        return fail("نام، متن یا اولویت قانون معتبر نیست.");
      }
      const rows = await sql`
        INSERT INTO prompt_rules (id, scope, project_id, name, description, content, auto_attach, enabled, sort_order, created_by, updated_at)
        VALUES (${id}, 'global', NULL, ${name}, ${description}, ${content}, ${autoAttach}, ${enabled}, ${sortOrder}, ${admin.id}, NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name, description = EXCLUDED.description, content = EXCLUDED.content,
          auto_attach = EXCLUDED.auto_attach, enabled = EXCLUDED.enabled,
          sort_order = EXCLUDED.sort_order, updated_at = NOW()
        WHERE prompt_rules.scope = 'global'
        RETURNING id
      `;
      if (!rows.length) return fail("این شناسه به یک قانون اختصاصی پروژه تعلق دارد.", 409);
      await logActivity(admin.id, "prompt.save", id, name);
      return Response.json({ ok: true, ruleId: id }, { headers: NO_STORE });
    }

    if (action === "delete") {
      const id = text(payload.ruleId, 80);
      if (!id) return fail("شناسه قانون معتبر نیست.");
      const rows = await sql`DELETE FROM prompt_rules WHERE id = ${id} AND scope = 'global' RETURNING id`;
      if (!rows.length) return fail("قانون پیدا نشد.", 404);
      await logActivity(admin.id, "prompt.delete", id, "");
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    return fail("عملیات ناشناخته است.");
  } catch (error) {
    console.error("Prompt rules action failed:", error instanceof Error ? error.message : error);
    return fail("اجرای عملیات انجام نشد.", 500);
  }
}