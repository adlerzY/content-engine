import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/access";
import { getHandler } from "@/lib/workflow/registry";
import { mergeItems, normalizeItem } from "@/lib/workflow/nodes";
import { renderString, renderValue, text } from "@/lib/workflow/template";
import { ensureWorkflowSchema } from "@/lib/workflow/schema";
import {
  buildRefs,
  getVersionGraph,
  loadDraftGraph,
  loadVariableValues,
  resetFailedSteps
} from "@/lib/workflow/store";
import { sanitizeLocals } from "@/lib/workflow/node-config";
import { validateGraph as validateFlat, hasErrors as hasFlatErrors } from "@/lib/workflow/validate";
import { asObject, isoOrNull, isRecord, jsonParam, sleep, toMs } from "@/lib/workflow/util";
import {
  WorkflowError,
  type ArticleCtx,
  type Branch,
  type Cfg,
  type FlatEdge,
  type FlatGraph,
  type FlatNode,
  type Item,
  type NodeContext,
  type RunMode,
  type Scope,
  type StepStatus
} from "@/lib/workflow/types";

type Step = {
  nodeId: string;
  status: StepStatus;
  attempts: number;
  input: Item | null;
  output: Item | null;
  branch: Branch | null;
  error: string | null;
  meta: Cfg;
  nextAttemptAt: number | null;
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  continued: boolean;
};

type RunRecord = {
  id: string;
  project_id: string;
  connection_id: string;
  version_id: string | null;
  article_id: string | null;
  trigger: string;
  mode: RunMode;
  input: unknown;
  snapshot: unknown;
  options: unknown;
};

export type RunOutcome = { status: string; progressed: boolean; failed: boolean; more: boolean; busy: boolean; message?: string };

const MAX_PARALLEL = 4;
const LEASE_SECONDS = 60;
const INPUT_CLIP = 30_000;

function emptyStep(nodeId: string): Step {
  return { nodeId, status: "pending", attempts: 0, input: null, output: null, branch: null, error: null, meta: {}, nextAttemptAt: null, startedAt: null, finishedAt: null, durationMs: null, continued: false };
}

function isResolved(step: Step): boolean {
  return step.status === "success" || step.status === "skipped" || (step.status === "failed" && step.continued);
}

function edgeActive(edge: FlatEdge, parent: Step): boolean {
  const usable = parent.status === "success" || (parent.status === "failed" && parent.continued);
  if (!usable) return false;
  return edge.branch === "always" || edge.branch === parent.branch;
}

function makeRedactor(secrets: string[]) {
  const values = secrets.filter((value) => value.length >= 4).sort((a, b) => b.length - a.length);
  const redactText = (value: string): string => values.reduce((current, secret) => current.split(secret).join("••••"), value);
  const redactJson = (value: unknown): unknown => {
    if (value === null || value === undefined) return null;
    if (values.length === 0) return value;
    return JSON.parse(redactText(JSON.stringify(value))) as unknown;
  };
  return { redactText, redactJson };
}

type Redactor = ReturnType<typeof makeRedactor>;

function clip(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  const serialized = JSON.stringify(value);
  return serialized.length > INPUT_CLIP ? { truncated: true, size: serialized.length, preview: serialized.slice(0, 2000) } : value;
}

async function persistStep(run: RunRecord, node: FlatNode, step: Step, redact: Redactor): Promise<void> {
  await db()`
    INSERT INTO graph_run_steps (
      run_id, node_id, project_id, kind, name, status, attempts, input, output, branch, error, meta,
      next_attempt_at, started_at, finished_at, duration_ms
    ) VALUES (
      ${run.id}, ${node.id}, ${run.project_id}, ${node.kind}, ${node.name}, ${step.status}, ${step.attempts},
      ${jsonParam(redact.redactJson(clip(step.input)))}::jsonb, ${jsonParam(redact.redactJson(step.output))}::jsonb,
      ${step.branch}, ${step.error ? redact.redactText(step.error).slice(0, 1000) : null},
      ${jsonParam(redact.redactJson({ ...step.meta, continued: step.continued || undefined }))}::jsonb,
      ${isoOrNull(step.nextAttemptAt)}::timestamptz, ${isoOrNull(step.startedAt)}::timestamptz,
      ${isoOrNull(step.finishedAt)}::timestamptz, ${step.durationMs}
    )
    ON CONFLICT (run_id, node_id) DO UPDATE SET
      status = EXCLUDED.status, attempts = EXCLUDED.attempts, input = EXCLUDED.input, output = EXCLUDED.output,
      branch = EXCLUDED.branch, error = EXCLUDED.error, meta = EXCLUDED.meta,
      next_attempt_at = EXCLUDED.next_attempt_at, started_at = EXCLUDED.started_at,
      finished_at = EXCLUDED.finished_at, duration_ms = EXCLUDED.duration_ms
  `;
}

async function loadSteps(runId: string, graph: FlatGraph): Promise<Map<string, Step>> {
  const rows = await db()`
    SELECT node_id, status, attempts, input, output, branch, error, meta, next_attempt_at, started_at, finished_at, duration_ms
    FROM graph_run_steps WHERE run_id = ${runId}
  ` as unknown as Array<Record<string, unknown>>;
  const map = new Map<string, Step>();
  for (const node of graph.nodes) map.set(node.id, emptyStep(node.id));
  for (const row of rows) {
    const id = String(row.node_id);
    if (!map.has(id)) continue;
    const meta = asObject(row.meta);
    map.set(id, {
      nodeId: id,
      status: String(row.status) as StepStatus,
      attempts: Number(row.attempts) || 0,
      input: row.input ? asObject(row.input) : null,
      output: row.output ? asObject(row.output) : null,
      branch: row.branch ? String(row.branch) as Branch : null,
      error: row.error ? String(row.error) : null,
      meta,
      nextAttemptAt: toMs(row.next_attempt_at),
      startedAt: toMs(row.started_at),
      finishedAt: toMs(row.finished_at),
      durationMs: row.duration_ms === null || row.duration_ms === undefined ? null : Number(row.duration_ms),
      continued: meta.continued === true
    });
  }
  return map;
}

async function resolveGraph(run: RunRecord): Promise<FlatGraph> {
  if (run.version_id) {
    const graph = await getVersionGraph(run.project_id, run.version_id);
    if (!graph) throw new Error("نسخه منتشرشده‌ی این اجرا پیدا نشد.");
    return graph;
  }
  const snapshot = asObject(run.snapshot) as unknown as FlatGraph;
  if (!Array.isArray(snapshot.nodes) || !Array.isArray(snapshot.edges)) throw new Error("Snapshot اجرا معتبر نیست.");
  return snapshot;
}

async function loadArticleCtx(run: RunRecord): Promise<ArticleCtx | null> {
  if (!run.article_id) return null;
  const rows = await db()`
    SELECT id, origin_source_id, origin_source_name FROM articles WHERE id = ${run.article_id} AND project_id = ${run.project_id} LIMIT 1
  ` as unknown as Array<Record<string, unknown>>;
  const row = rows[0];
  if (!row) return null;
  return { id: String(row.id), sourceId: row.origin_source_id ? String(row.origin_source_id) : null, sourceName: row.origin_source_name ? String(row.origin_source_name) : null };
}

function raceTimeout<T>(promise: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error("مهلت اجرای مرحله به پایان رسید."));
    }, ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (reason) => { clearTimeout(timer); reject(reason); }
    );
  });
}

async function runInterrupted(runId: string): Promise<boolean> {
  const rows = await db()`SELECT status FROM graph_runs WHERE id = ${runId} LIMIT 1` as unknown as Array<{ status: string }>;
  return !rows[0] || rows[0].status === "cancelled" || rows[0].status === "paused";
}

async function failRun(run: RunRecord, message: string): Promise<void> {
  const sql = db();
  await sql`
    UPDATE graph_runs SET status = 'failed', error = ${message.slice(0, 1000)}, finished_at = NOW(), lease_until = NULL, resume_at = NULL, updated_at = NOW()
    WHERE id = ${run.id} AND status IN ('running', 'queued', 'waiting')
  `;
  if (run.mode === "live" && run.article_id) {
    await sql`
      UPDATE articles SET status = 'processing_failed', error_message = ${message.slice(0, 500)}, updated_at = NOW()
      WHERE id = ${run.article_id} AND project_id = ${run.project_id} AND status = 'processing'
    `;
    await logActivity(null, "workflow.run.failed", run.id, message.slice(0, 300), run.project_id);
  }
}

type Intent = { destinationId: string; botId: string; mode: "publish" | "review" };

function collectIntents(graph: FlatGraph, steps: Map<string, Step>): { intents: Intent[]; item: Item | null } {
  const intents: Intent[] = [];
  let item: Item | null = null;
  const destinations = graph.nodes.filter((node) => node.kind === "destination").sort((a, b) => a.position - b.position);
  for (const node of destinations) {
    const step = steps.get(node.id);
    if (!step || step.status !== "success") continue;
    const raw = step.meta.intent;
    if (!isRecord(raw)) continue;
    if (!item && step.output) item = step.output;
    const destinationId = text(raw.destinationId);
    if (destinationId && !intents.some((entry) => entry.destinationId === destinationId)) {
      intents.push({ destinationId, botId: text(raw.botId), mode: raw.mode === "review" ? "review" : "publish" });
    }
  }
  return { intents, item };
}

async function handoff(run: RunRecord, graph: FlatGraph, steps: Map<string, Step>): Promise<Cfg> {
  const sql = db();
  const articleId = run.article_id;
  if (!articleId) throw new Error("اجرای زنده بدون خبر مرتبط است.");

  const current = await sql`
    SELECT status FROM articles WHERE id = ${articleId} AND project_id = ${run.project_id} LIMIT 1
  ` as unknown as Array<{ status: string }>;
  if (!current[0]) throw new Error("خبر مرتبط با این اجرا پیدا نشد.");
  if (current[0].status !== "processing") return { resumed: true, articleStatus: current[0].status };

  const { intents, item } = collectIntents(graph, steps);
  const rootName = graph.nodes.find((node) => node.connectionId === graph.rootConnectionId)?.connectionName || "Workflow";
  if (!item || intents.length === 0) {
    await sql`
      UPDATE articles SET status = 'filtered', error_message = ${`Workflow «${rootName}» این خبر را به هیچ مقصدی نرساند.`}, updated_at = NOW()
      WHERE id = ${articleId} AND project_id = ${run.project_id} AND status = 'processing'
    `;
    return { filtered: true };
  }

  const title = text(item.title).trim().slice(0, 180);
  const body = (text(item.body) || text(item.excerpt)).trim().slice(0, 2800);
  if (!title || !body) throw new Error("خروجی نهایی Workflow عنوان یا متن معتبر ندارد.");
  const aiUsed = graph.nodes.some((node) => {
    const step = steps.get(node.id);
    return node.kind === "ai_agent" && step?.status === "success" && typeof step.meta.provider === "string";
  });
  const aiMode = aiUsed ? "gemini" : "original";
  const media = Array.isArray(item.media) ? item.media as Array<Record<string, unknown>> : [];
  const firstImage = media.find((entry) => entry.kind === "image");
  const image = firstImage ? text(firstImage.url) : null;
  const mediaJson = JSON.stringify(media);

  const modeRows = await sql`
    SELECT delivery_mode FROM graph_connections
    WHERE id = ${run.connection_id} AND project_id = ${run.project_id} LIMIT 1
  ` as unknown as Array<{ delivery_mode: string }>;
  const killRows = await sql`
    SELECT value FROM project_settings
    WHERE project_id = ${run.project_id} AND setting_key = 'global_kill_switch' LIMIT 1
  ` as unknown as Array<{ value: unknown }>;
  const killed = killRows[0]?.value === true || killRows[0]?.value === "true";
  const publish = !killed && modeRows[0]?.delivery_mode === "auto" && !intents.some((entry) => entry.mode === "review");

  const targets = JSON.stringify(intents.map((entry) => ({ destination_id: entry.destinationId, bot_id: entry.botId })));

  if (publish) {
    const enabled = await sql`
      SELECT COUNT(*)::int AS total FROM destinations
      WHERE project_id = ${run.project_id} AND enabled = TRUE
        AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(intents.map((entry) => entry.destinationId))}::jsonb))
    ` as unknown as Array<{ total: number }>;
    if (!Number(enabled[0]?.total || 0)) throw new Error("هیچ‌یک از مقصدهای Workflow فعال نیست.");
    const rows = await sql`
      WITH moved AS (
        UPDATE articles
        SET status = 'scheduled', draft_title = ${title}, draft_body = ${body}, ai_mode = ${aiMode},
            image_url = COALESCE(${image}::text, image_url), workflow_media = ${mediaJson}::jsonb,
            error_message = NULL, updated_at = NOW()
        WHERE id = ${articleId} AND project_id = ${run.project_id} AND status = 'processing'
        RETURNING id, project_id
      )
      INSERT INTO article_deliveries (article_id, destination_id, project_id, origin, status, attempts, error_message, queued_at, updated_at, bot_id)
      SELECT moved.id, t.destination_id, moved.project_id, 'auto', 'queued', 0, NULL, NOW(), NOW(), NULLIF(t.bot_id, '')
      FROM moved
      CROSS JOIN jsonb_to_recordset(${targets}::jsonb) AS t(destination_id text, bot_id text)
      INNER JOIN destinations d ON d.id = t.destination_id AND d.project_id = moved.project_id AND d.enabled = TRUE
      ON CONFLICT (article_id, destination_id) DO NOTHING
      RETURNING destination_id
    `;
    if (!rows.length) throw new Error("ثبت ارسال‌ها انجام نشد؛ وضعیت خبر تغییر کرده است.");
    return { mode: "publish", destinations: rows.length };
  }

  await sql.transaction((tx) => [
    tx`DELETE FROM article_workflow_targets WHERE article_id = ${articleId} AND project_id = ${run.project_id}`,
    tx`
      INSERT INTO article_workflow_targets (article_id, project_id, destination_id, bot_id)
      SELECT ${articleId}, ${run.project_id}, t.destination_id, COALESCE(t.bot_id, '')
      FROM jsonb_to_recordset(${targets}::jsonb) AS t(destination_id text, bot_id text)
      ON CONFLICT DO NOTHING
    `,
    tx`
      UPDATE articles
      SET status = 'review_sending', draft_title = ${title}, draft_body = ${body}, ai_mode = ${aiMode},
          image_url = COALESCE(${image}::text, image_url), workflow_media = ${mediaJson}::jsonb,
          error_message = NULL, updated_at = NOW() - INTERVAL '1 day'
      WHERE id = ${articleId} AND project_id = ${run.project_id} AND status = 'processing'
    `
  ]);
  return { mode: "review", destinations: intents.length };
}

async function yieldRun(run: RunRecord): Promise<void> {
  await db()`
    UPDATE graph_runs SET status = 'queued', lease_until = NULL, resume_at = NULL, updated_at = NOW()
    WHERE id = ${run.id} AND status = 'running'
  `;
}

async function parkRun(run: RunRecord, wake: number): Promise<void> {
  await db()`
    UPDATE graph_runs SET status = 'waiting', lease_until = NULL, resume_at = ${new Date(wake).toISOString()}::timestamptz, updated_at = NOW()
    WHERE id = ${run.id} AND status = 'running'
  `;
}

function stepTimeoutMs(node: FlatNode): number {
  const handler = getHandler(node.kind);
  const seconds = node.runtime.timeoutSeconds || handler?.defaultTimeoutSeconds || 10;
  return Math.min(seconds * 1000, 18_000);
}

async function claimRun(projectId: string, runId: string | null): Promise<RunRecord | null> {
  const rows = await db()`
    WITH candidate AS (
      SELECT id FROM graph_runs
      WHERE project_id = ${projectId}
        AND (${runId}::text IS NULL OR id = ${runId})
        AND (
          (status = 'queued' AND (resume_at IS NULL OR resume_at <= NOW()))
          OR (status = 'waiting' AND (resume_at IS NULL OR resume_at <= NOW()))
          OR (status = 'running' AND lease_until IS NOT NULL AND lease_until < NOW())
        )
        AND (
          mode <> 'live'
          OR EXISTS (SELECT 1 FROM graph_connections AS gc WHERE gc.id = graph_runs.connection_id AND gc.enabled = TRUE)
        )
      ORDER BY CASE WHEN mode = 'live' THEN 0 ELSE 1 END, created_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE graph_runs AS r
    SET status = 'running', lease_until = NOW() + make_interval(secs => ${LEASE_SECONDS}),
        started_at = COALESCE(r.started_at, NOW()), resume_at = NULL, updated_at = NOW()
    FROM candidate
    WHERE r.id = candidate.id
    RETURNING r.id, r.project_id, r.connection_id, r.version_id, r.article_id, r.trigger, r.mode, r.input, r.snapshot, r.options
  ` as unknown as RunRecord[];
  return rows[0] || null;
}

export async function hasDueRuns(projectId: string): Promise<boolean> {
  await ensureWorkflowSchema();
  const rows = await db()`
    SELECT EXISTS (
      SELECT 1 FROM graph_runs
      WHERE project_id = ${projectId}
        AND (
          (status = 'queued' AND (resume_at IS NULL OR resume_at <= NOW()))
          OR (status = 'waiting' AND (resume_at IS NULL OR resume_at <= NOW()))
          OR (status = 'running' AND lease_until IS NOT NULL AND lease_until < NOW())
        )
        AND (
          mode <> 'live'
          OR EXISTS (SELECT 1 FROM graph_connections AS gc WHERE gc.id = graph_runs.connection_id AND gc.enabled = TRUE)
        )
    ) AS more
  ` as unknown as Array<{ more: boolean }>;
  return Boolean(rows[0]?.more);
}

async function executeRun(run: RunRecord, until: number): Promise<RunOutcome> {
  const sql = db();
  let progressed = false;
  try {
    const graph = await resolveGraph(run);
    const article = await loadArticleCtx(run);
    const variables = await loadVariableValues(run.project_id, [...new Set(graph.nodes.map((node) => node.connectionId))]);
    const redact = makeRedactor(variables.allSecrets);
    await sql`UPDATE graph_run_steps SET status = 'pending' WHERE run_id = ${run.id} AND status = 'running'`;
    const steps = await loadSteps(run.id, graph);
    const options = asObject(run.options);
    const mock = options.mock === true;
    const rootInput = normalizeItem(asObject(run.input));
    const nodes = new Map(graph.nodes.map((node) => [node.id, node] as [string, FlatNode]));
    const incoming = new Map<string, FlatEdge[]>();
    for (const edge of graph.edges) {
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue;
      incoming.set(edge.to, [...(incoming.get(edge.to) || []), edge]);
    }

    const runStep = async (node: FlatNode, timeoutMs: number): Promise<void> => {
      const step = steps.get(node.id) as Step;
      const handler = getHandler(node.kind);
      if (!handler) {
        step.status = "failed";
        step.error = `نوع مرحله «${node.kind}» پشتیبانی نمی‌شود.`;
        step.finishedAt = Date.now();
        await persistStep(run, node, step, redact);
        return;
      }

      const active = (incoming.get(node.id) || [])
        .map((edge) => ({ edge, parent: steps.get(edge.from) as Step }))
        .filter((entry) => entry.parent && edgeActive(entry.edge, entry.parent))
        .map((entry) => ({
          nodeId: entry.edge.from,
          name: nodes.get(entry.edge.from)?.name || "",
          branch: entry.edge.branch,
          output: entry.parent.output || {}
        }));
      const baseInput: Item = active.length === 0 ? rootInput : active.length === 1 ? active[0].output : mergeItems(active.map((entry) => entry.output));

      step.attempts += 1;
      step.status = "running";
      step.startedAt = Date.now();
      step.finishedAt = null;
      step.durationMs = null;
      step.error = null;
      step.nextAttemptAt = null;
      step.input = baseInput;
      await persistStep(run, node, step, redact);

      const controller = new AbortController();
      try {
        const scope: Scope = {
          item: baseInput,
          input: baseInput,
          vars: { ...variables.varsFor(node.connectionId), ...(isRecord(baseInput.vars) ? baseInput.vars : {}) },
          article: { id: article?.id ?? null, sourceId: article?.sourceId ?? null, sourceName: article?.sourceName ?? null },
          run: { id: run.id, mode: run.mode },
          local: {}
        };
        if (node.kind === "http") scope.secrets = variables.secretsFor(node.connectionId);
        const locals = sanitizeLocals(node.config.locals);
        const localScope = scope.local as Record<string, unknown>;
        for (const [name, template] of Object.entries(locals)) localScope[name] = renderValue(template, scope);

        const ctx: NodeContext = {
          projectId: run.project_id,
          runId: run.id,
          mode: run.mode,
          mock,
          dryRun: run.mode === "test",
          article,
          node,
          config: node.config,
          input: baseInput,
          inputs: active,
          scope,
          render: (value: string) => renderString(value, scope),
          deadline: Date.now() + timeoutMs,
          signal: controller.signal
        };
        const result = await raceTimeout(handler.execute(ctx), timeoutMs, controller);
        step.output = normalizeItem(result.output);
        step.meta = result.meta || {};
        step.branch = handler.branching ? (result.branch ?? "fail") : null;
        step.status = result.skip ? "skipped" : "success";
        step.finishedAt = Date.now();
        step.durationMs = step.finishedAt - (step.startedAt || step.finishedAt);
      } catch (error) {
        const message = error instanceof Error ? error.message : "خطای نامشخص در اجرای مرحله.";
        const flagged = error && typeof error === "object" && "retryable" in error ? (error as { retryable?: boolean }).retryable : undefined;
        const waitMs = error && typeof error === "object" && "waitMs" in error ? Number((error as { waitMs?: unknown }).waitMs) : 0;
        step.error = message;
        step.finishedAt = Date.now();
        step.durationMs = step.finishedAt - (step.startedAt || step.finishedAt);
        if (waitMs > 0) {
          step.status = "waiting";
          step.attempts = Math.max(0, step.attempts - 1);
          step.error = null;
          step.finishedAt = null;
          step.durationMs = null;
          step.nextAttemptAt = Date.now() + waitMs;
        } else if (flagged !== false && step.attempts <= node.runtime.retries) {
          step.status = "waiting";
          step.nextAttemptAt = Date.now() + Math.min(300, 5 * 2 ** (step.attempts - 1)) * 1000;
        } else {
          step.status = "failed";
          step.continued = node.runtime.onError === "continue";
          if (step.continued) {
            step.output = baseInput;
            step.branch = handler.branching ? "fail" : null;
          }
        }
      }
      await persistStep(run, node, step, redact);
    };

    let ranAny = false;
    for (;;) {
      if (await runInterrupted(run.id)) return { status: "interrupted", progressed, failed: false, more: false, busy: false };
      await sql`
        UPDATE graph_runs SET lease_until = NOW() + make_interval(secs => ${LEASE_SECONDS}), updated_at = NOW()
        WHERE id = ${run.id} AND status = 'running'
      `;

      const broken = graph.nodes.find((node) => {
        const step = steps.get(node.id);
        return Boolean(step && step.status === "failed" && !step.continued);
      });
      if (broken) {
        const brokenStep = steps.get(broken.id) as Step;
        for (const node of graph.nodes) {
          const step = steps.get(node.id) as Step;
          if (step.status === "pending" || step.status === "waiting") {
            step.status = "skipped";
            step.error = "run_failed";
            step.finishedAt = Date.now();
            await persistStep(run, node, step, redact);
          }
        }
        const message = `مرحله «${broken.name}» ناموفق بود: ${redact.redactText(brokenStep.error || "")}`;
        await failRun(run, message);
        return { status: "failed", progressed: true, failed: true, more: false, busy: false, message };
      }

      const ready: FlatNode[] = [];
      let changed = false;
      let wake: number | null = null;
      for (const node of graph.nodes) {
        const step = steps.get(node.id) as Step;
        if (step.status === "waiting") {
          if (!step.nextAttemptAt || step.nextAttemptAt <= Date.now()) ready.push(node);
          else wake = wake === null ? step.nextAttemptAt : Math.min(wake, step.nextAttemptAt);
          continue;
        }
        if (step.status !== "pending") continue;
        const parents = incoming.get(node.id) || [];
        if (parents.length === 0) {
          ready.push(node);
          continue;
        }
        const states = parents.map((edge) => steps.get(edge.from) as Step);
        if (!states.every(isResolved)) continue;
        if (parents.some((edge, index) => edgeActive(edge, states[index]))) {
          ready.push(node);
        } else {
          step.status = "skipped";
          step.error = null;
          step.finishedAt = Date.now();
          await persistStep(run, node, step, redact);
          changed = true;
          progressed = true;
        }
      }
      if (changed) continue;

      if (ready.length === 0) {
        if (wake === null) break;
        const wait = wake - Date.now();
        if (wait <= 4_000 && until - Date.now() > wait + 1_500) {
          await sleep(Math.max(0, wait));
          continue;
        }
        await parkRun(run, wake);
        return { status: "waiting", progressed, failed: false, more: false, busy: false };
      }

      const batch = ready.slice(0, MAX_PARALLEL);
      const remaining = until - Date.now();
      const need = Math.max(...batch.map(stepTimeoutMs));
      if (remaining < 1_500 || (ranAny && remaining < need)) {
        await yieldRun(run);
        return { status: "queued", progressed, failed: false, more: true, busy: false };
      }
      await Promise.all(batch.map((node) => runStep(node, Math.min(stepTimeoutMs(node), remaining))));
      ranAny = true;
      progressed = true;
    }

    for (const node of graph.nodes) {
      const step = steps.get(node.id) as Step;
      if (step.status === "pending") {
        step.status = "skipped";
        step.finishedAt = Date.now();
        await persistStep(run, node, step, redact);
      }
    }

    let result: Cfg;
    if (run.mode === "live") {
      try {
        result = await handoff(run, graph, steps);
      } catch (error) {
        const message = error instanceof Error ? error.message : "تحویل خروجی Workflow ناموفق بود.";
        await failRun(run, message);
        return { status: "failed", progressed: true, failed: true, more: false, busy: false, message };
      }
    } else {
      const collected = collectIntents(graph, steps);
      result = { item: collected.item, intents: collected.intents, delivered: false };
    }

    await sql`
      UPDATE graph_runs
      SET status = 'success', output = ${jsonParam(redact.redactJson(result))}::jsonb, error = NULL,
          finished_at = NOW(), lease_until = NULL, resume_at = NULL, updated_at = NOW()
      WHERE id = ${run.id} AND status = 'running'
    `;
    return { status: "success", progressed: true, failed: false, more: true, busy: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : "خطای ناشناخته در اجرای Workflow.";
    await failRun(run, message);
    return { status: "failed", progressed, failed: true, more: false, busy: false, message };
  }
}

export async function tickWorkflows(projectId: string, budgetMs = 15_000): Promise<{ executed: number; failed: boolean; more: boolean }> {
  await ensureWorkflowSchema();
  const until = Date.now() + budgetMs;
  let executed = 0;
  let failed = false;
  while (until - Date.now() > 2_500) {
    const run = await claimRun(projectId, null);
    if (!run) break;
    const outcome = await executeRun(run, until);
    executed += 1;
    if (outcome.failed) failed = true;
  }
  return { executed, failed, more: await hasDueRuns(projectId) };
}

export async function executeSpecificRun(projectId: string, runId: string, budgetMs = 14_000): Promise<RunOutcome | null> {
  await ensureWorkflowSchema();
  const run = await claimRun(projectId, runId);
  if (!run) return null;
  return executeRun(run, Date.now() + budgetMs);
}

type NewRun = {
  projectId: string;
  connectionId: string;
  versionId: string | null;
  snapshot: FlatGraph | null;
  articleId: string | null;
  trigger: string;
  mode: RunMode;
  input: Item;
  options: Cfg;
  dedupKey: string | null;
};

async function createRun(input: NewRun): Promise<{ id: string; created: boolean }> {
  const id = randomUUID();
  const rows = await db()`
    INSERT INTO graph_runs (id, project_id, connection_id, version_id, article_id, trigger, mode, status, dedup_key, input, snapshot, options)
    VALUES (
      ${id}, ${input.projectId}, ${input.connectionId}, ${input.versionId}, ${input.articleId}, ${input.trigger}, ${input.mode},
      'queued', ${input.dedupKey}, ${JSON.stringify(input.input)}::jsonb,
      ${input.snapshot ? JSON.stringify(input.snapshot) : null}::jsonb, ${JSON.stringify(input.options)}::jsonb
    )
    ON CONFLICT (project_id, dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
    RETURNING id
  `;
  if (rows.length) return { id, created: true };
  const existing = await db()`
    SELECT id FROM graph_runs WHERE project_id = ${input.projectId} AND dedup_key = ${input.dedupKey} LIMIT 1
  ` as unknown as Array<{ id: string }>;
  if (!existing[0]) throw new Error("ثبت اجرا انجام نشد.");
  return { id: existing[0].id, created: false };
}

export async function startLiveRunForArticle(
  projectId: string,
  articleId: string,
  workflow: { connectionId: string; versionId: string }
): Promise<string> {
  await ensureWorkflowSchema();
  const rows = await db()`
    SELECT link, source_title, source_excerpt, image_url, published_at, origin_source_name
    FROM articles WHERE id = ${articleId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Array<Record<string, unknown>>;
  const row = rows[0];
  if (!row) throw new Error("خبر پیدا نشد.");
  const excerpt = text(row.source_excerpt);
  const published = toMs(row.published_at);
  const created = await createRun({
    projectId,
    connectionId: workflow.connectionId,
    versionId: workflow.versionId,
    snapshot: null,
    articleId,
    trigger: "article",
    mode: "live",
    input: {
      title: text(row.source_title),
      excerpt,
      body: excerpt,
      link: text(row.link),
      imageUrl: row.image_url ? text(row.image_url) : null,
      sourceName: row.origin_source_name ? text(row.origin_source_name) : "",
      publishedAt: isoOrNull(published),
      vars: {}
    },
    options: {},
    dedupKey: `article:${articleId}`
  });
  if (!created.created) {
    const existing = await db()`SELECT status FROM graph_runs WHERE id = ${created.id} LIMIT 1` as unknown as Array<{ status: string }>;
    const status = existing[0]?.status || "";
    if (status === "failed") await resetFailedSteps(created.id, projectId);
    else if (status === "success" || status === "cancelled") throw new Error("اجرای قبلی این خبر پایان یافته است.");
  }
  return created.id;
}

export async function startTestRun(
  projectId: string,
  connectionId: string,
  actorId: number,
  input: {
    source: "draft" | "published";
    mock: boolean;
    sample: { title: string; excerpt: string; link: string; imageUrl: string; sourceName: string };
  }
): Promise<string> {
  await ensureWorkflowSchema();
  const sql = db();
  let versionId: string | null = null;
  let snapshot: FlatGraph | null = null;

  if (input.source === "published") {
    const rows = await sql`
      SELECT published_version_id FROM graph_connections WHERE id = ${connectionId} AND project_id = ${projectId} LIMIT 1
    ` as unknown as Array<{ published_version_id: string | null }>;
    if (!rows[0]) throw new WorkflowError("Connection پیدا نشد.", 404);
    versionId = rows[0].published_version_id;
    if (!versionId) throw new WorkflowError("این Connection هنوز منتشر نشده است.", 409);
  } else {
    snapshot = await loadDraftGraph(projectId, connectionId, "draft");
    const issues = validateFlat(snapshot, await buildRefs(projectId));
    if (hasFlatErrors(issues)) {
      const first = issues.find((issue) => issue.level === "error");
      throw new WorkflowError(`اجرای آزمایشی ممکن نیست: ${first?.message || "گراف نامعتبر است."}`, 422, issues);
    }
  }

  const title = input.sample.title.trim().slice(0, 500);
  if (!title) throw new WorkflowError("عنوان نمونه را وارد کن.");
  const excerpt = input.sample.excerpt.trim().slice(0, 6000);
  const created = await createRun({
    projectId,
    connectionId,
    versionId,
    snapshot,
    articleId: null,
    trigger: "test",
    mode: "test",
    input: {
      title,
      excerpt,
      body: excerpt,
      link: input.sample.link.trim().slice(0, 2000),
      imageUrl: input.sample.imageUrl.trim().slice(0, 2000) || null,
      sourceName: input.sample.sourceName.trim().slice(0, 200),
      vars: {}
    },
    options: { mock: input.mock, actor: actorId },
    dedupKey: null
  });
  return created.id;
}
