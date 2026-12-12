"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Badge, Gate, Modal, Shell, Skeleton, Switch, Toast, useConfirm } from "@/components/ui";
import { apiFetch } from "@/lib/client-api";
import { useTelegram } from "@/lib/use-telegram";
import { STATUS_LABEL, type Branch, type Cfg, type NodeKind, type Snapshot } from "@/lib/graph-types";
import { ConnectionMap, GraphCanvas, TONE } from "./graph-canvas";
import { AddStepModal } from "./add-step";
import { NodePanel } from "./node-panel";
import { BotsPanel } from "./bots-panel";
import "./overview.css";

type Result = Record<string, unknown> & { ok: boolean };
type ConnectionForm = { id: string; name: string; description: string };

export function OverviewClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const { ask, dialog } = useConfirm();
  const [data, setData] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{ tone: "ok" | "error"; message: string } | null>(null);
  const [connectionId, setConnectionId] = useState("");
  const [nodeId, setNodeId] = useState("");
  const [view, setView] = useState<"flow" | "map">("flow");
  const [zoom, setZoom] = useState(1);
  const [addCtx, setAddCtx] = useState<{ parent: string | null; key: number } | null>(null);
  const [botsOpen, setBotsOpen] = useState(false);
  const [form, setForm] = useState<ConnectionForm | null>(null);

  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/graph`;

  const load = useCallback(async () => {
    if (!initData) return;
    try {
      const result = await apiFetch<Snapshot>(endpoint, { initData, projectId });
      setData(result);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [endpoint, initData, projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = useCallback(async (action: string, values: Record<string, unknown> = {}): Promise<Result | null> => {
    setBusy(true);
    try {
      const result = await apiFetch<Result>(endpoint, { method: "POST", initData, projectId, body: { action, ...values } });
      await load();
      return result;
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "عملیات انجام نشد." });
      return null;
    } finally {
      setBusy(false);
    }
  }, [endpoint, initData, load, projectId]);

  const connection = useMemo(
    () => data?.connections.find((item) => item.id === connectionId) ?? data?.connections[0] ?? null,
    [data, connectionId]
  );
  const node = connection?.nodes.find((item) => item.id === nodeId) ?? null;
  const can = (permission: string) => Boolean(data?.permissions.includes(permission));
  const canEdit = can("rules.manage");

  useEffect(() => {
    if (connection && connection.id !== connectionId) setConnectionId(connection.id);
  }, [connection, connectionId]);

  useEffect(() => {
    setNodeId("");
  }, [connection?.id]);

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
    const result = form.id
      ? await act("update_connection", {
          connectionId: form.id,
          name: form.name,
          description: form.description,
          enabled: connection?.enabled ?? true
        })
      : await act("create_connection", { name: form.name, description: form.description });
    if (!result) return;
    if (typeof result.connectionId === "string") setConnectionId(result.connectionId);
    setForm(null);
  }

  async function toggleEnabled(value: boolean) {
    if (!connection) return;
    await act("update_connection", {
      connectionId: connection.id,
      name: connection.name,
      description: connection.description,
      enabled: value
    });
  }

  async function runCheck() {
    if (!connection) return;
    const result = await act("check", { connectionId: connection.id });
    if (result) setToast({ tone: "ok", message: "بررسی سلامت انجام شد." });
  }

  async function removeConnection() {
    if (!connection) return;
    const confirmed = await ask({
      title: `Connection «${connection.name}» حذف شود؟`,
      description: "مراحل و اتصال‌های این Connection حذف می‌شوند. منبع‌ها، مقصدها و Botها دست‌نخورده می‌مانند.",
      confirmLabel: "حذف",
      danger: true
    });
    if (!confirmed) return;
    if (await act("delete_connection", { connectionId: connection.id })) setConnectionId("");
  }

  if (telegramStatus === "outside") return <Gate />;

  const inbound = data && connection ? data.links.filter((link) => link.to_connection_id === connection.id) : [];
  const outbound = data && connection ? data.links.filter((link) => link.from_connection_id === connection.id) : [];
  const nameOf = (id: string) => data?.connections.find((item) => item.id === id)?.name || "نامشخص";
  const panelOpen = view === "flow" && Boolean(node);

  return (
    <Shell title="نمای کلی" busy={loading || busy}>
      <div className="ov">
        <div className="ov-bar">
          <div className="ov-tabs" role="tablist" aria-label="Connectionها">
            {data?.connections.map((item) => (
              <button
                type="button"
                role="tab"
                key={item.id}
                className="ov-tab"
                aria-selected={connection?.id === item.id}
                onClick={() => {
                  setConnectionId(item.id);
                  setView("flow");
                }}
              >
                <i className="ov-dot" data-status={item.status} />
                {item.name}
              </button>
            ))}
            {canEdit && (
              <button type="button" className="ov-tab ov-tab-add" onClick={() => setForm({ id: "", name: "", description: "" })}>
                <Icon name="plus" size={14} />
                Connection جدید
              </button>
            )}
          </div>
          <div className="ov-tools">
            <div className="ce-seg" role="tablist">
              <button type="button" role="tab" aria-selected={view === "flow"} onClick={() => setView("flow")}>جریان</button>
              <button type="button" role="tab" aria-selected={view === "map"} onClick={() => setView("map")}>ارتباط Connectionها</button>
            </div>
            <button type="button" className="ce-btn ce-btn-sm" onClick={() => setBotsOpen(true)}>
              <Icon name="key" size={14} />
              Botها
            </button>
            {view === "flow" && (
              <>
                <button type="button" className="ce-icon-btn" onClick={() => setZoom((value) => Math.max(0.5, +(value - 0.1).toFixed(2)))} aria-label="کوچک‌نمایی">−</button>
                <button type="button" className="ce-icon-btn" onClick={() => setZoom(1)} aria-label="بازنشانی اندازه">
                  <Icon name="refresh" size={15} />
                </button>
                <button type="button" className="ce-icon-btn" onClick={() => setZoom((value) => Math.min(1.5, +(value + 0.1).toFixed(2)))} aria-label="بزرگ‌نمایی">+</button>
              </>
            )}
          </div>
        </div>

        {loading && !data && <Skeleton rows={4} />}

        {error && !data && (
          <div className="ov-empty">
            <b>بارگذاری انجام نشد</b>
            <p>{error}</p>
            <button type="button" className="ce-btn" onClick={() => void load()}>تلاش مجدد</button>
          </div>
        )}

        {data && data.connections.length === 0 && (
          <div className="ov-empty">
            <span className="ce-empty-icon"><Icon name="layers" size={20} /></span>
            <b>هنوز Connectionی ساخته نشده است</b>
            <p>هر Connection یک جریان مستقل از دریافت تا انتشار است. با یک منبع شروع کن و مراحل بعدی را یکی‌یکی اضافه کن.</p>
            {canEdit && (
              <button type="button" className="ce-btn ce-btn-primary" onClick={() => setForm({ id: "", name: "", description: "" })}>
                <Icon name="plus" size={14} />
                ساخت اولین Connection
              </button>
            )}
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
                {canEdit && (
                  <Switch
                    checked={connection.enabled}
                    disabled={busy}
                    onChange={(value) => void toggleEnabled(value)}
                    ariaLabel="فعال بودن Connection"
                    label={connection.enabled ? "فعال" : "غیرفعال"}
                  />
                )}
                {canEdit && (
                  <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void runCheck()}>
                    <Icon name="refresh" size={13} />
                    بررسی سلامت
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="ce-btn ce-btn-sm"
                    onClick={() => setForm({ id: connection.id, name: connection.name, description: connection.description })}
                  >
                    <Icon name="edit" size={13} />
                    ویرایش
                  </button>
                )}
                {canEdit && (
                  <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void removeConnection()}>
                    <Icon name="trash" size={13} />
                  </button>
                )}
              </div>
            </div>

            {(connection.issues.length > 0 || inbound.length > 0 || outbound.length > 0) && (
              <div className="ov-chips">
                {connection.issues.map((issue) => (
                  <span className="ov-chip" data-tone="warn" key={issue}>
                    <Icon name="alert" size={12} />
                    {issue}
                  </span>
                ))}
                {inbound.map((link) => (
                  <span className="ov-chip" key={link.id}>
                    <Icon name="forward" size={12} />
                    ورودی از {nameOf(link.from_connection_id)}
                  </span>
                ))}
                {outbound.map((link) => (
                  <span className="ov-chip" key={link.id}>
                    <Icon name="send" size={12} />
                    خروجی به {nameOf(link.to_connection_id)}
                  </span>
                ))}
              </div>
            )}

            <div className="ov-stage" data-panel={panelOpen ? "open" : undefined}>
              {view === "flow" ? (
                <GraphCanvas
                  connection={connection}
                  selectedId={nodeId}
                  zoom={zoom}
                  canEdit={canEdit}
                  onSelect={setNodeId}
                  onAdd={(parent) => setAddCtx({ parent, key: Date.now() })}
                />
              ) : (
                <ConnectionMap
                  data={data}
                  selectedId={connection.id}
                  onSelect={(id) => {
                    setConnectionId(id);
                    setView("flow");
                  }}
                />
              )}
              {panelOpen && node && (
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

      {data && (
        <BotsPanel
          open={botsOpen}
          data={data}
          busy={busy}
          canManage={can("destinations.manage")}
          onClose={() => setBotsOpen(false)}
          onAct={act}
        />
      )}

      <Modal
        open={Boolean(form)}
        onClose={() => setForm(null)}
        onSubmit={submitConnection}
        title={form?.id ? "ویرایش Connection" : "Connection جدید"}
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