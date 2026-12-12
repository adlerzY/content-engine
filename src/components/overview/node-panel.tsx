"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/ui";
import { ComponentForm } from "./add-step";
import { TONE } from "./graph-canvas";
import {
  KIND_META,
  STATUS_LABEL,
  type Branch,
  type GraphConnection,
  type GraphNode,
  type MediaRoute,
  type NodeKind,
  type Snapshot
} from "@/lib/graph-types";

type Act = (action: string, values?: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
type PlanItem = { url: string; kind: string; platform: string; method: string; botName: string; reason: string };
type RunResult = { ok: boolean; fileUrl: string; verified: boolean; reason: string };

const METHOD_LABEL: Record<string, string> = { direct: "ارسال مستقیم URL", downloader: "Downloader Bot", skip: "رد شد" };

function componentPermission(kind: NodeKind): string {
  if (kind === "source") return "sources.manage";
  if (kind === "destination") return "destinations.manage";
  if (kind === "ai_agent") return "models.manage";
  return "rules.manage";
}

function routesFrom(node: GraphNode): MediaRoute[] {
  const raw = node.config.routes;
  return Array.isArray(raw) ? raw as MediaRoute[] : [];
}

export function NodePanel({ node, connection, data, busy, onClose, onAct }: {
  node: GraphNode;
  connection: GraphConnection;
  data: Snapshot;
  busy: boolean;
  onClose: () => void;
  onAct: Act;
}) {
  const meta = KIND_META[node.kind];
  const can = (permission: string) => data.permissions.includes(permission);
  const canFlow = can("rules.manage");
  const component = data.components.find((item) => item.id === node.component_id);
  const outgoing = connection.edges.filter((edge) => edge.from_node === node.id);
  const targets = connection.nodes.filter((item) =>
    item.id !== node.id && item.kind !== "source" && meta.next.includes(item.kind) && !outgoing.some((edge) => edge.to_node === item.id)
  );
  const links = data.links.filter((link) => link.from_node_id === node.id);
  const linkTargets = data.connections.filter((item) => item.id !== connection.id && !links.some((link) => link.to_connection_id === item.id));
  const downloaders = data.bots.filter((bot) => bot.role === "downloader" && bot.enabled);
  const publishers = data.bots.filter((bot) => bot.role === "publisher" && bot.enabled);

  const [target, setTarget] = useState("");
  const [branch, setBranch] = useState<Branch>("pass");
  const [linkTarget, setLinkTarget] = useState("");
  const [routes, setRoutes] = useState<MediaRoute[]>(routesFrom(node));
  const [testUrl, setTestUrl] = useState("");
  const [plan, setPlan] = useState<PlanItem[]>([]);
  const [run, setRun] = useState<RunResult | null>(null);
  const routesKey = JSON.stringify(node.config.routes ?? []);

  useEffect(() => {
    setRoutes(routesFrom(node));
    setPlan([]);
    setRun(null);
    setTarget("");
    setLinkTarget("");
  }, [node.id, routesKey]);

  const branched = node.kind === "rule" || node.kind === "jev";

  function patchRoute(id: string, patch: Partial<MediaRoute>) {
    setRoutes((current) => current.map((route) => (route.id === id ? { ...route, ...patch } : route)));
  }

  function addRoute() {
    setRoutes((current) => [
      ...current,
      { id: crypto.randomUUID(), type: "domain", pattern: "", botId: downloaders[0]?.id || "", mode: "downloader" }
    ]);
  }

  async function testPlan(execute: boolean) {
    const result = await onAct("media_plan", { nodeId: node.id, url: testUrl, run: execute });
    if (!result) return;
    setPlan((result.plan as PlanItem[]) || []);
    setRun((result.run as RunResult | null) || null);
  }

  const destinationBot = String(node.config.publisherBotId || "");

  return (
    <aside className="ov-panel" aria-label="جزئیات مرحله">
      <div className="ov-panel-head">
        <div className="ov-panel-title">
          <span className="ov-node-icon"><Icon name={meta.icon} size={18} /></span>
          <div style={{ minWidth: 0 }}>
            <b>{node.name}</b>
            <small>{meta.label}</small>
          </div>
        </div>
        <button type="button" className="ce-icon-btn" onClick={onClose} aria-label="بستن"><Icon name="x" size={16} /></button>
      </div>

      <div className="ov-sec" style={{ borderTop: 0, paddingTop: 0 }}>
        <div className="ov-inline" style={{ alignItems: "center" }}>
          <Badge tone={TONE[node.health.status]} dot>{STATUS_LABEL[node.health.status]}</Badge>
          {canFlow && (
            <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void onAct("check", { connectionId: connection.id })}>
              <Icon name="refresh" size={13} />
              بررسی سلامت
            </button>
          )}
        </div>
        {node.health.detail && <p className="ce-help">{node.health.detail}</p>}
        {node.issues.map((issue) => <p className="ov-issue" key={issue}>{issue}</p>)}
      </div>

      {component && (
        <div className="ov-sec">
          <h4>مؤلفه‌ی مشترک</h4>
          <p className="ce-help">این مؤلفه در {component.usage.toLocaleString("fa-IR")} Connection استفاده می‌شود. تغییرات آن روی همه اثر می‌گذارد.</p>
          {can(componentPermission(node.kind)) && (
            <details>
              <summary className="ce-btn ce-btn-sm" style={{ display: "inline-flex" }}><Icon name="edit" size={13} />ویرایش</summary>
              <div style={{ marginTop: 12 }}>
                <ComponentForm
                  key={component.id}
                  kind={node.kind}
                  initial={{ name: component.name, config: component.config }}
                  profiles={data.profiles}
                  agents={data.components.filter((item) => item.kind === "ai_agent")}
                  busy={busy}
                  submitLabel="ذخیره"
                  nameOnly={Boolean(component.ref_id)}
                  onSubmit={(name, config) => void onAct("update_component", { componentId: component.id, name, config })}
                />
              </div>
            </details>
          )}
        </div>
      )}

      {node.kind === "destination" && (
        <div className="ov-sec">
          <h4>Bot انتشار</h4>
          <select
            className="ce-select"
            value={destinationBot}
            disabled={!canFlow || busy}
            onChange={(event) => void onAct("update_node", { nodeId: node.id, config: { publisherBotId: event.target.value } })}
          >
            <option value="">ربات پیش‌فرض سیستم</option>
            {publishers.filter((bot) => !bot.system).map((bot) => <option key={bot.id} value={bot.id}>{bot.name}{bot.username ? ` (@${bot.username})` : ""}</option>)}
          </select>
          <p className="ce-help">ربات باید در مقصد دسترسی ارسال داشته باشد؛ «بررسی سلامت» همین را می‌سنجد.</p>
        </div>
      )}

      {node.kind === "media" && (
        <div className="ov-sec">
          <h4>مسیر Downloader بر اساس نوع رسانه یا آدرس</h4>
          {routes.map((route) => (
            <div className="ov-row" style={{ display: "grid", gap: 8 }} key={route.id}>
              <div className="ov-inline">
                <select className="ce-select" value={route.type} onChange={(e) => patchRoute(route.id, { type: e.target.value as MediaRoute["type"] })} disabled={!canFlow}>
                  <option value="domain">دامنه</option>
                  <option value="url_pattern">الگوی URL</option>
                  <option value="media_type">نوع رسانه / پلتفرم</option>
                </select>
                <input className="ce-input" dir="ltr" value={route.pattern} onChange={(e) => patchRoute(route.id, { pattern: e.target.value })} placeholder={route.type === "domain" ? "youtube.com" : route.type === "media_type" ? "youtube یا video" : "regex"} disabled={!canFlow} />
              </div>
              <div className="ov-inline">
                <select className="ce-select" value={route.mode} onChange={(e) => patchRoute(route.id, { mode: e.target.value as MediaRoute["mode"] })} disabled={!canFlow}>
                  <option value="downloader">Downloader Bot</option>
                  <option value="direct">ارسال مستقیم</option>
                </select>
                {route.mode === "downloader" && (
                  <select className="ce-select" value={route.botId} onChange={(e) => patchRoute(route.id, { botId: e.target.value })} disabled={!canFlow}>
                    <option value="">انتخاب Bot</option>
                    {downloaders.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
                  </select>
                )}
                {canFlow && <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" onClick={() => setRoutes((current) => current.filter((item) => item.id !== route.id))}><Icon name="trash" size={13} /></button>}
              </div>
            </div>
          ))}
          {routes.length === 0 && <p className="ce-help">مسیری تعریف نشده است؛ فقط ارسال مستقیم URL امتحان می‌شود.</p>}
          {canFlow && (
            <div className="ov-inline">
              <button type="button" className="ce-btn ce-btn-sm" onClick={addRoute}><Icon name="plus" size={13} />افزودن مسیر</button>
              <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" disabled={busy} onClick={() => void onAct("update_node", { nodeId: node.id, config: { routes } })}>ذخیره مسیرها</button>
            </div>
          )}

          <h4 style={{ marginTop: 6 }}>آزمایش یک آدرس</h4>
          <input className="ce-input" dir="ltr" value={testUrl} onChange={(e) => setTestUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=..." />
          <div className="ov-inline">
            <button type="button" className="ce-btn ce-btn-sm" disabled={busy || !testUrl} onClick={() => void testPlan(false)}>بررسی مسیر</button>
            <button type="button" className="ce-btn ce-btn-sm" disabled={busy || !testUrl} onClick={() => void testPlan(true)}>اجرای Downloader</button>
          </div>
          {plan.length > 0 && (
            <div className="ov-plan">
              {plan.map((item) => (
                <p key={item.url}>
                  <b>{METHOD_LABEL[item.method] || item.method}</b>{item.botName ? ` · ${item.botName}` : ""}<br />{item.reason}
                </p>
              ))}
              {run && (
                <p>
                  <b>{run.ok ? "Downloader موفق بود" : "Downloader ناموفق بود"}</b><br />
                  {run.reason || (run.verified ? "ویدیو با درخواست اولیه تطبیق داده شد." : "")}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <div className="ov-sec">
        <h4>اتصال‌های خروجی</h4>
        {outgoing.length === 0 && <p className="ce-help">این مرحله هنوز خروجی ندارد.</p>}
        {outgoing.map((edge) => {
          const next = connection.nodes.find((item) => item.id === edge.to_node);
          return (
            <div className="ov-row" key={edge.id}>
              <span>{edge.branch === "pass" ? "عبور → " : edge.branch === "fail" ? "رد → " : ""}{next?.name || "نامشخص"}</span>
              {canFlow && <button type="button" className="ce-btn ce-btn-sm ce-btn-ghost" disabled={busy} onClick={() => void onAct("disconnect", { edgeId: edge.id })}><Icon name="x" size={13} /></button>}
            </div>
          );
        })}
        {canFlow && targets.length > 0 && (
          <div className="ov-inline">
            <select className="ce-select" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">اتصال به مرحله‌ی دیگر…</option>
              {targets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            {branched && (
              <select className="ce-select" value={branch} onChange={(e) => setBranch(e.target.value as Branch)}>
                <option value="pass">عبور</option>
                <option value="fail">رد</option>
              </select>
            )}
            <button type="button" className="ce-btn ce-btn-sm" disabled={!target || busy} onClick={() => void onAct("connect", { fromNodeId: node.id, toNodeId: target, branch })}>اتصال</button>
          </div>
        )}
        <p className="ce-help">اگر دو مسیر به یک مرحله برسند، هر خبر فقط یک بار از آن مرحله عبور می‌کند.</p>
      </div>

      <div className="ov-sec">
        <h4>ارسال خروجی به Connection دیگر</h4>
        {links.map((link) => (
          <div className="ov-row" key={link.id}>
            <span>← {data.connections.find((item) => item.id === link.to_connection_id)?.name || "نامشخص"}</span>
            {canFlow && <button type="button" className="ce-btn ce-btn-sm ce-btn-ghost" disabled={busy} onClick={() => void onAct("unlink", { linkId: link.id })}><Icon name="x" size={13} /></button>}
          </div>
        ))}
        {canFlow && linkTargets.length > 0 && (
          <div className="ov-inline">
            <select className="ce-select" value={linkTarget} onChange={(e) => setLinkTarget(e.target.value)}>
              <option value="">انتخاب Connection…</option>
              {linkTargets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <button type="button" className="ce-btn ce-btn-sm" disabled={!linkTarget || busy} onClick={() => void onAct("link_connections", { fromNodeId: node.id, toConnectionId: linkTarget })}>لینک</button>
          </div>
        )}
        <p className="ce-help">چرخه بین Connectionها هنگام ثبت مسدود می‌شود.</p>
      </div>

      {canFlow && (
        <div className="ov-sec">
          <button type="button" className="ce-btn ce-btn-danger" disabled={busy} onClick={() => void onAct("remove_node", { nodeId: node.id })}>
            <Icon name="trash" size={14} />
            حذف این مرحله از Connection
          </button>
        </div>
      )}
    </aside>
  );
}