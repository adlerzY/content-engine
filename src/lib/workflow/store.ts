import { randomUUID, createHash } from "node:crypto";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/access";
import { decryptSecret, encryptSecret, encryptionReady } from "@/lib/secret-box";
import { ensureWorkflowSchema } from "@/lib/workflow/schema";
import { sanitizeRuntime } from "@/lib/workflow/node-config";
import { getHandler } from "@/lib/workflow/registry";
import { hasErrors, validateGraph, type ValidationRefs } from "@/lib/workflow/validate";
import { asObject } from "@/lib/workflow/util";
import { settleSource } from "./outputs";
import { findOwnershipConflicts, ownershipMessage } from "@/lib/workflow/ownership";
import { WorkflowError, type Branch, type Cfg, type FlatEdge, type FlatGraph, type FlatNode, type Issue } from "@/lib/workflow/types";

type Row = Record<string, unknown>;

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const MAX_CONNECTIONS = 40;

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function graphHash(graph: FlatGraph): string {
  const nodes = [...graph.nodes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((node) => ({ id: node.id, kind: node.kind, refId: node.refId, connectionId: node.connectionId, config: node.config, runtime: node.runtime }));
  const edges = [...graph.edges].sort((a, b) => a.id.localeCompare(b.id)).map((edge) => [edge.from, edge.to, edge.branch]);
  const targets = nodes.filter((node) => node.kind === "destination");
  const mixed = targets.some((node) => node.config.mode === "review") && targets.some((node) => node.config.mode !== "review");
  const policy = mixed && graph.deliveryPolicy ? { deliveryPolicy: graph.deliveryPolicy } : {};
  return createHash("sha256").update(stable({ nodes, edges, ...policy })).digest("hex");
}

function asGraph(value: unknown): FlatGraph {
  const parsed = asObject(value) as unknown as FlatGraph;
  if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) throw new WorkflowError("Snapshot نسخه معتبر نیست.", 500);
  // A legacy mixed workflow used a single human gate. Keep it until republished.
  if (!parsed.deliveryPolicy && parsed.nodes.some((node) => node.kind === "destination" && node.config.mode === "review")) {
    return { ...parsed, nodes: parsed.nodes.map((node) => node.kind === "destination"
      ? { ...node, config: { ...node.config, mode: "review" } } : node) };
  }
  return parsed;
}

export async function getVersionGraph(projectId: string, versionId: string): Promise<FlatGraph | null> {
  const rows = await db()`
    SELECT snapshot FROM graph_versions WHERE id = ${versionId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  return rows[0] ? asGraph(rows[0].snapshot) : null;
}

export async function loadDraftGraph(
  projectId: string,
  connectionId: string,
  mode: "draft" | "pin",
  visited: ReadonlySet<string> = new Set()
): Promise<FlatGraph> {
  if (visited.has(connectionId)) throw new WorkflowError("ارتباط حلقه‌ای بین Connectionها شناسایی شد.", 409);
  const trail = new Set(visited);
  trail.add(connectionId);
  const sql = db();

  const [connRows, nodeRows, edgeRows, linkRows] = await Promise.all([
    sql`SELECT id, name FROM graph_connections WHERE id = ${connectionId} AND project_id = ${projectId} LIMIT 1`,
    sql`
      SELECT n.id, n.component_id, n.config AS node_config, n.position, c.kind, c.name, c.ref_id,
        CASE WHEN c.kind = 'jev' AND c.config->>'agentComponentId' <> ''
          THEN c.config || jsonb_build_object('agentProfileId', COALESCE(NULLIF(agent.ref_id, ''), agent.config->>'profileId'))
          ELSE c.config END AS comp_config
      FROM graph_nodes n INNER JOIN graph_components c ON c.id = n.component_id AND c.project_id = n.project_id
      LEFT JOIN graph_components agent ON c.kind = 'jev' AND agent.project_id = n.project_id
        AND agent.id = c.config->>'agentComponentId' AND agent.kind = 'ai_agent'
      WHERE n.connection_id = ${connectionId} AND n.project_id = ${projectId}
      ORDER BY n.position ASC, n.created_at ASC
    `,
    sql`SELECT id, from_node, to_node, branch FROM graph_edges WHERE connection_id = ${connectionId} AND project_id = ${projectId}`,
    sql`SELECT id, from_node_id, to_connection_id FROM graph_links WHERE from_connection_id = ${connectionId} AND project_id = ${projectId}`
  ]) as unknown as Row[][];

  const connection = connRows[0];
  if (!connection) throw new WorkflowError("Connection پیدا نشد.", 404);
  const connectionName = String(connection.name);

  const nodeMap = new Map<string, FlatNode>();
  for (const row of nodeRows) {
    const { runtime, ...rest } = asObject(row.node_config);
    nodeMap.set(String(row.id), {
      id: String(row.id),
      connectionId,
      connectionName,
      componentId: String(row.component_id),
      kind: String(row.kind),
      name: String(row.name),
      refId: row.ref_id ? String(row.ref_id) : null,
      position: Number(row.position) || 0,
      config: { ...asObject(row.comp_config), ...rest },
      runtime: sanitizeRuntime(runtime)
    });
  }

  const edgeMap = new Map<string, FlatEdge>();
  for (const row of edgeRows) {
    const branch = ["pass", "fail"].includes(String(row.branch)) ? String(row.branch) as Branch : "always";
    edgeMap.set(String(row.id), { id: String(row.id), from: String(row.from_node), to: String(row.to_node), branch, link: false });
  }

  for (const link of linkRows) {
    const targetId = String(link.to_connection_id);
    let target: FlatGraph;
    if (mode === "draft") {
      target = await loadDraftGraph(projectId, targetId, "draft", trail);
    } else {
      const published = await sql`
        SELECT name, published_version_id FROM graph_connections WHERE id = ${targetId} AND project_id = ${projectId} LIMIT 1
      ` as unknown as Row[];
      const versionId = published[0]?.published_version_id ? String(published[0].published_version_id) : "";
      if (!versionId) throw new WorkflowError(`Connection لینک‌شده «${String(published[0]?.name || targetId)}» هنوز منتشر نشده است.`, 409);
      const snapshot = await getVersionGraph(projectId, versionId);
      if (!snapshot) throw new WorkflowError("نسخه Connection لینک‌شده پیدا نشد.", 409);
      target = snapshot;
    }
    const hasIncoming = new Set(target.edges.map((edge) => edge.to));
    const entries = target.nodes.filter((node) => node.kind === "source" && !hasIncoming.has(node.id));
    if (entries.length === 0) throw new WorkflowError("Connection لینک‌شده نقطه‌ی ورود (منبع) ندارد.", 409);
    for (const node of target.nodes) nodeMap.set(node.id, node);
    for (const edge of target.edges) edgeMap.set(edge.id, edge);
    const fromNode = nodeMap.get(String(link.from_node_id));
    const branching = Boolean(fromNode && getHandler(fromNode.kind)?.branching);
    for (const entry of entries) {
      const id = `link:${String(link.id)}:${entry.id}`;
      edgeMap.set(id, { id, from: String(link.from_node_id), to: entry.id, branch: branching ? "pass" : "always", link: true });
    }
  }

  return { deliveryPolicy: "per_destination", rootConnectionId: connectionId, nodes: [...nodeMap.values()], edges: [...edgeMap.values()] };
}

export async function buildRefs(projectId: string): Promise<ValidationRefs> {
  const sql = db();
  const [sources, destinations, profiles, variables] = await Promise.all([
    sql`SELECT id, enabled, archived_at FROM news_sources WHERE project_id = ${projectId}`,
    sql`SELECT id, enabled FROM destinations WHERE project_id = ${projectId}`,
    sql`SELECT p.id, (p.enabled AND c.enabled) AS enabled FROM ai_profiles p INNER JOIN ai_connections c ON c.id = p.connection_id WHERE p.project_id = ${projectId}`,
    sql`SELECT name, is_secret FROM graph_variables WHERE project_id = ${projectId}`
  ]) as unknown as Row[][];
  return {
    sources: new Map(sources.map((row) => [String(row.id), { enabled: Boolean(row.enabled), archived: Boolean(row.archived_at) }] as [string, { enabled: boolean; archived: boolean }])),
    destinations: new Map(destinations.map((row) => [String(row.id), { enabled: Boolean(row.enabled) }] as [string, { enabled: boolean }])),
    profiles: new Map(profiles.map((row) => [String(row.id), { enabled: Boolean(row.enabled) }] as [string, { enabled: boolean }])),
    varNames: new Set(variables.filter((row) => !row.is_secret).map((row) => String(row.name))),
    secretNames: new Set(variables.filter((row) => row.is_secret).map((row) => String(row.name)))
  };
}

async function crossChecks(projectId: string, connectionId: string, graph: FlatGraph): Promise<Issue[]> {
  const sourceIds = graph.nodes.filter((node) => node.kind === "source" && node.connectionId === connectionId && node.refId).map((node) => node.refId as string);
  if (sourceIds.length === 0) return [];
  const rows = await db()`
    SELECT c.name FROM graph_connections c
    INNER JOIN graph_versions v ON v.id = c.published_version_id
    WHERE c.project_id = ${projectId} AND c.enabled = TRUE AND c.id <> ${connectionId}
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(v.snapshot->'nodes') n
        WHERE n->>'kind' = 'source' AND n->>'connectionId' = c.id
          AND n->>'refId' IN (SELECT jsonb_array_elements_text(${JSON.stringify(sourceIds)}::jsonb))
      )
  ` as unknown as Row[];
  return rows.map((row) => ({
    level: "warn" as const,
    code: "shared_source",
    message: `Connection «${String(row.name)}» نیز با همین منبع منتشر شده است؛ دریافت بین مسیرها مشترک است و هر مسیر جدا اجرا می‌شود.`
  }));
}

export async function inspectConnection(projectId: string, connectionId: string): Promise<{ issues: Issue[]; graph: FlatGraph | null }> {
  await ensureWorkflowSchema();
  let graph: FlatGraph;
  try {
    graph = await loadDraftGraph(projectId, connectionId, "draft");
  } catch (error) {
    if (error instanceof WorkflowError && error.status === 404) throw error;
    return { issues: [{ level: "error", code: "load", message: error instanceof Error ? error.message : "بارگذاری گراف ناموفق بود." }], graph: null };
  }
  const refs = await buildRefs(projectId);
  const issues = validateGraph(graph, refs);
  issues.push(...(await crossChecks(projectId, connectionId, graph)));
  return { issues, graph };
}

export async function connectionStatus(projectId: string, connectionId: string) {
  await ensureWorkflowSchema();
  const sql = db();
  const rows = await sql`
    SELECT id, name, enabled, published_version_id FROM graph_connections WHERE id = ${connectionId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  const connection = rows[0];
  if (!connection) throw new WorkflowError("Connection پیدا نشد.", 404);
  const inspection = await inspectConnection(projectId, connectionId);

  let published: Row | null = null;
  let dirty = true;
  if (connection.published_version_id) {
    const versionRows = await sql`
      SELECT id, version, note, hash, created_at FROM graph_versions WHERE id = ${String(connection.published_version_id)} LIMIT 1
    ` as unknown as Row[];
    published = versionRows[0] || null;
    if (published) {
      try {
        dirty = graphHash(await loadDraftGraph(projectId, connectionId, "pin")) !== String(published.hash);
      } catch {
        dirty = true;
      }
    }
  }

  const counts = await sql`
    SELECT status, COUNT(*)::int AS total FROM graph_runs
    WHERE project_id = ${projectId} AND connection_id = ${connectionId} AND created_at > NOW() - INTERVAL '24 hours'
    GROUP BY status
  ` as unknown as Row[];

  return {
    connection: { id: String(connection.id), name: String(connection.name), enabled: Boolean(connection.enabled) },
    issues: inspection.issues,
    published: published ? { id: String(published.id), version: Number(published.version), note: String(published.note), created_at: published.created_at } : null,
    dirty,
    counts: Object.fromEntries(counts.map((row) => [String(row.status), Number(row.total)]))
  };
}

export async function publishConnection(projectId: string, connectionId: string, actorId: number, note: string) {
  await ensureWorkflowSchema();
  const sql = db();
  const graph = await loadDraftGraph(projectId, connectionId, "pin");
  const refs = await buildRefs(projectId);
  const issues = validateGraph(graph, refs);
  if (hasErrors(issues)) {
    const first = issues.find((issue) => issue.level === "error");
    throw new WorkflowError(`انتشار ممکن نیست: ${first?.message || "گراف نامعتبر است."}`, 422, issues);
  }
  const ownConflicts = await findOwnershipConflicts(
    projectId,
    connectionId,
    graph.nodes.filter((node) => node.kind === "source" && node.connectionId === connectionId && node.refId).map((node) => node.refId as string),
    graph.nodes.filter((node) => node.kind === "destination" && node.refId).map((node) => node.refId as string)
  );
  if (ownConflicts.length) throw new WorkflowError(ownershipMessage(ownConflicts), 409);
  const hash = graphHash(graph);
  const current = await sql`
    SELECT v.hash FROM graph_connections c INNER JOIN graph_versions v ON v.id = c.published_version_id
    WHERE c.id = ${connectionId} AND c.project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  if (current[0] && String(current[0].hash) === hash) throw new WorkflowError("تغییری نسبت به نسخه منتشرشده وجود ندارد.", 409);

  const versionId = randomUUID();
  await sql.transaction((tx) => [
    tx`
      INSERT INTO graph_versions (id, project_id, connection_id, version, note, hash, snapshot, created_by)
      VALUES (
        ${versionId}, ${projectId}, ${connectionId},
        COALESCE((SELECT MAX(version) FROM graph_versions WHERE connection_id = ${connectionId}), 0) + 1,
        ${note.slice(0, 300)}, ${hash}, ${JSON.stringify(graph)}::jsonb, ${actorId}
      )
    `,
    tx`UPDATE graph_connections SET published_version_id = ${versionId}, updated_at = NOW() WHERE id = ${connectionId} AND project_id = ${projectId}`
  ]);
  await logActivity(actorId, "workflow.publish", connectionId, note.slice(0, 200), projectId);
  return { versionId, issues };
}

export async function rollbackConnection(projectId: string, connectionId: string, versionId: string, actorId: number) {
  await ensureWorkflowSchema();
  const rows = await db()`
    SELECT id, snapshot FROM graph_versions WHERE id = ${versionId} AND connection_id = ${connectionId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  if (!rows[0]) throw new WorkflowError("نسخه پیدا نشد.", 404);
  const snapshot = asGraph(rows[0].snapshot);
  const issues = validateGraph(snapshot, await buildRefs(projectId));
  const rollbackConflicts = await findOwnershipConflicts(
    projectId,
    connectionId,
    snapshot.nodes.filter((node) => node.kind === "source" && node.connectionId === connectionId && node.refId).map((node) => node.refId as string),
    snapshot.nodes.filter((node) => node.kind === "destination" && node.refId).map((node) => node.refId as string)
  );
  if (rollbackConflicts.length) throw new WorkflowError(ownershipMessage(rollbackConflicts), 409);
  if (hasErrors(issues)) {
    const first = issues.find((issue) => issue.level === "error");
    throw new WorkflowError(`بازگشت به این نسخه ممکن نیست: ${first?.message || "نسخه دیگر معتبر نیست."}`, 422, issues);
  }
  await db()`UPDATE graph_connections SET published_version_id = ${versionId}, updated_at = NOW() WHERE id = ${connectionId} AND project_id = ${projectId}`;
  await logActivity(actorId, "workflow.rollback", connectionId, versionId, projectId);
}

export async function unpublishConnection(projectId: string, connectionId: string, actorId: number) {
  await ensureWorkflowSchema();
  const rows = await db()`
    UPDATE graph_connections SET published_version_id = NULL, updated_at = NOW()
    WHERE id = ${connectionId} AND project_id = ${projectId} RETURNING id
  `;
  if (!rows.length) throw new WorkflowError("Connection پیدا نشد.", 404);
  await logActivity(actorId, "workflow.unpublish", connectionId, "", projectId);
}

export async function duplicateConnection(projectId: string, connectionId: string, actorId: number): Promise<string> {
  await ensureWorkflowSchema();
  const sql = db();
  const [connRows, nodeRows, edgeRows, linkRows, countRows] = await Promise.all([
    sql`SELECT name, description FROM graph_connections WHERE id = ${connectionId} AND project_id = ${projectId} LIMIT 1`,
    sql`SELECT id, component_id, config, position FROM graph_nodes WHERE connection_id = ${connectionId} AND project_id = ${projectId}`,
    sql`SELECT from_node, to_node, branch FROM graph_edges WHERE connection_id = ${connectionId} AND project_id = ${projectId}`,
    sql`SELECT from_node_id, to_connection_id FROM graph_links WHERE from_connection_id = ${connectionId} AND project_id = ${projectId}`,
    sql`SELECT COUNT(*)::int AS total FROM graph_connections WHERE project_id = ${projectId}`
  ]) as unknown as Row[][];
  const source = connRows[0];
  if (!source) throw new WorkflowError("Connection پیدا نشد.", 404);
  if (Number(countRows[0]?.total || 0) >= MAX_CONNECTIONS) throw new WorkflowError("سقف تعداد Connection پروژه تکمیل شده است.", 409);

  const newId = randomUUID();
  const idMap = new Map<string, string>(nodeRows.map((row) => [String(row.id), randomUUID()] as [string, string]));
  const nodes = nodeRows.map((row) => ({ id: idMap.get(String(row.id)), component_id: String(row.component_id), config: asObject(row.config), position: Number(row.position) || 0 }));
  const edges = edgeRows
    .filter((row) => idMap.has(String(row.from_node)) && idMap.has(String(row.to_node)))
    .map((row) => ({ id: randomUUID(), from_node: idMap.get(String(row.from_node)), to_node: idMap.get(String(row.to_node)), branch: String(row.branch) }));
  const links = linkRows
    .filter((row) => idMap.has(String(row.from_node_id)))
    .map((row) => ({ id: randomUUID(), from_node_id: idMap.get(String(row.from_node_id)), to_connection_id: String(row.to_connection_id) }));

  await sql.transaction((tx) => [
    tx`
      INSERT INTO graph_connections (id, project_id, name, description, enabled)
      VALUES (${newId}, ${projectId}, ${`${String(source.name)} (کپی)`.slice(0, 80)}, ${String(source.description || "")}, FALSE)
    `,
    tx`
      INSERT INTO graph_nodes (id, project_id, connection_id, component_id, config, position)
      SELECT x.id, ${projectId}, ${newId}, x.component_id, x.config, x.position
      FROM jsonb_to_recordset(${JSON.stringify(nodes)}::jsonb) AS x(id text, component_id text, config jsonb, position int)
    `,
    tx`
      INSERT INTO graph_edges (id, project_id, connection_id, from_node, to_node, branch)
      SELECT x.id, ${projectId}, ${newId}, x.from_node, x.to_node, x.branch
      FROM jsonb_to_recordset(${JSON.stringify(edges)}::jsonb) AS x(id text, from_node text, to_node text, branch text)
    `,
    tx`
      INSERT INTO graph_links (id, project_id, from_connection_id, from_node_id, to_connection_id)
      SELECT x.id, ${projectId}, ${newId}, x.from_node_id, x.to_connection_id
      FROM jsonb_to_recordset(${JSON.stringify(links)}::jsonb) AS x(id text, from_node_id text, to_connection_id text)
    `
  ]);
  await logActivity(actorId, "workflow.duplicate", newId, connectionId, projectId);
  return newId;
}

export async function listVersions(projectId: string, connectionId: string) {
  await ensureWorkflowSchema();
  return await db()`
    SELECT v.id, v.version, v.note, v.created_at, v.created_by::text AS created_by,
           (c.published_version_id = v.id) AS is_published
    FROM graph_versions v INNER JOIN graph_connections c ON c.id = v.connection_id
    WHERE v.project_id = ${projectId} AND v.connection_id = ${connectionId}
    ORDER BY v.version DESC LIMIT 50
  `;
}

export async function listVariables(projectId: string, connectionId: string | null) {
  await ensureWorkflowSchema();
  const rows = await db()`
    SELECT id, scope_key, name, is_secret, CASE WHEN is_secret THEN NULL ELSE value END AS value,
           (value IS NOT NULL OR secret_encrypted IS NOT NULL) AS has_value, updated_at
    FROM graph_variables
    WHERE project_id = ${projectId} AND (scope_key = '' OR scope_key = ${connectionId ?? ""})
    ORDER BY scope_key ASC, name ASC
  `;
  return rows;
}

export async function saveVariable(
  projectId: string,
  actorId: number,
  input: { connectionId: string | null; name: string; value: string; secret: boolean }
) {
  await ensureWorkflowSchema();
  if (!NAME.test(input.name)) throw new WorkflowError("نام متغیر باید با حرف انگلیسی شروع شود و فقط شامل حروف انگلیسی، عدد و _ باشد.");
  if (input.value.length > 4000) throw new WorkflowError("مقدار متغیر بیش از حد طولانی است.");
  if (input.connectionId) {
    const rows = await db()`SELECT 1 FROM graph_connections WHERE id = ${input.connectionId} AND project_id = ${projectId} LIMIT 1`;
    if (!rows.length) throw new WorkflowError("Connection پیدا نشد.", 404);
  }
  const scopeKey = input.connectionId || "";
  let encrypted: string | null = null;
  if (input.secret) {
    if (input.value) {
      if (!encryptionReady()) throw new WorkflowError("APP_ENCRYPTION_KEY در محیط فعلی تنظیم نشده است.", 503);
      encrypted = encryptSecret(input.value);
    } else {
      const existing = await db()`
        SELECT 1 FROM graph_variables WHERE project_id = ${projectId} AND scope_key = ${scopeKey} AND name = ${input.name} AND secret_encrypted IS NOT NULL LIMIT 1
      `;
      if (!existing.length) throw new WorkflowError("برای مقدار محرمانه‌ی جدید، مقدار را وارد کن.");
    }
  }
  await db()`
    INSERT INTO graph_variables (id, project_id, connection_id, scope_key, name, value, secret_encrypted, is_secret, updated_by, updated_at)
    VALUES (
      ${randomUUID()}, ${projectId}, ${input.connectionId}, ${scopeKey}, ${input.name},
      ${input.secret ? null : JSON.stringify(input.value)}::jsonb, ${encrypted}, ${input.secret}, ${actorId}, NOW()
    )
    ON CONFLICT (project_id, scope_key, name) DO UPDATE SET
      value = EXCLUDED.value,
      secret_encrypted = CASE WHEN EXCLUDED.is_secret THEN COALESCE(EXCLUDED.secret_encrypted, graph_variables.secret_encrypted) ELSE NULL END,
      is_secret = EXCLUDED.is_secret, updated_by = EXCLUDED.updated_by, updated_at = NOW()
  `;
  await logActivity(actorId, "workflow.variable", input.name, input.secret ? "secret" : "plain", projectId);
}

export async function deleteVariable(projectId: string, variableId: string, actorId: number, allowSecret: boolean) {
  await ensureWorkflowSchema();
  const rows = await db()`SELECT is_secret, name FROM graph_variables WHERE id = ${variableId} AND project_id = ${projectId} LIMIT 1` as unknown as Row[];
  if (!rows[0]) throw new WorkflowError("متغیر پیدا نشد.", 404);
  if (rows[0].is_secret && !allowSecret) throw new WorkflowError("برای حذف مقدار محرمانه دسترسی کافی نداری.", 403);
  await db()`DELETE FROM graph_variables WHERE id = ${variableId} AND project_id = ${projectId}`;
  await logActivity(actorId, "workflow.variable.delete", String(rows[0].name), "", projectId);
}

export async function loadVariableValues(projectId: string, connectionIds: string[]) {
  const rows = await db()`
    SELECT scope_key, name, value, secret_encrypted, is_secret FROM graph_variables
    WHERE project_id = ${projectId}
      AND (scope_key = '' OR scope_key IN (SELECT jsonb_array_elements_text(${JSON.stringify(connectionIds)}::jsonb)))
  ` as unknown as Row[];
  const project: Cfg = {};
  const projectSecrets: Record<string, string> = {};
  const byConnection = new Map<string, { vars: Cfg; secrets: Record<string, string> }>();
  const all: string[] = [];
  for (const row of rows) {
    const scope = String(row.scope_key);
    const target = scope === "" ? { vars: project, secrets: projectSecrets } : (byConnection.get(scope) || (() => {
      const created = { vars: {} as Cfg, secrets: {} as Record<string, string> };
      byConnection.set(scope, created);
      return created;
    })());
    if (row.is_secret) {
      try {
        const value = decryptSecret(String(row.secret_encrypted));
        target.secrets[String(row.name)] = value;
        all.push(value);
      } catch {
        continue;
      }
    } else {
      target.vars[String(row.name)] = row.value;
    }
  }
  return {
    varsFor: (connectionId: string): Cfg => ({ ...project, ...(byConnection.get(connectionId)?.vars || {}) }),
    secretsFor: (connectionId: string): Record<string, string> => ({ ...projectSecrets, ...(byConnection.get(connectionId)?.secrets || {}) }),
    allSecrets: all
  };
}

export async function listRuns(projectId: string, connectionId: string | null, limit = 30) {
  await ensureWorkflowSchema();
  return await db()`
    SELECT r.id, r.connection_id, r.article_id, r.trigger, r.mode, r.status, r.error, r.started_at, r.finished_at, r.created_at,
           v.version, COALESCE(a.draft_title, a.source_title) AS article_title
    FROM graph_runs r
    LEFT JOIN graph_versions v ON v.id = r.version_id
    LEFT JOIN articles a ON a.id = r.article_id AND a.project_id = r.project_id
    WHERE r.project_id = ${projectId} AND (${connectionId}::text IS NULL OR r.connection_id = ${connectionId})
    ORDER BY r.created_at DESC LIMIT ${Math.min(100, Math.max(1, limit))}
  `;
}

export async function getRunDetail(projectId: string, runId: string) {
  await ensureWorkflowSchema();
  const sql = db();
  const runs = await sql`
    SELECT r.id, r.connection_id, r.article_id, r.trigger, r.mode, r.status, r.error, r.output, r.input, r.options,
           r.started_at, r.finished_at, r.created_at, r.resume_at, v.version
    FROM graph_runs r LEFT JOIN graph_versions v ON v.id = r.version_id
    WHERE r.id = ${runId} AND r.project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  if (!runs[0]) throw new WorkflowError("اجرا پیدا نشد.", 404);
  const steps = await sql`
    SELECT s.node_id, s.kind, s.name, s.status, s.attempts, s.input, s.output, s.branch, s.error, s.meta,
           s.next_attempt_at, s.started_at, s.finished_at, s.duration_ms,
           a.status AS delivery_status, a.draft_title, a.workflow_tags
    FROM graph_run_steps s
    LEFT JOIN articles a ON s.kind = 'destination' AND a.project_id = s.project_id
      AND a.id = s.meta->'queue'->>'articleId' AND a.workflow_parent_id = ${runs[0].article_id}::text
    WHERE s.run_id = ${runId} AND s.project_id = ${projectId}
    ORDER BY s.started_at ASC NULLS LAST, s.name ASC
  `;
  return { run: runs[0], steps };
}

export async function resetFailedSteps(runId: string, projectId: string): Promise<void> {
  // Claim the retry and reopen its source in the same statement. A concurrent
  // worker can never pick up a retry while the source still shows as terminal.
  await db()`
    WITH claimed AS (
      UPDATE graph_runs r
      SET status = 'queued', error = NULL, output = NULL, finished_at = NULL,
          resume_at = NULL, lease_until = NULL, updated_at = NOW()
      WHERE r.id = ${runId} AND r.project_id = ${projectId} AND r.status IN ('failed', 'cancelled')
      RETURNING id, project_id, mode, article_id
    ), reopened AS (
      UPDATE articles a SET status = 'processing', error_message = NULL, updated_at = NOW()
      FROM claimed c WHERE c.mode = 'live' AND a.project_id = c.project_id AND a.id = c.article_id
        AND a.status IN ('processing_failed', 'rejected', 'routed', 'filtered')
    )
    UPDATE graph_run_steps s
    SET status = 'pending', error = NULL, meta = NULL, output = NULL, next_attempt_at = NULL,
        attempts = 0, finished_at = NULL, started_at = NULL, duration_ms = NULL
    FROM claimed c WHERE s.run_id = c.id AND s.project_id = c.project_id
      AND ((s.status = 'failed' AND COALESCE(s.meta->>'continued', 'false') <> 'true')
           OR s.status = 'waiting' OR (s.status = 'skipped' AND s.error = 'run_failed'))
  `;
}

export async function cancelRun(projectId: string, runId: string, actorId: number) {
  const rows = await db()`
    UPDATE graph_runs SET status = 'cancelled', finished_at = NOW(), lease_until = NULL, error = COALESCE(error, 'اجرا لغو شد.'), updated_at = NOW()
    WHERE id = ${runId} AND project_id = ${projectId} AND status IN ('queued', 'running', 'waiting', 'paused')
    RETURNING mode, article_id
  ` as unknown as Row[];
  if (!rows[0]) throw new WorkflowError("این اجرا قابل لغو نیست.", 409);
  if (rows[0].mode === "live" && rows[0].article_id) {
    await settleSource(projectId, String(rows[0].article_id));
  }
  await logActivity(actorId, "workflow.run.cancel", runId, "", projectId);
}

export async function pauseRun(projectId: string, runId: string, actorId: number) {
  const rows = await db()`
    UPDATE graph_runs SET status = 'paused', lease_until = NULL, updated_at = NOW()
    WHERE id = ${runId} AND project_id = ${projectId} AND status IN ('queued', 'running', 'waiting') RETURNING id
  `;
  if (!rows.length) throw new WorkflowError("این اجرا قابل توقف نیست.", 409);
  await logActivity(actorId, "workflow.run.pause", runId, "", projectId);
}

export async function resumeRun(projectId: string, runId: string, actorId: number) {
  const rows = await db()`
    UPDATE graph_runs SET status = 'queued', resume_at = NULL, lease_until = NULL, updated_at = NOW()
    WHERE id = ${runId} AND project_id = ${projectId} AND status = 'paused' RETURNING id
  `;
  if (!rows.length) throw new WorkflowError("این اجرا متوقف نیست.", 409);
  await logActivity(actorId, "workflow.run.resume", runId, "", projectId);
}

export async function retryRun(projectId: string, runId: string, actorId: number) {
  const rows = await db()`
    SELECT mode, article_id, status FROM graph_runs WHERE id = ${runId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  const run = rows[0];
  if (!run || !["failed", "cancelled"].includes(String(run.status))) throw new WorkflowError("فقط اجرای ناموفق یا لغوشده قابل تلاش مجدد است.", 409);
  await resetFailedSteps(runId, projectId);
  await logActivity(actorId, "workflow.run.retry", runId, "", projectId);
}

export async function hasWorkflowTargets(articleId: string): Promise<boolean> {
  await ensureWorkflowSchema();
  const rows = await db()`SELECT 1 FROM article_workflow_targets WHERE article_id = ${articleId} LIMIT 1`;
  return rows.length > 0;
}

export async function purgeWorkflowHistory(projectId: string, days: number): Promise<void> {
  await ensureWorkflowSchema();
  const sql = db();
  const stale = await sql`
    UPDATE graph_runs SET status = 'failed', error = 'مهلت کلی اجرا به پایان رسید.', finished_at = NOW(), lease_until = NULL, updated_at = NOW()
    WHERE project_id = ${projectId} AND status IN ('queued', 'running', 'waiting') AND created_at < NOW() - INTERVAL '6 hours'
    RETURNING article_id, mode
  ` as unknown as Row[];
  const articleIds = stale.filter((row) => row.mode === "live" && row.article_id).map((row) => String(row.article_id));
  for (const articleId of new Set(articleIds)) await settleSource(projectId, articleId);
  await sql`
    DELETE FROM graph_runs WHERE id IN (
      SELECT id FROM graph_runs
      WHERE project_id = ${projectId} AND status IN ('success', 'failed', 'cancelled')
        AND COALESCE(finished_at, created_at) < NOW() - make_interval(days => ${days})
      ORDER BY created_at ASC LIMIT 500
    )
  `;
  await sql`
    DELETE FROM graph_versions v
    WHERE v.project_id = ${projectId}
      AND NOT EXISTS (SELECT 1 FROM graph_connections c WHERE c.published_version_id = v.id)
      AND NOT EXISTS (SELECT 1 FROM graph_runs r WHERE r.version_id = v.id AND r.status IN ('queued', 'running', 'waiting', 'paused'))
      AND v.version < (SELECT MAX(x.version) - 50 FROM graph_versions x WHERE x.connection_id = v.connection_id)
  `;
  await sql`
    DELETE FROM article_workflow_targets
    WHERE project_id = ${projectId} AND article_id NOT IN (SELECT id FROM articles WHERE project_id = ${projectId})
  `;
}

export async function latestSampleForConnection(projectId: string, connectionId: string) {
  await ensureWorkflowSchema();
  const graph = await loadDraftGraph(projectId, connectionId, "draft");
  const sourceIds = graph.nodes.filter((node) => node.kind === "source" && node.refId).map((node) => node.refId as string);
  if (sourceIds.length === 0) throw new WorkflowError("این Connection منبعی ندارد.", 422);
  const rows = await db()`
    SELECT source_title, source_excerpt, link, image_url, origin_source_name, workflow_tags, workflow_media
    FROM articles
    WHERE project_id = ${projectId}
      AND workflow_parent_id IS NULL AND origin_source_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(sourceIds)}::jsonb))
    ORDER BY COALESCE(published_at, created_at) DESC
    LIMIT 1
  ` as unknown as Row[];
  const row = rows[0];
  if (!row) throw new WorkflowError("هنوز خبری از منابع این Connection دریافت نشده است؛ در پنل «اجرا و انتشار» نمونهٔ دستی وارد کن.", 404);
  return {
    title: String(row.source_title || ""),
    excerpt: String(row.source_excerpt || ""),
    link: String(row.link || ""),
    imageUrl: row.image_url ? String(row.image_url) : "",
    media: Array.isArray(row.workflow_media) ? row.workflow_media : [],
    tags: Array.isArray(row.workflow_tags) ? row.workflow_tags : [],
    sourceName: String(row.origin_source_name || "")
  };
}

export async function batchPinnedHashes(projectId: string): Promise<Map<string, string>> {
  const sql = db();
  const [connRows, nodeRows, edgeRows, linkRows, snapshotRows] = await Promise.all([
    sql`SELECT id FROM graph_connections WHERE project_id = ${projectId}`,
    sql`
      SELECT n.id, n.connection_id, n.component_id, n.config AS node_config, c.kind, c.name, c.ref_id,
        CASE WHEN c.kind = 'jev' AND c.config->>'agentComponentId' <> ''
          THEN c.config || jsonb_build_object('agentProfileId', COALESCE(NULLIF(agent.ref_id, ''), agent.config->>'profileId'))
          ELSE c.config END AS comp_config
      FROM graph_nodes n INNER JOIN graph_components c ON c.id = n.component_id AND c.project_id = n.project_id
      LEFT JOIN graph_components agent ON c.kind = 'jev' AND agent.project_id = n.project_id
        AND agent.id = c.config->>'agentComponentId' AND agent.kind = 'ai_agent'
      WHERE n.project_id = ${projectId}
    `,
    sql`SELECT id, connection_id, from_node, to_node, branch FROM graph_edges WHERE project_id = ${projectId}`,
    sql`SELECT id, from_connection_id, from_node_id, to_connection_id FROM graph_links WHERE project_id = ${projectId}`,
    sql`
      SELECT c.id, v.snapshot
      FROM graph_connections c INNER JOIN graph_versions v ON v.id = c.published_version_id
      WHERE c.project_id = ${projectId}
        AND c.id IN (SELECT to_connection_id FROM graph_links WHERE project_id = ${projectId})
    `
  ]) as unknown as Row[][];

  const nodesBy = new Map<string, FlatNode[]>();
  for (const row of nodeRows) {
    const connectionId = String(row.connection_id);
    const { runtime, ...rest } = asObject(row.node_config);
    const node: FlatNode = {
      id: String(row.id),
      connectionId,
      connectionName: "",
      componentId: String(row.component_id),
      kind: String(row.kind),
      name: String(row.name),
      refId: row.ref_id ? String(row.ref_id) : null,
      position: 0,
      config: { ...asObject(row.comp_config), ...rest },
      runtime: sanitizeRuntime(runtime)
    };
    const list = nodesBy.get(connectionId);
    if (list) list.push(node);
    else nodesBy.set(connectionId, [node]);
  }

  const edgesBy = new Map<string, FlatEdge[]>();
  for (const row of edgeRows) {
    const connectionId = String(row.connection_id);
    const branch = ["pass", "fail"].includes(String(row.branch)) ? String(row.branch) as Branch : "always";
    const edge: FlatEdge = { id: String(row.id), from: String(row.from_node), to: String(row.to_node), branch, link: false };
    const list = edgesBy.get(connectionId);
    if (list) list.push(edge);
    else edgesBy.set(connectionId, [edge]);
  }

  const linksBy = new Map<string, Row[]>();
  for (const row of linkRows) {
    const key = String(row.from_connection_id);
    const list = linksBy.get(key);
    if (list) list.push(row);
    else linksBy.set(key, [row]);
  }

  const snapshots = new Map<string, FlatGraph>();
  for (const row of snapshotRows) {
    try {
      snapshots.set(String(row.id), asGraph(row.snapshot));
    } catch {
      continue;
    }
  }

  const hashes = new Map<string, string>();
  for (const connRow of connRows) {
    const connectionId = String(connRow.id);
    const nodeMap = new Map<string, FlatNode>((nodesBy.get(connectionId) || []).map((node) => [node.id, node] as [string, FlatNode]));
    const edgeMap = new Map<string, FlatEdge>((edgesBy.get(connectionId) || []).map((edge) => [edge.id, edge] as [string, FlatEdge]));
    let valid = true;
    for (const link of linksBy.get(connectionId) || []) {
      const target = snapshots.get(String(link.to_connection_id));
      if (!target) { valid = false; break; }
      const incoming = new Set(target.edges.map((edge) => edge.to));
      const entries = target.nodes.filter((node) => node.kind === "source" && !incoming.has(node.id));
      if (entries.length === 0) { valid = false; break; }
      for (const node of target.nodes) nodeMap.set(node.id, node);
      for (const edge of target.edges) edgeMap.set(edge.id, edge);
      const fromNode = nodeMap.get(String(link.from_node_id));
      const branching = Boolean(fromNode && getHandler(fromNode.kind)?.branching);
      for (const entry of entries) {
        const id = `link:${String(link.id)}:${entry.id}`;
        edgeMap.set(id, { id, from: String(link.from_node_id), to: entry.id, branch: branching ? "pass" : "always", link: true });
      }
    }
    if (valid) {
      hashes.set(connectionId, graphHash({ deliveryPolicy: "per_destination", rootConnectionId: connectionId, nodes: [...nodeMap.values()], edges: [...edgeMap.values()] }));
    }
  }
  return hashes;
}

