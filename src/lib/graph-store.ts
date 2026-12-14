import { ensureChannelSchema, inspectChannel } from "./telegram-source";
import { tagsOf } from "@/lib/workflow/tags";
import { randomUUID, createHash } from "node:crypto";
import { db } from "@/lib/db";
import { testProfile } from "@/lib/ai";
import { config } from "@/lib/config";
import { logActivity, type Permission, type Role, permissionsFor } from "@/lib/access";
import { assertSafeFeedUrl } from "@/lib/feed-security";
import { decryptSecret, encryptSecret, encryptionReady } from "@/lib/secret-box";
import { ensureGraphSchema } from "@/lib/graph-schema";
import { findOwnershipConflicts, ownershipMessage, publishedSourceIds } from "@/lib/workflow/ownership";
import { ensureWorkflowSchema } from "@/lib/workflow/schema";
import { resolveBotToken, telegramCall } from "@/lib/bots";
import { classifyUrl, planMedia, runDownloader, type DownloaderSpec } from "@/lib/media";
import { loadTelegramBots, startProbe } from "@/lib/tg-downloader";
import { isExtendedKind, sanitizeAgentNode, sanitizeExtendedConfig, sanitizeLocals, sanitizeRuntime } from "@/lib/workflow/node-config";
import { safeHttp } from "@/lib/safe-http";
import {
  KIND_META,
  KINDS,
  type AiProfile,
  type Branch,
  type Cfg,
  type GraphBot,
  type GraphComponent,
  type GraphConnection,
  type GraphEdge,
  type GraphLink,
  type GraphNode,
  type Health,
  type HealthStatus,
  type MediaRoute,
  type NodeKind,
  type Snapshot
} from "@/lib/graph-types";

type Row = Record<string, unknown>;

export class GraphError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const MAX_CONNECTIONS = 40;
const MAX_NODES = 80;

function text(value: unknown, max = 160): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}
function intIn(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? value as T : fallback;
}
function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}
function obj(value: unknown): Cfg {
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed) as unknown; } catch { return {}; }
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Cfg : {};
}
function routesOf(cfg: Cfg): MediaRoute[] {
  if (!Array.isArray(cfg.routes)) return [];
  return cfg.routes.map((item) => obj(item)).map((item) => ({
    id: str(item.id),
    type: oneOf(item.type, ["domain", "url_pattern", "media_type"] as const, "domain"),
    pattern: str(item.pattern),
    botId: str(item.botId),
    mode: oneOf(item.mode, ["downloader", "direct"] as const, "downloader")
  }));
}
function validChatId(value: string): boolean {
  return /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value) || /^-?\d{5,20}$/.test(value);
}
function isKind(value: string): value is NodeKind {
  return (KINDS as string[]).includes(value);
}

function reaches(pairs: Array<[string, string]>, start: string, target: string): boolean {
  const adjacency = new Map<string, string[]>();
  for (const [from, to] of pairs) adjacency.set(from, [...(adjacency.get(from) || []), to]);
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const current = stack.pop() as string;
    if (current === target) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(adjacency.get(current) || []));
  }
  return false;
}

export function fingerprintOf(value: string): string {
  return createHash("md5").update(value).digest("hex");
}

export async function claimOnce(
  projectId: string,
  scope: "node" | "destination" | "link" | "entry",
  key: string,
  fingerprint: string
): Promise<boolean> {
  await ensureGraphSchema();
  const rows = await db()`
    INSERT INTO graph_ledger (project_id, scope, key, fingerprint)
    VALUES (${projectId}, ${scope}, ${key}, ${fingerprint})
    ON CONFLICT DO NOTHING
    RETURNING fingerprint
  `;
  return rows.length > 0;
}

export function permissionFor(action: string, kind?: string): Permission {
  if (["save_bot", "delete_bot", "check_bot", "test_downloader"].includes(action)) return "destinations.manage";
  if (["emergency_stop", "resume_all"].includes(action)) return "system.manage";
  if (action === "create_component") {
    if (kind === "source") return "sources.manage";
    if (kind === "destination" || kind === "http") return "destinations.manage";
    if (kind === "ai_agent") return "models.manage";
  }
  return "rules.manage";
}

async function syncComponents(projectId: string): Promise<void> {
  await db()`
    WITH new_sources AS (
      INSERT INTO graph_components (id, project_id, kind, name, ref_id, config)
      SELECT gen_random_uuid()::text, ${projectId}, 'source', s.name, s.id, '{}'::jsonb
      FROM news_sources s
      WHERE s.project_id = ${projectId} AND s.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM graph_components c WHERE c.project_id = ${projectId} AND c.kind = 'source' AND c.ref_id = s.id)
      ON CONFLICT DO NOTHING
      RETURNING 1
    ), new_destinations AS (
      INSERT INTO graph_components (id, project_id, kind, name, ref_id, config)
      SELECT gen_random_uuid()::text, ${projectId}, 'destination', d.name, d.id, '{}'::jsonb
      FROM destinations d
      WHERE d.project_id = ${projectId}
        AND NOT EXISTS (SELECT 1 FROM graph_components c WHERE c.project_id = ${projectId} AND c.kind = 'destination' AND c.ref_id = d.id)
      ON CONFLICT DO NOTHING
      RETURNING 1
    ), new_agents AS (
      INSERT INTO graph_components (id, project_id, kind, name, ref_id, config)
      SELECT gen_random_uuid()::text, ${projectId}, 'ai_agent', p.name, p.id, '{}'::jsonb
      FROM ai_profiles p
      WHERE p.project_id = ${projectId} AND p.task = 'news_draft'
        AND NOT EXISTS (SELECT 1 FROM graph_components c WHERE c.project_id = ${projectId} AND c.kind = 'ai_agent' AND c.ref_id = p.id)
      ON CONFLICT DO NOTHING
      RETURNING 1
    ), renamed_sources AS (
      UPDATE graph_components c SET name = s.name, updated_at = NOW()
      FROM news_sources s
      WHERE c.project_id = ${projectId} AND c.kind = 'source' AND c.ref_id = s.id AND c.name <> s.name
      RETURNING 1
    ), renamed_destinations AS (
      UPDATE graph_components c SET name = d.name, updated_at = NOW()
      FROM destinations d
      WHERE c.project_id = ${projectId} AND c.kind = 'destination' AND c.ref_id = d.id AND c.name <> d.name
      RETURNING 1
    ), renamed_agents AS (
      UPDATE graph_components c SET name = p.name, updated_at = NOW()
      FROM ai_profiles p
      WHERE c.project_id = ${projectId} AND c.kind = 'ai_agent' AND c.ref_id = p.id AND c.name <> p.name
      RETURNING 1
    )
    SELECT 1
  `;
}

type Ctx = { sources: Map<string, Row>; dests: Map<string, Row>; ai: Map<string, Row> };

function passiveHealth(kind: NodeKind, ref: string, cfg: Cfg, ctx: Ctx): Health {
  if (kind === "source") {
    const row = ctx.sources.get(ref);
    if (!row) return { status: "error", detail: "منبع در سیستم پیدا نشد." };
    if (row.archived_at) return { status: "error", detail: "این منبع بایگانی شده است." };
    if (!row.enabled) return { status: "warn", detail: "منبع غیرفعال است." };
    if (row.last_status === "failed") return { status: "error", detail: str(row.last_error) || "دریافت فید ناموفق بود." };
    if (row.last_status === "success") return { status: "ok", detail: "آخرین دریافت موفق بود." };
    return { status: "unknown", detail: "هنوز دریافتی انجام نشده است." };
  }
  if (kind === "destination") {
    const row = ctx.dests.get(ref);
    if (!row) return { status: "error", detail: "مقصد در سیستم پیدا نشد." };
    if (!row.enabled) return { status: "warn", detail: "مقصد غیرفعال است." };
    if (row.last_status === "error") return { status: "error", detail: str(row.last_error) || "ارسال به مقصد ناموفق بود." };
    if (row.last_status === "ok") return { status: "ok", detail: "اتصال به مقصد سالم است." };
    return { status: "unknown", detail: "اتصال هنوز بررسی نشده است." };
  }
  if (kind === "ai_agent") {
    const row = ctx.ai.get(ref);
    if (!row) return { status: "incomplete", detail: "پروفایل AI انتخاب نشده یا حذف شده است." };
    if (!row.profile_enabled) return { status: "warn", detail: "پروفایل AI غیرفعال است." };
    if (!row.connection_enabled) return { status: "warn", detail: "اتصال این پروفایل غیرفعال است." };
    const status = str(row.last_status);
    if (status === "auth_error") return { status: "error", detail: str(row.last_error) || "کلید API نامعتبر است." };
    if (status === "rate_limited") return { status: "warn", detail: "اتصال موقتاً به محدودیت نرخ خورده است." };
    if (status === "error") return { status: "warn", detail: str(row.last_error) || "آخرین فراخوانی خطا داشت." };
    if (status === "success") return { status: "ok", detail: "آخرین فراخوانی موفق بود." };
    return { status: "unknown", detail: "هنوز استفاده نشده است." };
  }
  if (kind === "rule") {
    const value = str(cfg.value).trim();
    if (!value) return { status: "incomplete", detail: "شرط Rule مقدار ندارد." };
    if (cfg.operator === "regex") {
      try { new RegExp(value, "i"); } catch { return { status: "incomplete", detail: "عبارت منظم معتبر نیست." }; }
    }
    return { status: "ok", detail: "شرط تعریف شده است." };
  }
  if (kind === "jev") {
    return str(cfg.instruction).trim()
      ? { status: "ok", detail: "دستور تصمیم‌گیری تعریف شده است." }
      : { status: "incomplete", detail: "دستور Jev خالی است." };
  }
  return { status: "ok", detail: "" };
}

function staleFresh(at: unknown): boolean {
  const time = at ? new Date(str(at)).getTime() : 0;
  return Number.isFinite(time) && time > Date.now() - 1_800_000;
}

function mergeHealth(passive: Health, row: Row): Health {
  const storedStatus = str(row.health_status);
  if (!storedStatus || passive.status === "error" || passive.status === "incomplete") return passive;
  if (staleFresh(row.health_checked_at) && (storedStatus === "error" || passive.status === "unknown")) {
    return { status: storedStatus as HealthStatus, detail: str(row.health_detail) };
  }
  return passive;
}

function connectionStatus(nodes: GraphNode[], issues: string[]): HealthStatus {
  const statuses = nodes.map((node) => node.health.status);
  if (statuses.includes("error")) return "error";
  if (issues.length || statuses.includes("incomplete")) return "incomplete";
  if (statuses.includes("warn")) return "warn";
  if (statuses.includes("unknown")) return "unknown";
  return "ok";
}

export async function loadSnapshot(projectId: string, role: Role): Promise<Snapshot> {
  await ensureGraphSchema();
  await syncComponents(projectId);
  const sql = db();

  const [projectRows, connRows, compRows, nodeRows, edgeRows, linkRows, botRows, sourceRows, destRows, aiRows] = await Promise.all([
    sql`SELECT id, name, status FROM workspace_projects WHERE id = ${projectId} LIMIT 1`,
    sql`SELECT id, name, description, enabled, delivery_mode FROM graph_connections WHERE project_id = ${projectId} ORDER BY created_at ASC`,
    sql`SELECT id, kind, name, ref_id, config, health_status, health_detail, health_checked_at
        FROM graph_components WHERE project_id = ${projectId} ORDER BY created_at ASC`,
    sql`SELECT id, connection_id, component_id, config, position
        FROM graph_nodes WHERE project_id = ${projectId} ORDER BY position ASC, created_at ASC`,
    sql`SELECT id, connection_id, from_node, to_node, branch FROM graph_edges WHERE project_id = ${projectId}`,
    sql`SELECT id, from_connection_id, from_node_id, to_connection_id FROM graph_links WHERE project_id = ${projectId}`,
    sql`SELECT id, name, role, transport, username, config, enabled, health_status, health_detail, health_checked_at
        FROM graph_bots WHERE project_id = ${projectId} ORDER BY created_at ASC`,
    sql`SELECT id, enabled, archived_at, last_status, last_error FROM news_sources WHERE project_id = ${projectId}`,
    sql`SELECT id, enabled, last_status, last_error FROM destinations WHERE project_id = ${projectId}`,
    sql`SELECT p.id, p.name, p.model_id, p.enabled AS profile_enabled, c.enabled AS connection_enabled,
               c.last_status, c.last_error
        FROM ai_profiles p INNER JOIN ai_connections c ON c.id = p.connection_id
        WHERE p.project_id = ${projectId} AND p.task = 'news_draft'`
  ]) as unknown as Row[][];

  const index = (rows: Row[]) => new Map<string, Row>(rows.map((row) => [str(row.id), row]));
  const ctx: Ctx = { sources: index(sourceRows), dests: index(destRows), ai: index(aiRows) };

  const usage = new Map<string, number>();
  for (const node of nodeRows) usage.set(str(node.component_id), (usage.get(str(node.component_id)) || 0) + 1);

  const components: GraphComponent[] = compRows.map((row) => {
    const kind = (isKind(str(row.kind)) ? str(row.kind) : "rule") as NodeKind;
    const cfg = obj(row.config);
    const ref = str(row.ref_id) || str(cfg.profileId);
    return {
      id: str(row.id),
      kind,
      name: str(row.name),
      ref_id: row.ref_id ? str(row.ref_id) : null,
      config: cfg,
      health: mergeHealth(passiveHealth(kind, ref, cfg, ctx), row),
      usage: usage.get(str(row.id)) || 0
    };
  });
  const compById = new Map(components.map((component) => [component.id, component]));

  const botUsage = new Map<string, number>();
  const bump = (id: string) => botUsage.set(id, (botUsage.get(id) || 0) + 1);
  for (const node of nodeRows) {
    const comp = compById.get(str(node.component_id));
    const cfg = obj(node.config);
    if (comp?.kind === "destination") bump(str(cfg.publisherBotId) || "system");
    if (comp?.kind === "media") for (const route of routesOf(cfg)) if (route.botId) bump(route.botId);
  }

  let systemHealth: Health;
  try {
    void config.telegramBotToken;
    systemHealth = { status: "ok", detail: "از TELEGRAM_BOT_TOKEN سیستم استفاده می‌شود." };
  } catch {
    systemHealth = { status: "error", detail: "TELEGRAM_BOT_TOKEN تنظیم نشده است." };
  }

  const bots: GraphBot[] = [
    {
      id: "system",
      name: "ربات پیش‌فرض سیستم",
      role: "publisher",
      transport: "telegram_bot_api",
      username: "",
      config: {},
      enabled: true,
      health: systemHealth,
      usage: botUsage.get("system") || 0,
      system: true
    },
    ...botRows.map((row): GraphBot => ({
      id: str(row.id),
      name: str(row.name),
      role: oneOf(row.role, ["publisher", "downloader"] as const, "publisher"),
      transport: str(row.transport),
      username: str(row.username),
      config: obj(row.config),
      enabled: Boolean(row.enabled),
      health: row.health_status
        ? { status: str(row.health_status) as HealthStatus, detail: str(row.health_detail) }
        : { status: "unknown", detail: "هنوز بررسی نشده است." },
      usage: botUsage.get(str(row.id)) || 0,
      system: false
    }))
  ];
  const botById = new Map(bots.map((bot) => [bot.id, bot]));

  const connections: GraphConnection[] = connRows.map((row) => {
    const id = str(row.id);
    const rawNodes = nodeRows.filter((node) => str(node.connection_id) === id);
    const edges: GraphEdge[] = edgeRows
      .filter((edge) => str(edge.connection_id) === id)
      .map((edge) => ({
        id: str(edge.id),
        connection_id: id,
        from_node: str(edge.from_node),
        to_node: str(edge.to_node),
        branch: oneOf(edge.branch, ["always", "pass", "fail"] as const, "always") as Branch
      }));

    const sourceIds = rawNodes.filter((node) => compById.get(str(node.component_id))?.kind === "source").map((node) => str(node.id));
    const reachable = new Set<string>(sourceIds);
    const queue = [...sourceIds];
    while (queue.length) {
      const current = queue.shift() as string;
      for (const edge of edges) {
        if (edge.from_node === current && !reachable.has(edge.to_node)) {
          reachable.add(edge.to_node);
          queue.push(edge.to_node);
        }
      }
    }

    const nodes: GraphNode[] = rawNodes.map((node) => {
      const comp = compById.get(str(node.component_id));
      const kind = comp?.kind ?? "rule";
      const cfg = obj(node.config);
      const issues: string[] = [];
      let health: Health = comp?.health ?? { status: "error", detail: "مؤلفه‌ی این مرحله پیدا نشد." };

      if (kind === "media") {
        for (const route of routesOf(cfg)) {
          if (route.mode !== "downloader") continue;
          const bot = botById.get(route.botId);
          if (!bot || bot.role !== "downloader" || !bot.enabled) {
            issues.push(`مسیر «${route.pattern}» به Downloader Bot معتبر وصل نیست.`);
          } else if (bot.health.status === "error") {
            health = { status: "error", detail: `Downloader Bot «${bot.name}»: ${bot.health.detail}` };
          }
        }
      }
      if (kind === "destination") {
        const botId = str(cfg.publisherBotId);
        if (botId && botId !== "system") {
          const bot = botById.get(botId);
          if (!bot || bot.role !== "publisher" || !bot.enabled) issues.push("Bot انتشار این مقصد معتبر یا فعال نیست.");
          else if (bot.health.status === "error") health = { status: "error", detail: `Bot انتشار «${bot.name}»: ${bot.health.detail}` };
        } else if (botById.get("system")?.health.status === "error") {
          health = { status: "error", detail: botById.get("system")?.health.detail || "ربات سیستم در دسترس نیست." };
        }
      }
      if (kind === "jev") {
        const agentId = str(comp?.config.agentComponentId);
        if (agentId && !compById.has(agentId)) issues.push("عامل AI انتخاب‌شده برای Jev پیدا نشد.");
      }
      if (issues.length && health.status !== "error") health = { status: "incomplete", detail: issues[0] };
      if (!reachable.has(str(node.id))) {
        issues.push("به هیچ منبعی متصل نیست.");
        if (health.status === "ok" || health.status === "unknown") health = { status: "warn", detail: "به هیچ منبعی متصل نیست." };
      }

      return {
        id: str(node.id),
        connection_id: id,
        component_id: str(node.component_id),
        kind,
        name: comp?.name || "نامشخص",
        config: cfg,
        position: Number(node.position) || 0,
        health,
        issues
      };
    });

    const issues: string[] = [];
    if (!nodes.some((node) => node.kind === "source")) issues.push("منبع ضروری اضافه نشده است.");
    if (!nodes.some((node) => node.kind === "destination")) issues.push("مقصد ضروری اضافه نشده است.");

    return {
      id,
      name: str(row.name),
      description: str(row.description),
      enabled: Boolean(row.enabled),
      delivery_mode: str(row.delivery_mode) === "auto" ? "auto" : "manual",
      nodes,
      edges,
      issues,
      status: connectionStatus(nodes, issues)
    };
  });

  const links: GraphLink[] = linkRows.map((row) => ({
    id: str(row.id),
    from_connection_id: str(row.from_connection_id),
    from_node_id: str(row.from_node_id),
    to_connection_id: str(row.to_connection_id)
  }));

  const profiles: AiProfile[] = aiRows.map((row) => ({
    id: str(row.id),
    name: str(row.name),
    model_id: str(row.model_id),
    enabled: Boolean(row.profile_enabled) && Boolean(row.connection_enabled)
  }));

  const project = projectRows[0]
    ? { id: str(projectRows[0].id), name: str(projectRows[0].name), status: str(projectRows[0].status) }
    : null;

  return { ok: true, project, connections, components, links, bots, profiles, permissions: [...permissionsFor(role)] };
}

async function getConnection(projectId: string, id: string): Promise<Row> {
  const rows = await db()`
    SELECT id, name, enabled, delivery_mode FROM graph_connections WHERE id = ${id} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  if (!rows[0]) throw new GraphError("Connection پیدا نشد.", 404);
  return rows[0];
}

async function getComponent(projectId: string, id: string): Promise<Row> {
  const rows = await db()`
    SELECT id, kind, name, ref_id, config FROM graph_components WHERE id = ${id} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  if (!rows[0]) throw new GraphError("مؤلفه پیدا نشد.", 404);
  return rows[0];
}

async function getNodeInfo(projectId: string, nodeId: string) {
  const rows = await db()`
    SELECT n.id, n.connection_id, n.config, c.kind, c.config AS comp_config
    FROM graph_nodes n INNER JOIN graph_components c ON c.id = n.component_id
    WHERE n.id = ${nodeId} AND n.project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  const row = rows[0];
  if (!row) throw new GraphError("مرحله پیدا نشد.", 404);
  return {
    id: str(row.id),
    connection_id: str(row.connection_id),
    kind: str(row.kind) as NodeKind,
    config: obj(row.config),
    comp_config: obj(row.comp_config)
  };
}

async function sanitizeComponentConfig(kind: NodeKind, input: Cfg, projectId: string): Promise<Cfg> {
  if (isExtendedKind(kind)) return sanitizeExtendedConfig(kind, input);
  const tags = {
    passTags: tagsOf(text(input.passTags, 240)).join("، "),
    failTags: tagsOf(text(input.failTags, 240)).join("، ")
  };
  if (kind === "rule") {
    const field = oneOf(input.field, ["title", "excerpt", "tags", "any"] as const, "any");
    const operator = oneOf(input.operator, ["contains", "not_contains", "starts_with", "regex"] as const, "contains");
    const value = text(input.value, 300);
    if (!value) throw new GraphError("مقدار شرط Rule را وارد کن.");
    if (operator === "regex") {
      try { new RegExp(value, "i"); } catch { throw new GraphError("عبارت منظم معتبر نیست."); }
    }
    if (field === "tags" && !["contains", "not_contains"].includes(operator)) throw new GraphError("شرط برچسب باید وجود یا نبود آن را بررسی کند.");
    return { ...tags, field, operator, value, caseSensitive: bool(input.caseSensitive, false) };
  }
  if (kind === "jev") {
    const instruction = text(input.instruction, 1500);
    if (!instruction) throw new GraphError("دستور Jev را وارد کن.");
    const agentComponentId = text(input.agentComponentId, 80);
    if (agentComponentId) {
      const rows = await db()`
        SELECT id FROM graph_components WHERE id = ${agentComponentId} AND project_id = ${projectId} AND kind = 'ai_agent' LIMIT 1
      `;
      if (!rows.length) throw new GraphError("عامل AI انتخاب‌شده معتبر نیست.");
    }
    return { ...tags, instruction, threshold: intIn(input.threshold, 0, 100, 60), agentComponentId };
  }
  if (kind === "media") {
    return {
      extractImages: bool(input.extractImages, true),
      extractVideos: bool(input.extractVideos, true),
      preferDirectUrl: bool(input.preferDirectUrl, true),
      reuseTelegramFiles: bool(input.reuseTelegramFiles, true),
      scanArticlePage: bool(input.scanArticlePage, true),
      failOnMissing: bool(input.failOnMissing, false),
      maxDirectMb: intIn(input.maxDirectMb, 1, 20, 20)
    };
  }
  if (kind === "ai_agent") {
    const profileId = text(input.profileId, 80);
    const rows = await db()`
      SELECT id FROM ai_profiles WHERE id = ${profileId} AND project_id = ${projectId} LIMIT 1
    `;
    if (!rows.length) throw new GraphError("پروفایل AI انتخاب‌شده معتبر نیست.");
    try {
      return { profileId, ...sanitizeAgentNode(input) };
    } catch (error) {
      throw new GraphError(error instanceof Error ? error.message : "تنظیمات عامل AI معتبر نیست.");
    }
  }
  return {};
}

async function sanitizeNodeBase(kind: NodeKind, input: Cfg, projectId: string): Promise<Cfg> {
  if (kind === "media") {
    const raw = Array.isArray(input.routes) ? input.routes.slice(0, 20).map((item) => obj(item)) : [];
    const botRows = await db()`
      SELECT id FROM graph_bots WHERE project_id = ${projectId} AND role = 'downloader' AND enabled = TRUE
    ` as unknown as Row[];
    const valid = new Set(botRows.map((row) => str(row.id)));
    const routes: MediaRoute[] = [];
    for (const item of raw) {
      const pattern = text(item.pattern, 200);
      if (!pattern) continue;
      const mode = oneOf(item.mode, ["downloader", "direct"] as const, "downloader");
      const botId = mode === "downloader" ? text(item.botId, 80) : "";
      if (mode === "downloader" && !valid.has(botId)) throw new GraphError(`Downloader Bot مسیر «${pattern}» معتبر نیست.`);
      routes.push({
        id: text(item.id, 80) || randomUUID(),
        type: oneOf(item.type, ["domain", "url_pattern", "media_type"] as const, "domain"),
        pattern,
        botId,
        mode
      });
    }
    return { routes };
  }
  if (kind === "destination") {
    const botId = text(input.publisherBotId, 80);
    if (botId && botId !== "system") {
      const rows = await db()`
        SELECT id FROM graph_bots WHERE id = ${botId} AND project_id = ${projectId} AND role = 'publisher' AND enabled = TRUE LIMIT 1
      `;
      if (!rows.length) throw new GraphError("Bot انتشار انتخاب‌شده معتبر نیست.");
    }
    return { publisherBotId: botId, mode: input.mode === "review" ? "review" : "publish" };
  }
  if (kind === "ai_agent") {
    if (!Object.keys(input).some((key) => ["task", "target", "field", "instruction"].includes(key))) return {};
    try {
      return sanitizeAgentNode(input);
    } catch (error) {
      throw new GraphError(error instanceof Error ? error.message : "تنظیمات عامل AI معتبر نیست.");
    }
  }
  return {};
}

async function sanitizeNodeConfig(kind: NodeKind, input: Cfg, projectId: string): Promise<Cfg> {
  const base = await sanitizeNodeBase(kind, input, projectId);
  return { ...base, runtime: sanitizeRuntime(input.runtime), locals: sanitizeLocals(input.locals) };
}

async function storeHealth(componentId: string, status: HealthStatus, detail: string): Promise<void> {
  await db()`
    UPDATE graph_components
    SET health_status = ${status}, health_detail = ${detail.slice(0, 500)}, health_checked_at = NOW()
    WHERE id = ${componentId}
  `;
}

async function checkSource(projectId: string, componentId: string, sourceId: string): Promise<void> {
  const rows = await db()`
    SELECT feed_url, kind FROM news_sources WHERE id = ${sourceId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  if (!rows[0]) return storeHealth(componentId, "error", "منبع پیدا نشد.");
  try {
    if (rows[0].kind === "telegram") {
      await inspectChannel(str(rows[0].feed_url), projectId);
      return storeHealth(componentId, "ok", "بات میز خبر مدیر کانال است. دریافت با وب‌هوک انجام می‌شود.");
    }
    const response = await safeHttp({
      url: str(rows[0].feed_url),
      timeoutMs: 7_000,
      maxBytes: 200_000,
      headers: { accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8" }
    });
    if (response.status < 200 || response.status >= 300) return storeHealth(componentId, "error", `پاسخ HTTP ${response.status}`);
    if (!/<\s*(?:rss|rdf:RDF|feed)\b/i.test(response.body.slice(0, 20_000))) {
      return storeHealth(componentId, "error", "پاسخ ساختار RSS یا Atom معتبر ندارد.");
    }
    return storeHealth(componentId, "ok", "فید در دسترس و معتبر است.");
  } catch (error) {
    return storeHealth(componentId, "error", error instanceof Error ? error.message : "دریافت فید ناموفق بود.");
  }
}

async function checkDestination(projectId: string, componentId: string, destinationId: string, botId: string): Promise<void> {
  const rows = await db()`
    SELECT chat_id FROM destinations WHERE id = ${destinationId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  if (!rows[0]) return storeHealth(componentId, "error", "مقصد پیدا نشد.");
  const chatId = str(rows[0].chat_id);
  let ok = false;
  let reason = "";
  try {
    const token = await resolveBotToken(projectId, botId);
    const me = await telegramCall<{ id: number }>(token, "getMe", {}, 10_000);
    const chat = await telegramCall<{ type: string }>(token, "getChat", { chat_id: chatId }, 10_000);
    const member = await telegramCall<{ status: string; can_post_messages?: boolean }>(token, "getChatMember", { chat_id: chatId, user_id: me.id }, 10_000);
    const privileged = member.status === "creator" || member.status === "administrator";
    if (chat.type === "private") ok = true;
    else if (chat.type === "channel") {
      ok = privileged && (member.status === "creator" || member.can_post_messages === true);
      if (!ok) reason = "ربات باید در کانال ادمین باشد و مجوز ارسال پیام داشته باشد.";
    } else {
      ok = ["creator", "administrator", "member"].includes(member.status);
      if (!ok) reason = "ربات عضو فعال این گروه نیست.";
    }
  } catch (error) {
    reason = (error instanceof Error ? error.message : "بررسی اتصال ناموفق بود.").slice(0, 400);
  }
  await db()`
    UPDATE destinations
    SET last_status = ${ok ? "ok" : "error"}, last_error = ${ok ? null : reason}, last_checked_at = NOW(), updated_at = NOW()
    WHERE id = ${destinationId} AND project_id = ${projectId}
  `;
  await storeHealth(componentId, ok ? "ok" : "error", ok ? "اتصال به مقصد سالم است." : reason);
}

async function checkBot(projectId: string, botId: string): Promise<Health> {
  const rows = await db()`
    SELECT role, token_encrypted, config FROM graph_bots WHERE id = ${botId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  const row = rows[0];
  if (!row) throw new GraphError("Bot پیدا نشد.", 404);
  let health: Health;
  try {
    if (row.role === "publisher") {
      const token = decryptSecret(str(row.token_encrypted));
      const me = await telegramCall<{ username?: string }>(token, "getMe", {}, 10_000);
      health = { status: "ok", detail: me.username ? `@${me.username} در دسترس است.` : "Bot در دسترس است." };
    } else {
      const cfg = obj(row.config);
      if (str(cfg.transport) === "telegram") {
        health = { status: "unknown", detail: "اتصال بات تلگرامی فقط با «ارسال آزمایشی» در صفحهٔ کارهای رسانه تأیید می‌شود." };
      } else {
        const response = await safeHttp({ url: str(cfg.endpoint), method: "HEAD", timeoutMs: 7_000 });
        health = response.status < 500
          ? { status: "ok", detail: `سرویس پاسخ داد (HTTP ${response.status}).` }
          : { status: "error", detail: `سرویس با HTTP ${response.status} خطا داد.` };
      }
    }
  } catch (error) {
    health = { status: "error", detail: (error instanceof Error ? error.message : "بررسی Bot ناموفق بود.").slice(0, 400) };
  }
  await db()`
    UPDATE graph_bots SET health_status = ${health.status}, health_detail = ${health.detail}, health_checked_at = NOW()
    WHERE id = ${botId} AND project_id = ${projectId}
  `;
  return health;
}

export async function loadDownloaderSpec(projectId: string, botId: string): Promise<DownloaderSpec> {
  const rows = await db()`
    SELECT role, token_encrypted, config, enabled FROM graph_bots WHERE id = ${botId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Row[];
  const row = rows[0];
  if (!row || row.role !== "downloader" || !row.enabled) throw new GraphError("Downloader Bot پیدا نشد یا غیرفعال است.", 404);
  const cfg = obj(row.config);
  return {
    endpoint: str(cfg.endpoint),
    method: oneOf(cfg.method, ["GET", "POST"] as const, "POST"),
    authHeader: str(cfg.authHeader) || "authorization",
    authScheme: str(cfg.authScheme),
    requestField: str(cfg.requestField) || "url",
    resultPath: str(cfg.resultPath) || "url",
    echoPath: str(cfg.echoPath),
    timeoutSeconds: intIn(cfg.timeoutSeconds, 3, 20, 15),
    token: row.token_encrypted ? decryptSecret(str(row.token_encrypted)) : ""
  };
}

async function botUsageCount(projectId: string, botId: string): Promise<number> {
  const rows = await db()`
    SELECT n.config, c.kind FROM graph_nodes n INNER JOIN graph_components c ON c.id = n.component_id
    WHERE n.project_id = ${projectId} AND c.kind IN ('destination', 'media')
  ` as unknown as Row[];
  let total = 0;
  for (const row of rows) {
    const cfg = obj(row.config);
    if (row.kind === "destination" && str(cfg.publisherBotId) === botId) total += 1;
    if (row.kind === "media") total += routesOf(cfg).filter((route) => route.botId === botId).length;
  }
  return total;
}

function idList(value: unknown, limit: number): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 80))].slice(0, limit)
    : [];
}

async function checkAgent(projectId: string, componentId: string, profileId: string): Promise<void> {
  try {
    await testProfile(profileId, projectId);
    await storeHealth(componentId, "ok", "فراخوانی آزمایشی مدل موفق بود.");
  } catch (error) {
    await storeHealth(componentId, "error", (error instanceof Error ? error.message : "تست مدل ناموفق بود.").slice(0, 400));
  }
}

export async function runAction(
  projectId: string,
  access: { id: number },
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  await ensureGraphSchema();
  const sql = db();
  const action = text(payload.action, 40);
  const log = (target: string, detail = "") => logActivity(access.id, `graph.${action}`, target, detail, projectId);

  switch (action) {
    case "create_connection": {
      const name = text(payload.name, 80);
      if (name.length < 2) throw new GraphError("نام Connection باید حداقل ۲ کاراکتر باشد.");
      const count = await sql`SELECT COUNT(*)::int AS total FROM graph_connections WHERE project_id = ${projectId}` as unknown as Row[];
      if (Number(count[0]?.total || 0) >= MAX_CONNECTIONS) throw new GraphError("سقف تعداد Connection پروژه تکمیل شده است.", 409);
      const id = randomUUID();
      await sql`
        INSERT INTO graph_connections (id, project_id, name, description)
        VALUES (${id}, ${projectId}, ${name}, ${text(payload.description, 300)})
      `;
      await log(id, name);
      return { connectionId: id };
    }

    case "update_connection": {
      const id = text(payload.connectionId, 80);
      const current = await getConnection(projectId, id);
      const name = text(payload.name, 80);
      if (name.length < 2) throw new GraphError("نام Connection باید حداقل ۲ کاراکتر باشد.");
      const enabled = bool(payload.enabled, Boolean(current.enabled));
      const deliveryMode = oneOf(payload.deliveryMode, ["manual", "auto"] as const, str(current.delivery_mode) === "auto" ? "auto" : "manual");
      if (enabled && !current.enabled) {
        await ensureWorkflowSchema();
        const conflicts = await findOwnershipConflicts(projectId, id, await publishedSourceIds(projectId, id));
        if (conflicts.length) throw new GraphError(ownershipMessage(conflicts), 409);
      }
      await sql`
        UPDATE graph_connections
        SET name = ${name}, description = ${text(payload.description, 300)}, enabled = ${enabled},
            delivery_mode = ${deliveryMode}, updated_at = NOW()
        WHERE id = ${id} AND project_id = ${projectId}
      `;
      await log(id, `${name} · ${deliveryMode}${enabled ? "" : " · disabled"}`);
      return {};
    }

    case "release_unassigned": {
      const id = text(payload.connectionId, 80);
      const current = await getConnection(projectId, id);
      await ensureWorkflowSchema();
      const sourceIds = await publishedSourceIds(projectId, id);
      if (!current.enabled || sourceIds.length === 0) throw new GraphError("ابتدا Connection را منتشر و فعال کن.", 409);
      const rows = await sql`
        UPDATE articles
        SET status = 'discovered', attempt_count = 0, error_message = NULL, updated_at = NOW()
        WHERE project_id = ${projectId} AND id IN (
          SELECT id FROM articles
          WHERE project_id = ${projectId} AND status = 'unassigned'
            AND origin_source_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(sourceIds)}::jsonb))
          ORDER BY COALESCE(published_at, created_at) DESC
          LIMIT 50
        )
        RETURNING id
      `;
      await log(id, `${rows.length} released`);
      return { released: rows.length };
    }

    case "delete_connection": {
      const id = text(payload.connectionId, 80);
      const rows = await sql`DELETE FROM graph_connections WHERE id = ${id} AND project_id = ${projectId} RETURNING id`;
      if (!rows.length) throw new GraphError("Connection پیدا نشد.", 404);
      await log(id);
      return {};
    }

    case "create_component": {
      const kindRaw = text(payload.kind, 20);
      if (!isKind(kindRaw)) throw new GraphError("نوع مؤلفه معتبر نیست.");
      const kind = kindRaw;
      const name = text(payload.name, 100);
      if (!name) throw new GraphError("نام مؤلفه را وارد کن.");
      const input = obj(payload.config);
      const id = randomUUID();
      let ref: string | null = null;
      let cfg: Cfg = {};

      if (kind === "source") {
        const telegram = input.sourceKind === "telegram";
        if (telegram) await ensureChannelSchema();
        const raw = text(input.feedUrl, 2000);
        const safe = telegram ? await inspectChannel(raw, projectId, access.id) : await assertSafeFeedUrl(raw);
        const interval = intIn(input.pollIntervalMinutes, 1, 10_080, 10);
        ref = randomUUID();
        await sql`
          INSERT INTO news_sources (
            id, project_id, name, kind, feed_url, enabled, poll_interval_minutes,
            include_keywords, exclude_keywords, retention_days, next_fetch_at
          ) VALUES (
            ${ref}, ${projectId}, ${name}, ${telegram ? "telegram" : "rss"}, ${safe.toString()}, TRUE, ${interval},
            '[]'::jsonb, '[]'::jsonb, NULL, NOW()
          )
        `;
      } else if (kind === "destination") {
        const chatId = text(input.chatId, 64);
        if (!validChatId(chatId)) throw new GraphError("شناسه چت معتبر نیست. از @username یا شناسه عددی استفاده کن.");
        const defaults = await sql`
          SELECT id FROM destinations WHERE project_id = ${projectId} AND is_default = TRUE AND enabled = TRUE LIMIT 1
        `;
        ref = randomUUID();
        await sql`
          INSERT INTO destinations (id, project_id, name, kind, chat_id, enabled, is_default)
          VALUES (${ref}, ${projectId}, ${name}, 'telegram', ${chatId}, TRUE, ${defaults.length === 0})
        `;
      } else {
        cfg = await sanitizeComponentConfig(kind, input, projectId);
      }

      await sql`
        INSERT INTO graph_components (id, project_id, kind, name, ref_id, config)
        VALUES (${id}, ${projectId}, ${kind}, ${name}, ${ref}, ${JSON.stringify(cfg)}::jsonb)
      `;
      await log(id, `${kind}:${name}`);
      return { componentId: id };
    }

    case "update_component": {
      const comp = await getComponent(projectId, text(payload.componentId, 80));
      const kind = str(comp.kind) as NodeKind;
      const name = text(payload.name, 100) || str(comp.name);
      const ref = str(comp.ref_id);
      if (ref) {
        if (kind === "source") await sql`UPDATE news_sources SET name = ${name}, updated_at = NOW() WHERE id = ${ref} AND project_id = ${projectId}`;
        if (kind === "destination") await sql`UPDATE destinations SET name = ${name}, updated_at = NOW() WHERE id = ${ref} AND project_id = ${projectId}`;
        if (kind === "ai_agent") await sql`UPDATE ai_profiles SET name = ${name}, updated_at = NOW() WHERE id = ${ref} AND project_id = ${projectId}`;
        await sql`UPDATE graph_components SET name = ${name}, updated_at = NOW() WHERE id = ${str(comp.id)}`;
      } else {
        const cfg = await sanitizeComponentConfig(kind, obj(payload.config), projectId);
        await sql`
          UPDATE graph_components SET name = ${name}, config = ${JSON.stringify(cfg)}::jsonb, updated_at = NOW()
          WHERE id = ${str(comp.id)} AND project_id = ${projectId}
        `;
      }
      await log(str(comp.id), name);
      return {};
    }

    case "delete_component": {
      const comp = await getComponent(projectId, text(payload.componentId, 80));
      if (comp.ref_id) throw new GraphError("این مؤلفه به یک منبع، مقصد یا پروفایل موجود وصل است؛ از صفحه‌ی مربوط بایگانی یا حذفش کن.", 409);
      const used = await sql`SELECT 1 FROM graph_nodes WHERE component_id = ${str(comp.id)} LIMIT 1`;
      if (used.length) throw new GraphError("این مؤلفه هنوز در یک Connection استفاده می‌شود.", 409);
      await sql`DELETE FROM graph_components WHERE id = ${str(comp.id)} AND project_id = ${projectId}`;
      await log(str(comp.id));
      return {};
    }

    case "add_node": {
      const connectionId = text(payload.connectionId, 80);
      await getConnection(projectId, connectionId);
      const comp = await getComponent(projectId, text(payload.componentId, 80));
      const kind = str(comp.kind) as NodeKind;
      const count = await sql`SELECT COUNT(*)::int AS total FROM graph_nodes WHERE connection_id = ${connectionId}` as unknown as Row[];
      if (Number(count[0]?.total || 0) >= MAX_NODES) throw new GraphError("سقف تعداد مراحل این Connection تکمیل شده است.", 409);
      const duplicate = await sql`SELECT 1 FROM graph_nodes WHERE connection_id = ${connectionId} AND component_id = ${str(comp.id)} LIMIT 1`;
      if (duplicate.length) throw new GraphError("این مؤلفه قبلاً در همین Connection استفاده شده است.", 409);

      const parentId = text(payload.parentNodeId, 80);
      let parent: Awaited<ReturnType<typeof getNodeInfo>> | null = null;
      if (kind === "source") {
        if (parentId) throw new GraphError("منبع نقطه‌ی شروع است و ورودی نمی‌گیرد.");
      } else {
        if (!parentId) throw new GraphError("ابتدا یک مرحله‌ی مبدأ انتخاب کن.");
        parent = await getNodeInfo(projectId, parentId);
        if (parent.connection_id !== connectionId) throw new GraphError("مرحله‌ی مبدأ به این Connection تعلق ندارد.");
        if (!KIND_META[parent.kind].next.includes(kind)) throw new GraphError("این نوع مرحله بعد از مرحله‌ی انتخاب‌شده مجاز نیست.");
      }

      const nodeConfig = await sanitizeNodeConfig(kind, obj(payload.config), projectId);
      const nodeId = randomUUID();
      await sql`
        INSERT INTO graph_nodes (id, project_id, connection_id, component_id, config, position)
        VALUES (
          ${nodeId}, ${projectId}, ${connectionId}, ${str(comp.id)}, ${JSON.stringify(nodeConfig)}::jsonb,
          COALESCE((SELECT MAX(position) + 1 FROM graph_nodes WHERE connection_id = ${connectionId}), 0)
        )
      `;
      if (parent) {
        const branch: Branch = parent.kind === "rule" || parent.kind === "jev"
          ? oneOf(payload.branch, ["pass", "fail"] as const, "pass")
          : "always";
        await sql`
          INSERT INTO graph_edges (id, project_id, connection_id, from_node, to_node, branch)
          VALUES (${randomUUID()}, ${projectId}, ${connectionId}, ${parent.id}, ${nodeId}, ${branch})
        `;
      }
      await log(nodeId, str(comp.name));
      return { nodeId };
    }

    case "update_node": {
      const node = await getNodeInfo(projectId, text(payload.nodeId, 80));
      const cfg = await sanitizeNodeConfig(node.kind, { ...node.config, ...obj(payload.config) }, projectId);
      await sql`UPDATE graph_nodes SET config = ${JSON.stringify(cfg)}::jsonb WHERE id = ${node.id} AND project_id = ${projectId}`;
      await log(node.id);
      return {};
    }

    case "remove_node": {
      const nodeId = text(payload.nodeId, 80);
      const rows = await sql`DELETE FROM graph_nodes WHERE id = ${nodeId} AND project_id = ${projectId} RETURNING id`;
      if (!rows.length) throw new GraphError("مرحله پیدا نشد.", 404);
      await log(nodeId);
      return {};
    }

    case "connect": {
      const from = await getNodeInfo(projectId, text(payload.fromNodeId, 80));
      const to = await getNodeInfo(projectId, text(payload.toNodeId, 80));
      if (from.connection_id !== to.connection_id) throw new GraphError("هر دو مرحله باید در یک Connection باشند.");
      if (from.id === to.id) throw new GraphError("یک مرحله نمی‌تواند به خودش وصل شود.");
      if (to.kind === "source") throw new GraphError("منبع ورودی نمی‌گیرد.");
      if (!KIND_META[from.kind].next.includes(to.kind)) throw new GraphError("اتصال این دو نوع مرحله مجاز نیست.");
      const edges = await sql`
        SELECT from_node, to_node FROM graph_edges WHERE connection_id = ${from.connection_id}
      ` as unknown as Row[];
      const pairs = edges.map((edge) => [str(edge.from_node), str(edge.to_node)] as [string, string]);
      if (reaches(pairs, to.id, from.id)) throw new GraphError("این اتصال یک چرخه‌ی بی‌نهایت می‌سازد.", 409);
      const branch: Branch = from.kind === "rule" || from.kind === "jev"
        ? oneOf(payload.branch, ["pass", "fail"] as const, "pass")
        : "always";
      try {
        await sql`
          INSERT INTO graph_edges (id, project_id, connection_id, from_node, to_node, branch)
          VALUES (${randomUUID()}, ${projectId}, ${from.connection_id}, ${from.id}, ${to.id}, ${branch})
        `;
      } catch (error) {
        if (error instanceof Error && /duplicate/i.test(error.message)) throw new GraphError("این اتصال از قبل وجود دارد.", 409);
        throw error;
      }
      await log(from.id, to.id);
      return {};
    }

    case "disconnect": {
      const rows = await sql`
        DELETE FROM graph_edges WHERE id = ${text(payload.edgeId, 80)} AND project_id = ${projectId} RETURNING id
      `;
      if (!rows.length) throw new GraphError("اتصال پیدا نشد.", 404);
      await log(text(payload.edgeId, 80));
      return {};
    }

    case "link_connections": {
      const fromNode = await getNodeInfo(projectId, text(payload.fromNodeId, 80));
      const toConnectionId = text(payload.toConnectionId, 80);
      await getConnection(projectId, toConnectionId);
      if (fromNode.connection_id === toConnectionId) throw new GraphError("Connection نمی‌تواند به خودش لینک شود.");
      const links = await sql`
        SELECT from_connection_id, to_connection_id FROM graph_links WHERE project_id = ${projectId}
      ` as unknown as Row[];
      const pairs = links.map((link) => [str(link.from_connection_id), str(link.to_connection_id)] as [string, string]);
      if (reaches(pairs, toConnectionId, fromNode.connection_id)) {
        throw new GraphError("این ارتباط بین Connectionها یک چرخه می‌سازد.", 409);
      }
      try {
        await sql`
          INSERT INTO graph_links (id, project_id, from_connection_id, from_node_id, to_connection_id)
          VALUES (${randomUUID()}, ${projectId}, ${fromNode.connection_id}, ${fromNode.id}, ${toConnectionId})
        `;
      } catch (error) {
        if (error instanceof Error && /duplicate/i.test(error.message)) throw new GraphError("این ارتباط از قبل وجود دارد.", 409);
        throw error;
      }
      await log(fromNode.id, toConnectionId);
      return {};
    }

    case "unlink": {
      const rows = await sql`
        DELETE FROM graph_links WHERE id = ${text(payload.linkId, 80)} AND project_id = ${projectId} RETURNING id
      `;
      if (!rows.length) throw new GraphError("ارتباط پیدا نشد.", 404);
      await log(text(payload.linkId, 80));
      return {};
    }

    case "save_bot": {
      const role = oneOf(payload.role, ["publisher", "downloader"] as const, "publisher");
      const name = text(payload.name, 100);
      if (!name) throw new GraphError("نام Bot را وارد کن.");
      const botId = text(payload.botId, 80);
      const existingRows = botId
        ? await sql`
            SELECT id, role, token_encrypted, username FROM graph_bots WHERE id = ${botId} AND project_id = ${projectId} LIMIT 1
          ` as unknown as Row[]
        : [];
      const existing = existingRows[0];
      if (botId && !existing) throw new GraphError("Bot پیدا نشد.", 404);
      if (existing && existing.role !== role) throw new GraphError("نقش Bot بعد از ساخت قابل تغییر نیست.");

      const token = text(payload.token, 500);
      let encrypted: string | null = existing ? str(existing.token_encrypted) || null : null;
      let username = existing ? str(existing.username) : "";
      let cfg: Cfg = {};
      let transport = "telegram_bot_api";

      if (token) {
        if (!encryptionReady()) throw new GraphError("APP_ENCRYPTION_KEY در محیط فعلی تنظیم نشده است.", 503);
      }

      if (role === "publisher") {
        if (!existing && !token) throw new GraphError("توکن Bot انتشار الزامی است.");
        if (token) {
          const me = await telegramCall<{ username?: string }>(token, "getMe", {}, 10_000);
          username = me.username || "";
          encrypted = encryptSecret(token);
        }
      } else {
        const input = obj(payload.config);
        if (str(input.transport) === "telegram") {
          const chatRef = text(input.chatRef, 64);
          if (!validChatId(chatRef)) throw new GraphError("شناسه عددی یا @username بات دانلودر معتبر نیست.");
          transport = "telegram_bot";
          encrypted = null;
          cfg = {
            transport: "telegram",
            chatRef,
            template: text(input.template, 200) || "{url}",
            waitSeconds: intIn(input.waitSeconds, 20, 900, 180),
            platforms: text(input.platforms, 200).split(/[\s,،]+/).map((entry) => entry.toLowerCase()).filter(Boolean).slice(0, 10)
          };
        } else {
          transport = "http_api";
          const endpoint = (await assertSafeFeedUrl(text(input.endpoint, 2000))).toString();
          const authHeader = text(input.authHeader, 40) || "authorization";
          if (!/^[A-Za-z0-9-]{1,40}$/.test(authHeader)) throw new GraphError("نام هدر احراز هویت معتبر نیست.");
          cfg = {
            endpoint,
            method: oneOf(input.method, ["GET", "POST"] as const, "POST"),
            authHeader,
            authScheme: text(input.authScheme, 30),
            requestField: text(input.requestField, 60) || "url",
            resultPath: text(input.resultPath, 120) || "url",
            echoPath: text(input.echoPath, 120),
            timeoutSeconds: intIn(input.timeoutSeconds, 3, 20, 15)
          };
          if (token) encrypted = encryptSecret(token);
        }
      }

      const id = existing ? str(existing.id) : randomUUID();
      await sql`
        INSERT INTO graph_bots (id, project_id, name, role, transport, token_encrypted, username, config, enabled, updated_at)
        VALUES (
          ${id}, ${projectId}, ${name}, ${role}, ${transport}, ${encrypted}, ${username},
          ${JSON.stringify(cfg)}::jsonb, ${bool(payload.enabled, true)}, NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name, token_encrypted = EXCLUDED.token_encrypted, username = EXCLUDED.username,
          config = EXCLUDED.config, enabled = EXCLUDED.enabled,
          health_status = NULL, health_detail = NULL, health_checked_at = NULL, updated_at = NOW()
        WHERE graph_bots.project_id = EXCLUDED.project_id
      `;
      await log(id, `${role}:${name}`);
      return { botId: id };
    }

    case "delete_bot": {
      const botId = text(payload.botId, 80);
      if ((await botUsageCount(projectId, botId)) > 0) throw new GraphError("این Bot هنوز در یک Connection استفاده می‌شود.", 409);
      const rows = await sql`DELETE FROM graph_bots WHERE id = ${botId} AND project_id = ${projectId} RETURNING id`;
      if (!rows.length) throw new GraphError("Bot پیدا نشد.", 404);
      await log(botId);
      return {};
    }

    case "check_bot": {
      const health = await checkBot(projectId, text(payload.botId, 80));
      return { health };
    }

    case "test_downloader": {
      const url = classifyUrl(text(payload.url, 2000));
      if (!url) throw new GraphError("آدرس معتبر نیست.");
      const botId = text(payload.botId, 80);
      const telegram = (await loadTelegramBots(projectId)).find((bot) => bot.id === botId);
      if (telegram) {
        const id = await startProbe(projectId, telegram, url.url);
        return { run: { ok: false, fileUrl: "", verified: false, reason: `درخواست آزمایشی ثبت شد (${id}). نتیجه را در صفحهٔ «کارهای رسانه» ببین.` } };
      }
      const spec = await loadDownloaderSpec(projectId, botId);
      return { run: await runDownloader(spec, url.url) };
    }

    case "check": {
      const connectionId = text(payload.connectionId, 80);
      await getConnection(projectId, connectionId);
      const deep = payload.deep === true;
      const rows = await sql`
        SELECT n.config AS node_config, c.id AS comp_id, c.kind, c.ref_id, c.config AS comp_config
        FROM graph_nodes n INNER JOIN graph_components c ON c.id = n.component_id
        WHERE n.connection_id = ${connectionId} AND n.project_id = ${projectId}
      ` as unknown as Row[];
      const tasks: Array<Promise<unknown>> = [];
      const doneComponents = new Set<string>();
      const botIds = new Set<string>();
      for (const row of rows) {
        const kind = str(row.kind);
        const compId = str(row.comp_id);
        const cfg = obj(row.node_config);
        if (kind === "source" && row.ref_id && !doneComponents.has(compId)) {
          doneComponents.add(compId);
          tasks.push(checkSource(projectId, compId, str(row.ref_id)));
        }
        if (kind === "destination") {
          const botId = str(cfg.publisherBotId);
          if (row.ref_id && !doneComponents.has(compId)) {
            doneComponents.add(compId);
            tasks.push(checkDestination(projectId, compId, str(row.ref_id), botId));
          }
          if (botId && botId !== "system") botIds.add(botId);
        }
        if (kind === "media") for (const route of routesOf(cfg)) if (route.botId) botIds.add(route.botId);
        if (deep && kind === "ai_agent" && !doneComponents.has(compId)) {
          const profileId = str(row.ref_id) || str(obj(row.comp_config).profileId);
          if (profileId) {
            doneComponents.add(compId);
            tasks.push(checkAgent(projectId, compId, profileId));
          }
        }
      }
      for (const botId of botIds) tasks.push(checkBot(projectId, botId));
      await Promise.allSettled(tasks.slice(0, 16));
      await log(connectionId, deep ? "deep" : "fast");
      return {};
    }

    case "emergency_stop": {
      await sql`UPDATE workspace_projects SET status = 'paused', updated_at = NOW() WHERE id = ${projectId} AND status = 'active'`;
      await sql`
        INSERT INTO project_settings (project_id, setting_key, value, updated_at)
        VALUES (${projectId}, 'global_kill_switch', ${JSON.stringify(true)}::jsonb, NOW())
        ON CONFLICT (project_id, setting_key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `;
      const paused = await sql`
        UPDATE graph_runs SET status = 'paused', lease_until = NULL, updated_at = NOW()
        WHERE project_id = ${projectId} AND mode = 'live' AND status IN ('queued', 'running', 'waiting')
        RETURNING id
      `;
      await log(projectId, `${paused.length} runs paused`);
      return { pausedRuns: paused.length };
    }

    case "resume_all": {
      const resumed = await sql`
        UPDATE graph_runs SET status = 'queued', resume_at = NULL, lease_until = NULL, updated_at = NOW()
        WHERE project_id = ${projectId} AND mode = 'live' AND status = 'paused'
        RETURNING id
      `;
      await sql`
        INSERT INTO project_settings (project_id, setting_key, value, updated_at)
        VALUES (${projectId}, 'global_kill_switch', ${JSON.stringify(false)}::jsonb, NOW())
        ON CONFLICT (project_id, setting_key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `;
      await sql`UPDATE workspace_projects SET status = 'active', updated_at = NOW() WHERE id = ${projectId} AND status = 'paused'`;
      await log(projectId, `${resumed.length} runs resumed`);
      return { resumedRuns: resumed.length };
    }

    case "quick_connection": {
      const name = text(payload.name, 80);
      if (name.length < 2) throw new GraphError("نام Connection باید حداقل ۲ کاراکتر باشد.");
      const sourceIds = idList(payload.sourceComponentIds, 20);
      const destinationIds = idList(payload.destinationComponentIds, 20);
      const agentId = text(payload.agentComponentId, 80);
      if (sourceIds.length === 0 || destinationIds.length === 0) throw new GraphError("حداقل یک منبع و یک مقصد انتخاب کن.");
      const count = await sql`SELECT COUNT(*)::int AS total FROM graph_connections WHERE project_id = ${projectId}` as unknown as Row[];
      if (Number(count[0]?.total || 0) >= MAX_CONNECTIONS) throw new GraphError("سقف تعداد Connection پروژه تکمیل شده است.", 409);

      const wanted = [...sourceIds, ...destinationIds, ...(agentId ? [agentId] : [])];
      const found = await sql`
        SELECT id, kind FROM graph_components
        WHERE project_id = ${projectId} AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(wanted)}::jsonb))
      ` as unknown as Row[];
      const kinds = new Map(found.map((row) => [str(row.id), str(row.kind)] as [string, string]));
      const invalid =
        sourceIds.some((id) => kinds.get(id) !== "source") ||
        destinationIds.some((id) => kinds.get(id) !== "destination") ||
        Boolean(agentId && kinds.get(agentId) !== "ai_agent");
      if (invalid) throw new GraphError("مؤلفه‌های انتخاب‌شده معتبر نیستند.");

      const runtime = { retries: 1, timeoutSeconds: 0, onError: "fail" };
      const deliveryMode = payload.deliveryMode === "auto" ? "auto" : "manual";
      const connectionId = randomUUID();
      const sourceNodes = sourceIds.map((componentId) => ({ id: randomUUID(), component_id: componentId, config: { runtime, locals: {} } }));
      const agentNode = agentId ? { id: randomUUID(), component_id: agentId, config: { runtime, locals: {} } } : null;
      const destinationNodes = destinationIds.map((componentId) => ({
        id: randomUUID(),
        component_id: componentId,
        config: { publisherBotId: "", mode: "publish", runtime, locals: {} }
      }));
      const nodes = [...sourceNodes, ...(agentNode ? [agentNode] : []), ...destinationNodes].map((node, index) => ({ ...node, position: index }));
      const edges: Array<{ id: string; from_node: string; to_node: string }> = [];
      for (const source of sourceNodes) {
        if (agentNode) edges.push({ id: randomUUID(), from_node: source.id, to_node: agentNode.id });
        else for (const destination of destinationNodes) edges.push({ id: randomUUID(), from_node: source.id, to_node: destination.id });
      }
      if (agentNode) for (const destination of destinationNodes) edges.push({ id: randomUUID(), from_node: agentNode.id, to_node: destination.id });

      await sql.transaction((tx) => [
        tx`
          INSERT INTO graph_connections (id, project_id, name, description, delivery_mode)
          VALUES (${connectionId}, ${projectId}, ${name}, ${text(payload.description, 300)}, ${deliveryMode})
        `,
        tx`
          INSERT INTO graph_nodes (id, project_id, connection_id, component_id, config, position)
          SELECT x.id, ${projectId}, ${connectionId}, x.component_id, x.config, x.position
          FROM jsonb_to_recordset(${JSON.stringify(nodes)}::jsonb) AS x(id text, component_id text, config jsonb, position int)
        `,
        tx`
          INSERT INTO graph_edges (id, project_id, connection_id, from_node, to_node, branch)
          SELECT x.id, ${projectId}, ${connectionId}, x.from_node, x.to_node, 'always'
          FROM jsonb_to_recordset(${JSON.stringify(edges)}::jsonb) AS x(id text, from_node text, to_node text)
        `
      ]);
      await log(connectionId, name);
      return { connectionId };
    }

    case "media_plan": {
      const node = await getNodeInfo(projectId, text(payload.nodeId, 80));
      if (node.kind !== "media") throw new GraphError("این مرحله از نوع رسانه نیست.");
      const item = classifyUrl(text(payload.url, 2000));
      if (!item) throw new GraphError("آدرس معتبر نیست.");
      const botRows = await sql`
        SELECT id, name, enabled FROM graph_bots WHERE project_id = ${projectId} AND role = 'downloader'
      ` as unknown as Row[];
      const bots = new Map(botRows.map((row) => [str(row.id), { id: str(row.id), name: str(row.name), enabled: Boolean(row.enabled) }]));
      const maxMb = intIn(node.comp_config.maxDirectMb, 1, 20, 20);
      const plan = await planMedia([item], routesOf(node.config), bots, {
        preferDirect: bool(node.comp_config.preferDirectUrl, true),
        maxMb
      });
      let run: unknown = null;
      if (payload.run === true && plan[0]?.method === "downloader") {
        run = await runDownloader(await loadDownloaderSpec(projectId, plan[0].botId), item.url, maxMb);
      }
      return { plan, run };
    }

    default:
      throw new GraphError("عملیات ناشناخته است.");
  }
}
