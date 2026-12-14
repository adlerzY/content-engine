"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Badge, Gate, Modal, Shell, Switch, Toast, useConfirm } from "@/components/ui";
import { BoardSkeleton } from "@/components/loading";
import { apiFetch, useResource } from "@/lib/client-api";
import { useTelegram } from "@/lib/use-telegram";
import {
  KIND_META,
  STATUS_LABEL,
  depthsOf,
  type Branch,
  type Cfg,
  type GraphComponent,
  type GraphConnection,
  type GraphNode,
  type NodeKind,
  type Snapshot
} from "@/lib/graph-types";
import type { OverviewConnection, OverviewSnapshot, OverviewSource } from "@/lib/overview";
import dynamic from "next/dynamic";
import { TONE } from "./tone";
import { DeskHeader, QueueSummary } from "@/components/desk-header";
import { ConnectionList } from "./connection-list";
import type { QuickValues } from "./quick-connect";
import "./overview.css";
import "./pipeline.css";
import "./connections.css";

const ConnectionGuide = dynamic(() => import("./connection-guide").then((module) => module.ConnectionGuide), { ssr: false });
const GraphCanvas = dynamic(() => import("./graph-canvas").then((module) => module.GraphCanvas), { ssr: false, loading: () => <BoardSkeleton /> });
const AddStepModal = dynamic(() => import("./add-step").then((module) => module.AddStepModal), { ssr: false });
const NodePanel = dynamic(() => import("./node-panel").then((module) => module.NodePanel), { ssr: false });
const BotsPanel = dynamic(() => import("./bots-panel").then((module) => module.BotsPanel), { ssr: false });
const WorkflowPanel = dynamic(() => import("./workflow-panel").then((module) => module.WorkflowPanel), { ssr: false });
const QuickConnect = dynamic(() => import("./quick-connect").then((module) => module.QuickConnect), { ssr: false });

type Result = Record<string, unknown> & { ok: boolean };
type ConnectionForm = { id: string; name: string; description: string };
type PanelState = { connectionId: string; tab: "publish" | "test" | "runs" | "vars"; runId?: string };

const RUN_LABEL: Record<string, string> = {
  queued: "در صف",
  running: "در حال اجرا",
  waiting: "منتظر",
  paused: "متوقف",
  success: "موفق",
  failed: "ناموفق",
  cancelled: "لغو شد"
};
const FIELD_LABEL: Record<string, string> = { tags: "برچسب", any: "عنوان/متن", title: "عنوان", excerpt: "متن", body: "متن" };
const OP_LABEL: Record<string, string> = { contains: "شامل", not_contains: "شامل نباشد", starts_with: "شروع با", regex: "regex" };

const fa = (value: number) => Number(value || 0).toLocaleString("fa-IR");
const rtf = new Intl.RelativeTimeFormat("fa", { numeric: "auto" });

function ago(value: string | null | undefined): string {
  if (!value) return "—";
  const diff = Date.parse(value) - Date.now();
  if (Number.isNaN(diff)) return "—";
  if (Math.abs(diff) < 45_000) return "همین حالا";
  const minutes = Math.round(diff / 60_000);
  if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
  const hours = Math.round(diff / 3_600_000);
  if (Math.abs(hours) < 48) return rtf.format(hours, "hour");
  return rtf.format(Math.round(diff / 86_400_000), "day");
}

function levelsOf(item: GraphConnection): GraphNode[][] {
  const depth = depthsOf(item.nodes.map((node) => node.id), item.edges.map((edge) => [edge.from_node, edge.to_node] as [string, string]));
  const sorted = [...item.nodes].sort((a, b) => (depth.get(a.id) || 0) - (depth.get(b.id) || 0) || a.position - b.position);
  const out: GraphNode[][] = [];
  let last = -1;
  for (const node of sorted) {
    const level = depth.get(node.id) || 0;
    if (level !== last) {
      out.push([]);
      last = level;
    }
    out[out.length - 1].push(node);
  }
  return out;
}

export function OverviewClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState("");
  const [toast, setToast] = useState<{ tone: "ok" | "error"; message: string } | null>(null);
  const [view, setView] = useState<"overview" | "flow">("overview");
  const [connectionId, setConnectionId] = useState("");
  const [nodeId, setNodeId] = useState("");
  const [zoom, setZoom] = useState(1);
  const [addCtx, setAddCtx] = useState<{ parent: string | null; key: number } | null>(null);
  const [botsOpen, setBotsOpen] = useState(false);
  const [panel, setPanel] = useState<PanelState | null>(null);
  const [form, setForm] = useState<ConnectionForm | null>(null);
  const [testFor, setTestFor] = useState<string | null>(null);
  const [testSource, setTestSource] = useState<"draft" | "published">("published");
  const [testMock, setTestMock] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [expanded, setExpanded] = useState("");
  const [manage, setManage] = useState(false);
  const detailed = Boolean(expanded || view === "flow" || panel);
  const needGraph = detailed || manage || botsOpen || quickOpen || Boolean(form);

  const base = `/api/projects/${encodeURIComponent(projectId)}`;
  const endpoint = `${base}/graph`;
  const projectBase = `/projects/${encodeURIComponent(projectId)}`;

  const graph = useResource<Snapshot>(
    initData && needGraph ? `graph:${projectId}` : null,
    () => apiFetch<Snapshot>(endpoint, { initData, projectId }),
    20_000
  );
  const overview = useResource<OverviewSnapshot>(
    initData ? `overview:${projectId}` : null,
    () => apiFetch<OverviewSnapshot>(`${base}/overview?view=${detailed ? "details" : "summary"}`, { initData, projectId }),
    10_000
  );
  const data = graph.data ?? null;
  const live = overview.data ?? null;
  const { mutate: mutateGraph } = graph;
  const { reload: reloadOverview } = overview;
  // Retain the visible summary while loading node statistics and version hashes.
  useEffect(() => {
    if (detailed && live?.detailed === false) void reloadOverview();
  }, [detailed, live?.detailed, reloadOverview]);

  const compById = useMemo(
    () => new Map((data?.components ?? []).map((item) => [item.id, item] as [string, GraphComponent])),
    [data]
  );
  const opsById = useMemo(
    () => new Map((live?.connections ?? []).map((item) => [item.id, item] as [string, OverviewConnection])),
    [live]
  );
  const sourcesById = useMemo(
    () => new Map((live?.sources ?? []).map((item) => [item.id, item] as [string, OverviewSource])),
    [live]
  );

  const connection = useMemo(
    () => data?.connections.find((item) => item.id === connectionId) ?? data?.connections[0] ?? null,
    [data, connectionId]
  );
  const node = connection?.nodes.find((item) => item.id === nodeId) ?? null;
  const can = (permission: string) => Boolean((live?.permissions ?? data?.permissions)?.includes(permission));
  const canEdit = can("rules.manage");

  const refreshGraph = useCallback(async () => {
    if (!initData) return;
    const fresh = await apiFetch<Snapshot>(endpoint, { initData, projectId });
    mutateGraph(() => fresh);
  }, [endpoint, initData, mutateGraph, projectId]);

  const refreshAll = useCallback(() => {
    if (needGraph) void refreshGraph().catch(() => undefined);
    void reloadOverview();
  }, [needGraph, refreshGraph, reloadOverview]);

  const act = useCallback(async (action: string, values: Record<string, unknown> = {}): Promise<Result | null> => {
    setBusy(true);
    try {
      const result = await apiFetch<Result>(endpoint, { method: "POST", initData, projectId, body: { action, ...values } });
      await refreshGraph();
      void reloadOverview();
      return result;
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "عملیات انجام نشد." });
      return null;
    } finally {
      setBusy(false);
    }
  }, [endpoint, initData, projectId, refreshGraph, reloadOverview]);

  const flow = useCallback(
    <T,>(body: Record<string, unknown>) => apiFetch<T>(`${base}/workflow`, { method: "POST", initData, projectId, body }),
    [base, initData, projectId]
  );

  const tracking = Boolean(live?.totals.processing || live?.totals.scheduled || live?.connections.some((item) => item.counts.active));
  useEffect(() => {
    if (!initData) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void reloadOverview();
    };
    const timer = tracking ? window.setInterval(tick, 30_000) : undefined;
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [initData, reloadOverview, tracking]);

  useEffect(() => {
    if (connection && connection.id !== connectionId) setConnectionId(connection.id);
  }, [connection, connectionId]);

  function openDetails(id: string, focusNode = "") {
    setExpanded(id);
    setConnectionId(id);
    setNodeId(focusNode);
    setView("flow");
  }

  async function addNode(componentId: string, branch: Branch) {
    if (!connection || !addCtx) return;
    const result = await act("add_node", {
      connectionId: connection.id,
      componentId,
      parentNodeId: addCtx.parent || undefined,
      branch
    });
    if (result) {
      setAddCtx(null);
      if (typeof result.nodeId === "string") setNodeId(result.nodeId);
    }
  }

  async function createComponent(kind: NodeKind, name: string, config: Cfg): Promise<string | null> {
    const result = await act("create_component", { kind, name, config });
    return result && typeof result.componentId === "string" ? result.componentId : null;
  }

  async function submitConnection(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    const existing = form.id ? data?.connections.find((item) => item.id === form.id) : undefined;
    const result = form.id
      ? await act("update_connection", {
          connectionId: form.id,
          name: form.name,
          description: form.description,
          enabled: existing?.enabled ?? true,
          deliveryMode: existing?.delivery_mode ?? "manual"
        })
      : await act("create_connection", { name: form.name, description: form.description });
    if (!result) return;
    setForm(null);
    if (!form.id && typeof result.connectionId === "string") openDetails(result.connectionId);
  }

  async function setEnabled(item: GraphConnection, value: boolean) {
    await act("update_connection", {
      connectionId: item.id,
      name: item.name,
      description: item.description,
      enabled: value,
      deliveryMode: item.delivery_mode
    });
  }

  async function setMode(item: GraphConnection, mode: "manual" | "auto") {
    if (mode === item.delivery_mode) return;
    if (mode === "auto") {
      const confirmed = await ask({
        title: `انتشار خودکار «${item.name}» فعال شود؟`,
        description: live?.automaticAllowed
          ? "مقصدهایی که روی «همیشه بازبینی» هستند همچنان تأیید انسانی می‌خواهند. سایر مقصدها به‌صورت خودکار در صف انتشار قرار می‌گیرند."
          : "این انتخاب ذخیره می‌شود. تا زمانی که ارسال خودکار در تنظیمات پروژه مجاز نشود، خروجی‌ها برای بازبینی می‌روند.",
        confirmLabel: "فعال‌سازی خودکار",
        danger: true
      });
      if (!confirmed) return;
    }
    await act("update_connection", {
      connectionId: item.id,
      name: item.name,
      description: item.description,
      enabled: item.enabled,
      deliveryMode: mode
    });
  }

  async function runCheck(item: GraphConnection, deep = false) {
    setBusy(true);
    try {
      await apiFetch<Result>(endpoint, { method: "POST", initData, projectId, body: { action: "check", connectionId: item.id, deep } });
      const fresh = await apiFetch<Snapshot>(endpoint, { initData, projectId });
      mutateGraph(() => fresh);
      void reloadOverview();
      const target = fresh.connections.find((entry) => entry.id === item.id);
      const bad = target ? target.nodes.filter((node) => node.health.status === "error") : [];
      setToast(bad.length
        ? { tone: "error", message: `${fa(bad.length)} مرحله مشکل دارد: ${bad.map((node) => node.name).slice(0, 3).join("، ")}` }
        : { tone: "ok", message: "همه مراحل این Connection سالم‌اند." });
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "بررسی انجام نشد." });
    } finally {
      setBusy(false);
    }
  }

  async function checkAll() {
    if (!data || busy) return;
    setBusy(true);
    try {
      const queue = [...data.connections];
      const worker = async () => {
        while (queue.length) {
          const item = queue.shift();
          if (item) await apiFetch<Result>(endpoint, { method: "POST", initData, projectId, body: { action: "check", connectionId: item.id } }).catch(() => null);
        }
      };
      await Promise.all([worker(), worker()]);
      const fresh = await apiFetch<Snapshot>(endpoint, { initData, projectId });
      mutateGraph(() => fresh);
      void reloadOverview();
      const broken = fresh.connections.reduce((sum, entry) => sum + entry.nodes.filter((node) => node.health.status === "error").length, 0);
      setToast(broken
        ? { tone: "error", message: `${fa(broken)} مرحله در Connectionها قطع یا دارای خطا است.` }
        : { tone: "ok", message: "همه Connectionها سالم‌اند." });
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "بررسی انجام نشد." });
    } finally {
      setBusy(false);
    }
  }

  async function emergencyStop() {
    const confirmed = await ask({
      title: "توقف فوری کل پروژه؟",
      description: "دریافت خبر، پردازش، ارسال به مقصدها و انتشار خودکار متوقف می‌شود و اجراهای در جریان نگه داشته می‌شوند. با «ادامه کار» همه‌چیز از همان‌جا ادامه پیدا می‌کند.",
      confirmLabel: "توقف فوری",
      danger: true
    });
    if (!confirmed) return;
    const result = await act("emergency_stop");
    if (result) setToast({ tone: "ok", message: `پروژه متوقف شد؛ ${fa(Number(result.pausedRuns || 0))} اجرا نگه داشته شد.` });
  }

  async function resumeAll() {
    const result = await act("resume_all");
    if (result) setToast({ tone: "ok", message: `کار ادامه پیدا کرد؛ ${fa(Number(result.resumedRuns || 0))} اجرا دوباره در صف قرار گرفت.` });
  }

  async function submitQuick(values: QuickValues): Promise<boolean> {
    const created = await act("quick_connection", values);
    if (!created || typeof created.connectionId !== "string") return false;
    const id = created.connectionId;
    try {
      await flow({ action: "publish", connectionId: id, note: "ساخت سریع" });
      setToast({ tone: "ok", message: "Connection ساخته و منتشر شد." });
    } catch (reason) {
      setToast({ tone: "error", message: `Connection ساخته شد ولی منتشر نشد: ${reason instanceof Error ? reason.message : ""}` });
    }
    await refreshGraph();
    void reloadOverview();
    openDetails(id);
    return true;
  }

  async function removeConnection(item: GraphConnection) {
    const confirmed = await ask({
      title: `Connection «${item.name}» حذف شود؟`,
      description: "مراحل و اتصال‌های این Connection حذف می‌شوند. منبع‌ها، مقصدها و بات‌ها دست‌نخورده می‌مانند.",
      confirmLabel: "حذف",
      danger: true
    });
    if (!confirmed) return;
    if (await act("delete_connection", { connectionId: item.id })) {
      setConnectionId("");
      setExpanded("");
      setView("overview");
    }
  }

  async function releaseUnassigned(item: GraphConnection) {
    const result = await act("release_unassigned", { connectionId: item.id });
    if (result) setToast({ tone: "ok", message: `${fa(Number(result.released || 0))} خبر برای پردازش آزاد شد.` });
  }

  async function runTest(event: FormEvent) {
    event.preventDefault();
    if (!testFor) return;
    const id = testFor;
    setPending(`${id}:test`);
    try {
      const result = await flow<{ runId: string }>({ action: "quick_test", connectionId: id, source: testSource, mock: testMock });
      setTestFor(null);
      setPanel({ connectionId: id, tab: "runs", runId: result.runId });
      void reloadOverview();
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "اجرای آزمایشی انجام نشد." });
    } finally {
      setPending("");
    }
  }

  async function retryRun(id: string, runId: string) {
    setPending(`${id}:retry`);
    try {
      await flow({ action: "run_retry", connectionId: id, runId });
      setToast({ tone: "ok", message: "اجرا دوباره در صف قرار گرفت." });
      void reloadOverview();
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "تلاش مجدد انجام نشد." });
    } finally {
      setPending("");
    }
  }

  async function createFromSource(source: OverviewSource) {
    if (!data || busy) return;
    const component = data.components.find((item) => item.kind === "source" && item.ref_id === source.id);
    if (!component) {
      setToast({ tone: "error", message: "مؤلفهٔ این منبع هنوز همگام نشده است؛ چند ثانیه بعد دوباره تلاش کن." });
      return;
    }
    const call = (values: Record<string, unknown>) =>
      apiFetch<Record<string, unknown>>(endpoint, { method: "POST", initData, projectId, body: values });
    setBusy(true);
    try {
      const created = await call({ action: "create_connection", name: source.name.slice(0, 80), description: "" });
      const id = String(created.connectionId);
      await call({ action: "add_node", connectionId: id, componentId: component.id });
      await refreshGraph();
      void reloadOverview();
      openDetails(id);
      setToast({ tone: "ok", message: "Connection ساخته شد؛ مراحل بعدی را اضافه کن و منتشرش کن." });
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "ساخت Connection انجام نشد." });
    } finally {
      setBusy(false);
    }
  }

  function nodeText(item: GraphNode): string {
    const component = compById.get(item.component_id);
    const cfg = (component?.config ?? {}) as Cfg;
    if (item.kind === "ai_agent") {
      const profileId = component?.ref_id || String(cfg.profileId || "");
      const profile = data?.profiles.find((entry) => entry.id === profileId);
      return profile ? `${item.name} · ${profile.model_id}` : item.name;
    }
    if (item.kind === "rule") {
      if (Array.isArray(cfg.conditions) && cfg.conditions.length) return `${item.name} · ${cfg.combinator === "or" ? "حداقل یکی از" : "تمام"} ${fa(cfg.conditions.length)} شرط`;
      const field = FIELD_LABEL[String(cfg.field || "any")] || "عنوان/متن";
      const operator = OP_LABEL[String(cfg.operator || "contains")] || String(cfg.operator || "");
      return `${field} ${operator} «${String(cfg.value || "")}»`;
    }
    if (item.kind === "jev") return `${item.name} ≥ ${fa(Number(cfg.threshold ?? 60))}`;
    return item.name;
  }

  function renderConnection(item: GraphConnection) {
    const ops = opsById.get(item.id) ?? null;
    const published = ops?.published ?? null;
    const run = ops?.lastRun ?? null;
    const retryable = run?.mode === "live" && (run.status === "failed" || run.status === "cancelled");
    const levels = levelsOf(item);
    const owned = item.nodes
      .filter((entry) => entry.kind === "source")
      .map((entry) => sourcesById.get(compById.get(entry.component_id)?.ref_id || ""))
      .filter((entry): entry is OverviewSource => Boolean(entry));
    const steps = levels.flat();
    const stepNumber = new Map(steps.map((step, index) => [step.id, fa(index + 1)]));
    // Index incoming branches once, even on large multi-source routes.
    const inputs = new Map<string, GraphConnection["edges"]>();
    for (const edge of item.edges) {
      const bucket = inputs.get(edge.to_node) ?? [];
      bucket.push(edge);
      inputs.set(edge.to_node, bucket);
    }
    const links = data?.links.filter((link) => link.from_connection_id === item.id) ?? [];
    const versionPending = !published || ops?.dirty;
    const problem = steps.find((step) => ["error", "incomplete"].includes(step.health.status));
    const branchName = (id: string) => data?.connections.find((other) => other.id === id)?.name || "کانکشن دیگر";
    const runDetails = () => setPanel({ connectionId: item.id, tab: "runs", runId: run?.id || "" });
    const versions = () => setPanel({ connectionId: item.id, tab: "publish" });
    return (
      <article className="nd-inspect">
        <div className="nd-inspect-head">
          <div>
            <h3>{versionPending ? "مراحل پیش‌نویس" : "مراحل کانکشن"}</h3>
            {live?.detailed && <p>{!published ? "تا انتشار نسخهٔ اول، خبری از این مسیر عبور نمی‌کند." :
              ops?.dirty ? `تغییرات هنوز منتشر نشده‌اند. نسخهٔ ${fa(published.version)} برای اجرای زنده ثبت شده است.` :
              `نسخهٔ ${fa(published.version)}${item.enabled ? "" : " · کانکشن خاموش است"}`}</p>}
          </div>
          <button type="button" className="ce-btn ce-btn-sm" onClick={() => openDetails(item.id)}>
            {canEdit ? steps.length ? "ویرایش مسیر" : "افزودن مرحله" : "نمایش نمودار"}
          </button>
        </div>
        {!!ops?.sharedWith.length && <p>منبع مشترک با {ops.sharedWith.join("، ")}</p>}
        {problem && <button className="nd-problem" onClick={() => openDetails(item.id, problem.id)}>
          بررسی مرحلهٔ {stepNumber.get(problem.id)} · {problem.health.detail || STATUS_LABEL[problem.health.status]}
        </button>}
        {item.issues.slice(0, 2).map((issue) => <p className="nd-problem" key={issue}>{issue}</p>)}
        {steps.length === 0 && <p>برای شروع، یک منبع یا ورودی از کانکشن دیگر انتخاب کن.</p>}
        <ol className="nd-steps">
          {steps.map((step, index) => {
            const incoming = inputs.get(step.id) ?? [];
            const nextLinks = links.filter((link) => link.from_node_id === step.id);
            const stat = live?.nodeStats[step.id];
            const origin = incoming.map((edge) => {
              const number = stepNumber.get(edge.from_node) || "؟";
              return edge.branch === "pass" ? "اگر شرط " + number + " برقرار بود" :
                edge.branch === "fail" ? "اگر شرط " + number + " برقرار نبود" : "از مرحلهٔ " + number;
            });
            const routes = step.kind === "media" && Array.isArray(step.config.routes) ? step.config.routes : [];
            const manual = step.config.mode === "review" || !live?.automaticAllowed || item.delivery_mode === "manual";
            return <li key={step.id}>
              <button type="button" onClick={() => openDetails(item.id, step.id)}>
                <span className="nd-number">{fa(index + 1)}</span>
                <span className="nd-step-text">
                  <strong>{step.kind === "rule" ? "شرط" : KIND_META[step.kind].label}</strong>
                  <span><bdi>{nodeText(step)}</bdi></span>
                  {step.kind === "destination" && <small>{manual ? "نیازمند تأیید" : "ارسال خودکار در صورت مجاز بودن مسیر ورودی"}</small>}
                  {routes.map((route, i) => <small key={i}><bdi>{String(route?.pattern || "سایر موارد")}</bdi> · {route?.mode === "direct" ? "دریافت مستقیم" : "ارسال به بات دانلود"}</small>)}
                  {step.health.status !== "ok" && step.health.status !== "unknown" && <small className="nd-problem">{step.health.detail || STATUS_LABEL[step.health.status]}</small>}
                </span>
                <span className="nd-branch">{origin.join("، ")}</span>
                <Icon name="forward" size={14}/>
              </button>
              {nextLinks.map((link) => <button key={link.id} type="button" className="nd-linked" onClick={() => openDetails(link.to_connection_id)}>
                ادامه در کانکشن «{branchName(link.to_connection_id)}» ←
              </button>)}
              {stat && (stat.failed > 0 || stat.running > 0 || stat.skipped > 0) && <small className="nd-step-stat">
                در ۲۴ ساعت اخیر · {[
                  stat.failed && fa(stat.failed) + " ناموفق", stat.running && fa(stat.running) + " در جریان",
                  stat.skipped && fa(stat.skipped) + " ردشده در مسیر"
                ].filter(Boolean).join("، ")}
              </small>}
            </li>;
          })}
        </ol>
        {ops && ops.unassigned > 0 && <div className="nd-line">
          <span>{fa(ops.unassigned)} خبر از منابع این مسیر هنوز پردازش نشده‌اند.</span>
          {canEdit && item.enabled && published && live?.project.status === "active" &&
            <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void releaseUnassigned(item)}>آزادسازی برای پردازش</button>}
        </div>}
        {run && <div className="nd-line">
          <span>آخرین اجرای {run.mode === "live" ? "زنده" : "آزمایشی"} · {RUN_LABEL[run.status] || run.status} · {ago(run.createdAt)}</span>
          {run.title && <bdi>{run.title}</bdi>}
          <button type="button" className="nd-link" onClick={runDetails}>جزئیات اجرا</button>
          {retryable && canEdit && <button type="button" className="ce-btn ce-btn-sm" disabled={Boolean(pending) || busy} onClick={() => void retryRun(item.id, run.id)}>اجرای مجدد</button>}
        </div>}
        {run?.error && <p className="nd-problem">{run.error}</p>}
        <details className="nd-operations">
          <summary>وضعیت دریافت و اجراهای ۲۴ ساعت اخیر</summary>
          {owned.map((source) => <p key={source.id}><bdi>{source.name}</bdi> · {!source.enabled ? "خاموش" : <>
            آخرین دریافت {ago(source.lastFetchedAt)} · {source.kind === "telegram" ? "وب‌هوک تلگرام" :
            source.nextFetchAt ? "دریافت بعدی " + ago(source.nextFetchAt) : "زمان بعدی مشخص نیست"}
          </>} {source.error && <span className="nd-problem">{source.error}</span>}</p>)}
          {ops && <p>{fa(ops.counts.ok24)} موفق · {fa(ops.counts.failed24)} ناموفق یا لغوشده · {fa(ops.counts.active)} در جریان</p>}
          <button className="nd-link" onClick={runDetails}>تاریخچهٔ اجراها</button>
        </details>
        <div className="nd-line nd-line-actions">
          <button type="button" className="ce-btn ce-btn-sm" onClick={versions}>{versionPending && canEdit ? "بررسی و انتشار نسخه" : "نسخه‌ها"}</button>
          {canEdit && <button type="button" className="ce-btn ce-btn-sm" disabled={Boolean(pending)} onClick={() => setTestFor(item.id)}>آزمایش مسیر</button>}
          {canEdit && <button type="button" className="nd-link" disabled={busy} onClick={() => void runCheck(item)}>بررسی اتصال</button>}
        </div>
        {canEdit && <details className="nd-operations">
          <summary>تنظیمات اجرا و تحویل</summary>
          <div className="cv-ctrl">
            <Switch checked={item.enabled} disabled={busy} onChange={(value) => void setEnabled(item, value)}
              ariaLabel={`روشن یا خاموش بودن ${item.name}`} label={item.enabled ? "روشن" : "خاموش"} />
            <div className="ce-seg" role="group" aria-label="حالت تحویل">
              <button type="button" aria-pressed={item.delivery_mode === "manual"} disabled={busy} onClick={() => void setMode(item, "manual")}>تأیید دستی</button>
              <button type="button" aria-pressed={item.delivery_mode === "auto"} disabled={busy} onClick={() => void setMode(item, "auto")}>خودکار</button>
            </div>
          </div>
        </details>}
        {item.delivery_mode === "auto" && live && !live.automaticAllowed && (
          <Link className="nd-link" href={`${projectBase}/control`}>ارسال خودکار پروژه متوقف است. بررسی تنظیمات ←</Link>
        )}
      </article>
    );
  }

  if (telegramStatus === "outside") return <Gate />;

  const ops = connection ? opsById.get(connection.id) ?? null : null;
  const published = ops?.published ?? null;
  const banner = !connection || !ops
    ? null
    : !published
      ? { tone: "warn", title: "منتشر نشده است؛ هنوز روی هیچ خبری اجرا نمی‌شود", text: "تا وقتی منتشر نشود، خبرهای منبع این Connection «بدون مسیر» می‌مانند.", action: "اعتبارسنجی و انتشار" }
      : !connection.enabled
        ? { tone: "warn", title: "Connection خاموش است", text: "نسخهٔ منتشرشده وجود دارد ولی تا روشن نشود اجرا نمی‌شود.", action: "مشاهده" }
        : ops.dirty
          ? { tone: "info", title: "تغییرات منتشرنشده دارد", text: `اجرای زنده هنوز از نسخهٔ ${fa(published.version)} است.`, action: "انتشار تغییرات" }
          : null;

  const flowLoading = !initData || (graph.loading && !data);
  const orphans = (live?.sources ?? []).filter((item) => item.owners.length === 0);
  const broken = data ? data.connections.reduce((sum, entry) => sum + entry.nodes.filter((node) => node.health.status === "error").length, 0) : 0;
  const manager = can("system.manage");
  const tickStale = !live?.project.lastTickAt || Date.now() - Date.parse(live.project.lastTickAt) > 20 * 60_000;
  const projectLabel = live?.project.status === "active" ? "فعال" : live?.project.status === "paused" ? "متوقف" : "در حال راه‌اندازی";
  const warnings = live?.issues.filter((issue) => issue.level !== "info").length ?? 0;
  const testTarget = testFor ? opsById.get(testFor) ?? null : null;

  return (
    <Shell title="نمای کلی" busy={graph.loading || overview.loading || busy}>
      <div className="ov" data-view={view}>
        {view === "overview" && (
          <div className="cv">
            {live && <>
              <DeskHeader title={live.project.name}
                actions={<>
                <Link className="ce-btn ce-btn-primary ce-btn-sm" prefetch={false} href={projectBase + "/queue"}><Icon name="inbox" size={16}/>میز خبر</Link>
                <button type="button" className={`ce-icon-btn${overview.validating ? " is-spinning" : ""}`} onClick={refreshAll} aria-label="تازه‌سازی">
                  <Icon name="refresh" size={16} />
                </button>
                <button type="button" className="ce-btn ce-btn-sm" aria-expanded={manage} onClick={() => setManage((value) => !value)}>
                    <Icon name="sliders" size={14} />مدیریت{warnings > 0 && ` (${fa(warnings)})`}
                  </button>
                {manager && live.project.status === "active" && (
                  <button type="button" className="ce-btn ce-btn-sm nd-stop" disabled={busy} onClick={() => void emergencyStop()}>
                    <Icon name="power" size={14} />
                    توقف فوری
                  </button>
                )}
                {manager && live.project.status === "paused" && (
                  <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" disabled={busy} onClick={() => void resumeAll()}>
                    <Icon name="forward" size={14} />
                    ادامه کار
                  </button>
                )}
                </>}>
                <span className="nd-project-state" data-active={live.project.status === "active"}><i/>{projectLabel}</span><span>{fa(live.sources.length)} منبع</span>
                <span>آخرین چرخه {ago(live.project.lastTickAt)}</span>
              </DeskHeader>
              <QueueSummary base={projectBase} totals={live.totals}/>
              {live.project.status !== "active" && !manage && <button className="nd-problem" type="button" onClick={() => setManage(true)}>پروژه فعال نیست. بررسی وضعیت پروژه ←</button>}
            </>}

            {needGraph && graph.error && (
              <div className="cv-issue" data-level="error" role="alert">
                <i /><span>{graph.error}</span>
                <button type="button" className="ce-btn ce-btn-sm" onClick={() => void graph.reload()}>تلاش مجدد</button>
              </div>
            )}
            {manage && live && (
              <section className="nd-health">
                <div className="cv-chips">
                  <span className="cv-pill" data-tone={tickStale ? "warn" : "ok"}><i />زمان‌بند <b>{ago(live.project.lastTickAt)}</b></span>
                  <span className="cv-pill" data-tone={live.reviewChat ? "ok" : "neutral"}><i />بازبینی <b>{live.reviewChat ? "پنل و تلگرام" : "فقط پنل"}</b></span>
                  <span className="cv-pill" data-tone={live.totals.unassigned ? "warn" : "ok"}><i />بدون مسیر <b>{fa(live.totals.unassigned)}</b></span>
                  {data && <span className="cv-pill" data-tone={broken ? "err" : "ok"}><i />اتصال قطع <b>{fa(broken)}</b></span>}
                </div>
                <div className="cv-tools">
                  {canEdit && <button type="button" className="ce-btn ce-btn-sm" disabled={!data || busy} onClick={() => void checkAll()}>بررسی همه</button>}
                  <button type="button" className="ce-btn ce-btn-sm" disabled={!data} onClick={() => setBotsOpen(true)}>مدیریت بات‌ها</button>
                  <button type="button" className="ce-btn ce-btn-sm" disabled={!data} aria-expanded={guideOpen} onClick={() => setGuideOpen((value) => !value)}>راهنما</button>
                  {canEdit && <button type="button" className="ce-btn ce-btn-sm" disabled={!data} onClick={() => setQuickOpen(true)}><Icon name="spark" size={14} />ساخت سریع</button>}
                </div>
                {guideOpen && data && <ConnectionGuide data={data} live={live} projectBase={projectBase} canEdit={canEdit} onQuick={() => setQuickOpen(true)} />}
              </section>
            )}

            {manage && live && live.issues.length > 0 && (
              <ul className="cv-issues">
                {live.issues.map((issue, index) => (
                  <li key={`${index}-${issue.message}`}>
                    {issue.connectionId ? (
                      <button type="button" className="cv-issue" data-level={issue.level} onClick={() => openDetails(issue.connectionId as string)}>
                        <i /><span>{issue.message}</span>
                      </button>
                    ) : (
                      <div className="cv-issue" data-level={issue.level}><i /><span>{issue.message}</span></div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {!initData || (overview.loading && !live) ? (
              <BoardSkeleton />
            ) : !live ? (
              <div className="ov-empty">
                <b>بارگذاری انجام نشد</b>
                <p>{graph.error || overview.error || "ارتباط با سرور برقرار نشد."}</p>
                <button type="button" className="ce-btn" onClick={refreshAll}>تلاش مجدد</button>
              </div>
            ) : (
              <>
                <ConnectionList
                  connections={live.connections}
                  projectActive={live.project.status === "active"}
                  automaticAllowed={live.automaticAllowed}
                  expanded={expanded}
                  onExpand={setExpanded}
                  onCreate={canEdit ? () => setForm({ id: "", name: "", description: "" }) : undefined}
                  sourceName={(id) => sourcesById.get(id)?.name || "منبع حذف‌شده"}
                  renderBody={(id) => {
                    const row = data?.connections.find((item) => item.id === id);
                    if (row) return renderConnection(row);
                    if (graph.loading) return <p role="status">در حال دریافت مراحل مسیر…</p>;
                    return <button type="button" className="ce-btn" onClick={refreshAll}>بارگذاری دوبارهٔ مسیر</button>;
                  }}
                />

                {manage && data && orphans.length > 0 && (
                  <section className="cv-section">
                    <h2>منابع بدون کانکشن فعال ({fa(orphans.length)})</h2>
                    <div className="cv-list">
                      {orphans.map((source) => (
                        <div className="cv-orphan" key={source.id}>
                          <b>{source.name}</b>
                          <span>{source.enabled ? "فعال" : "غیرفعال"} · دریافت نمی‌شود</span>
                          {source.unassigned > 0 && <span>{fa(source.unassigned)} خبر بدون Connection</span>}
                          {canEdit && (
                            <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void createFromSource(source)}>
                              <Icon name="plus" size={13} />
                              ساخت کانکشن
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        )}

        {view === "flow" && (
          <>
            <div className="ov-bar">
              <button type="button" className="ce-btn ce-btn-sm" onClick={() => { setView("overview"); setNodeId(""); }}>
                <Icon name="chevron" size={14} />
                همهٔ کانکشن‌ها
              </button>
              <div className="ov-tools" style={{ marginInlineStart: "auto" }}>
                <button type="button" className={`ce-icon-btn${overview.validating ? " is-spinning" : ""}`} onClick={refreshAll} aria-label="تازه‌سازی">
                  <Icon name="refresh" size={16} />
                </button>
                <button type="button" className="ce-btn ce-btn-sm" onClick={() => setBotsOpen(true)} disabled={!data}>
                  <Icon name="key" size={14} />
                  Botها
                </button>
                <button type="button" className="ce-icon-btn" onClick={() => setZoom((value) => Math.max(0.5, +(value - 0.1).toFixed(2)))} aria-label="کوچک‌نمایی">−</button>
                <button type="button" className="ce-icon-btn" onClick={() => setZoom(1)} aria-label="بازنشانی اندازه"><Icon name="search" size={15} /></button>
                <button type="button" className="ce-icon-btn" onClick={() => setZoom((value) => Math.min(1.5, +(value + 0.1).toFixed(2)))} aria-label="بزرگ‌نمایی">+</button>
              </div>
            </div>

            {flowLoading && <BoardSkeleton />}

            {!flowLoading && !connection && (
              <div className="ov-empty">
                <b>Connectionی انتخاب نشده است</b>
                <button type="button" className="ce-btn" onClick={() => setView("overview")}>بازگشت به نمای کلی</button>
              </div>
            )}

            {data && connection && (
              <>
                <div className="ov-head">
                  <div>
                    <h1>{connection.name}</h1>
                    <p>{connection.description || "بدون توضیح"}</p>
                  </div>
                  <div className="ov-head-side">
                    <Badge tone={TONE[connection.status]} dot>{STATUS_LABEL[connection.status]}</Badge>
                    <Badge tone={published ? (ops?.dirty ? "warn" : "ok") : "neutral"} dot>
                      {published ? `نسخه ${fa(published.version)}${ops?.dirty ? " · تغییر منتشرنشده" : ""}` : "منتشر نشده"}
                    </Badge>
                    {canEdit && (
                      <div className="ce-seg" role="tablist" aria-label="حالت تحویل">
                        <button type="button" role="tab" aria-selected={connection.delivery_mode === "manual"} disabled={busy} onClick={() => void setMode(connection, "manual")}>دستی</button>
                        <button type="button" role="tab" aria-selected={connection.delivery_mode === "auto"} disabled={busy} onClick={() => void setMode(connection, "auto")}>خودکار</button>
                      </div>
                    )}
                    {canEdit && (
                      <Switch
                        checked={connection.enabled}
                        disabled={busy}
                        onChange={(value) => void setEnabled(connection, value)}
                        ariaLabel="روشن یا خاموش بودن Connection"
                        label={connection.enabled ? "روشن" : "خاموش"}
                      />
                    )}
                    <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" onClick={() => setPanel({ connectionId: connection.id, tab: "publish" })}>
                      <Icon name="spark" size={13} />
                      اجرا و انتشار
                    </button>
                    {canEdit && (
                      <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void runCheck(connection)}>
                        <Icon name="refresh" size={13} />
                        بررسی سلامت
                      </button>
                    )}
                    {canEdit && (
                      <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void runCheck(connection, true)} title="فراخوانی آزمایشی مدل AI هم انجام می‌شود و از سهمیه مصرف می‌کند">
                        <Icon name="spark" size={13} />
                        تست کامل (AI)
                      </button>
                    )}
                    {canEdit && (
                      <button type="button" className="ce-btn ce-btn-sm" onClick={() => setForm({ id: connection.id, name: connection.name, description: connection.description })}>
                        <Icon name="edit" size={13} />
                        ویرایش
                      </button>
                    )}
                    {canEdit && (
                      <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void removeConnection(connection)} aria-label="حذف Connection">
                        <Icon name="trash" size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {banner && (
                  <div className="ov-banner" data-tone={banner.tone}>
                    <Icon name="alert" size={16} />
                    <div><b>{banner.title}</b><p>{banner.text}</p></div>
                    <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" onClick={() => setPanel({ connectionId: connection.id, tab: "publish" })}>{banner.action}</button>
                  </div>
                )}

                {connection.issues.length > 0 && (
                  <div className="ov-chips">
                    {connection.issues.map((issue) => (
                      <span className="ov-chip" data-tone="warn" key={issue}>
                        <Icon name="alert" size={12} />
                        {issue}
                      </span>
                    ))}
                  </div>
                )}

                <div className="ov-stage" data-panel={node ? "open" : undefined}>
                  <GraphCanvas
                    connection={connection}
                    selectedId={nodeId}
                    zoom={zoom}
                    canEdit={canEdit}
                    stats={published ? live?.nodeStats : undefined}
                    onSelect={setNodeId}
                    onAdd={(parent) => setAddCtx({ parent, key: Date.now() })}
                  />
                  {node && (
                    <NodePanel
                      key={node.id}
                      node={node}
                      connection={connection}
                      data={data}
                      busy={busy}
                      onClose={() => setNodeId("")}
                      onAct={act}
                    />
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {data && connection && addCtx && (
        <AddStepModal
          key={addCtx.key}
          open
          parentId={addCtx.parent}
          data={data}
          connection={connection}
          projectId={projectId}
          busy={busy}
          onClose={() => setAddCtx(null)}
          onAdd={addNode}
          onCreate={createComponent}
        />
      )}

      {data && botsOpen && (
        <BotsPanel
          open
          data={data}
          busy={busy}
          canManage={can("destinations.manage")}
          onClose={() => setBotsOpen(false)}
          onAct={act}
        />
      )}

      {data && panel && (
        <WorkflowPanel
          open
          projectId={projectId}
          initData={initData}
          connectionId={panel.connectionId}
          canEdit={canEdit}
          canSecrets={can("models.manage")}
          initialTab={panel.tab}
          initialRunId={panel.runId}
          onClose={() => setPanel(null)}
          onChanged={async (id) => {
            await refreshGraph();
            void reloadOverview();
            if (id) setConnectionId(id);
          }}
        />
      )}

      {data && quickOpen && (
        <QuickConnect data={data} projectBase={projectBase} busy={busy} onClose={() => setQuickOpen(false)} onSubmit={submitQuick} />
      )}

      <Modal
        open={Boolean(testFor)}
        onClose={() => { if (!pending) setTestFor(null); }}
        onSubmit={runTest}
        size="sm"
        title="اجرای آزمایشی بدون انتشار"
        description="با آخرین خبر دریافت‌شده از منابع همین Connection اجرا می‌شود. هیچ پیامی به تلگرام ارسال نمی‌شود."
        footer={
          <>
            <button type="button" className="ce-btn" disabled={Boolean(pending)} onClick={() => setTestFor(null)}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={Boolean(pending)}>
              {pending && <span className="ce-spin" />}
              اجرا
            </button>
          </>
        }
      >
        <div className="ce-form">
          <div className="ov-seg-row">
            <button type="button" className={`ce-btn ce-btn-sm${testSource === "draft" ? " ce-btn-primary" : ""}`} onClick={() => setTestSource("draft")}>پیش‌نویس فعلی</button>
            <button type="button" className={`ce-btn ce-btn-sm${testSource === "published" ? " ce-btn-primary" : ""}`} disabled={!testTarget?.published} onClick={() => setTestSource("published")}>نسخهٔ منتشرشده</button>
          </div>
          <label className="ce-check">
            <input type="checkbox" checked={testMock} onChange={(event) => setTestMock(event.target.checked)} />
            حالت Mock؛ AI و دانلودر واقعی فراخوانی نشوند
          </label>
          <p className="ce-help">بدون Mock، AI واقعی اجرا می‌شود و از سهمیه مصرف می‌کند؛ درخواست‌های HTTP غیر GET هرگز اجرا نمی‌شوند.</p>
        </div>
      </Modal>

      <Modal
        open={Boolean(form)}
        onClose={() => setForm(null)}
        onSubmit={submitConnection}
        title={form?.id ? "ویرایش کانکشن" : "افزودن کانکشن"}
        description="هر Connection یک جریان مستقل از دریافت تا انتشار است."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={() => setForm(null)}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy}>
              {busy && <span className="ce-spin" />}
              {form?.id ? "ذخیره" : "ساخت"}
            </button>
          </>
        }
      >
        <div className="ce-form">
          <label className="ce-field">
            <span className="ce-label">نام</span>
            <input
              className="ce-input"
              value={form?.name || ""}
              onChange={(event) => setForm((current) => (current ? { ...current, name: event.target.value } : current))}
              maxLength={80}
              required
            />
          </label>
          <label className="ce-field">
            <span className="ce-label">توضیح <small>اختیاری</small></span>
            <textarea
              className="ce-textarea"
              dir="auto"
              rows={3}
              value={form?.description || ""}
              onChange={(event) => setForm((current) => (current ? { ...current, description: event.target.value } : current))}
              maxLength={300}
            />
          </label>
        </div>
      </Modal>

      {dialog}

      {toast && <Toast tone={toast.tone} message={toast.message} onClose={() => setToast(null)} />}
    </Shell>
  );
}
