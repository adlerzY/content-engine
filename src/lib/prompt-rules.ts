import { db } from "@/lib/db";

export type RuleTier = "core" | "library" | "project";

export type EffectiveRule = {
  id: string;
  name: string;
  content: string;
  tier: RuleTier;
};

type RuleRow = {
  id: string;
  scope: string;
  auto_attach: boolean;
  name: string;
  content: string;
  link_enabled: boolean | null;
  link_sources: unknown;
};

function idList(value: unknown): string[] {
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value) as unknown; } catch { parsed = []; }
  }
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
}

function cleanVar(value: string): string {
  return value.replace(/[\r\n{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}

function render(content: string, vars: Record<string, string>): string {
  return content.replace(/\{\{\s*(project_name|source_name)\s*\}\}/g, (_match, key: string) => vars[key] ?? "");
}

export async function resolvePromptContext(
  projectId: string,
  sourceId: string | null = null
): Promise<{ rules: EffectiveRule[]; text: string }> {
  const sql = db();
  const sourceQuery = sourceId
    ? (sql`SELECT name FROM news_sources WHERE id = ${sourceId} AND project_id = ${projectId} LIMIT 1` as unknown as Promise<Array<{ name: string }>>)
    : Promise.resolve([] as Array<{ name: string }>);

  const [rows, projectRows, sourceRows] = await Promise.all([
    sql`
      SELECT r.id, r.scope, r.auto_attach, r.name, r.content,
             l.enabled AS link_enabled, l.source_ids AS link_sources
      FROM prompt_rules r
      LEFT JOIN project_prompt_rules l ON l.rule_id = r.id AND l.project_id = ${projectId}
      WHERE r.enabled = TRUE
        AND (
          (r.scope = 'global' AND (r.auto_attach = TRUE OR l.rule_id IS NOT NULL))
          OR (r.scope = 'project' AND r.project_id = ${projectId} AND l.rule_id IS NOT NULL)
        )
      ORDER BY CASE WHEN r.scope = 'project' THEN 2 WHEN r.auto_attach THEN 0 ELSE 1 END,
               COALESCE(l.priority, r.sort_order) ASC, r.created_at ASC
    ` as unknown as Promise<RuleRow[]>,
    sql`SELECT name FROM workspace_projects WHERE id = ${projectId} LIMIT 1` as unknown as Promise<Array<{ name: string }>>,
    sourceQuery
  ]);

  const vars = {
    project_name: cleanVar(projectRows[0]?.name || projectId),
    source_name: cleanVar(sourceRows[0]?.name || "")
  };

  const rules: EffectiveRule[] = rows
    .filter((row) => {
      if (row.link_enabled === false) return false;
      const restricted = idList(row.link_sources);
      if (restricted.length === 0) return true;
      return sourceId !== null && restricted.includes(sourceId);
    })
    .map((row) => ({
      id: row.id,
      name: row.name,
      content: render(row.content, vars).trim(),
      tier: row.scope === "project" ? "project" : row.auto_attach ? "core" : "library"
    }));

  const text = rules.map((rule, index) => `${index + 1}. ${rule.content}`).join("\n\n");
  return { rules, text };
}

export async function requireAiForPublish(projectId: string): Promise<boolean> {
  const rows = await db()`
    SELECT value FROM project_settings
    WHERE project_id = ${projectId} AND setting_key = 'require_ai_for_publish' LIMIT 1
  ` as unknown as Array<{ value: unknown }>;
  if (!rows[0]) return true;
  return !(rows[0].value === false || rows[0].value === "false");
}