"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Badge, Modal } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { apiFetch } from "@/lib/client-api";
import { dateTime, fa } from "@/lib/format";

type Issue = { level: "error" | "warn"; code: string; nodeId?: string; message: string };
type Status = {
  connection: { id: string; name: string; enabled: boolean };
  issues: Issue[];
  published: { id: string; version: number; note: string; created_at: string } | null;
  dirty: boolean;
  counts: Record<string, number>;
};
type Version = { id: string; version: number; note: string; created_at: string; is_published: boolean };
type RunRow = { id: string; status: string; mode: string; trigger: string; error: string | null; created_at: string; finished_at: string | null; version: number | null; article_title: string | null; output?: unknown };
type StepRow = { delivery_status?: string | null; draft_title?: string | null; workflow_tags?: string[]; node_id: string; kind: string; name: string; status: string; attempts: number; input: unknown; output: unknown; branch: string | null; error: string | null; meta: unknown; duration_ms: number | null };
type Detail = { run: RunRow; steps: StepRow[] };
type Variable = { id: string; scope_key: string; name: string; is_secret: boolean; value: unknown; has_value: boolean };
type Tab = "publish" | "test" | "runs" | "vars";

const STEP_LABEL: Record<string, string> = { pending: "در انتظار", running: "در حال اجرا", success: "موفق", failed: "ناموفق", skipped: "ردشده", waiting: "منتظر تلاش مجدد" };
const RUN_LABEL: Record<string, string> = { queued: "در صف", running: "در حال اجرا", waiting: "منتظر", paused: "متوقف", success: "موفق", failed: "ناموفق", cancelled: "لغو شد" };

function tone(status: string): Tone {
  if (status === "success") return "ok";
  if (status === "failed") return "err";
  if (status === "running" || status === "queued") return "info";
  if (status === "waiting" || status === "paused") return "warn";
  return "neutral";
}

function preview(value: unknown): string {
  const output = JSON.stringify(value, null, 2) ?? "";
  return output.length > 4000 ? `${output.slice(0, 4000)}\n…` : output;
}

const DELIVERY: Record<string, string> = {
  pending_review: "در انتظار تأیید", processing: "آماده‌سازی", review_sending: "ارسال برای بازبینی",
  rejected: "رد شده", scheduled: "در صف انتشار", publishing: "در حال ارسال", published: "منتشر شده"
};

function Steps({ detail }: { detail: Detail }) {
  return (
    <div className="ov-plan">
      <div className="ov-inline" style={{ alignItems: "center" }}>
        <Badge tone={tone(detail.run.status)} dot>{RUN_LABEL[detail.run.status] || detail.run.status}</Badge>
        <small className="ce-sub">{detail.run.mode === "test" ? "آزمایشی" : "زنده"} · {dateTime(detail.run.created_at)}</small>
      </div>
      {detail.run.error && <p className="ce-note-err">{detail.run.error}</p>}
      {detail.steps.map((step) => (
        <div key={step.node_id} className="ov-row" style={{ display: "grid", gap: 6 }}>
          <div className="ov-inline" style={{ alignItems: "center" }}>
            <b style={{ flex: "2 1 140px" }}>{step.name}</b>
            <Badge tone={tone(step.status)} dot>{STEP_LABEL[step.status] || step.status}</Badge>
            <small className="ce-sub">
              {step.kind} · تلاش {fa(step.attempts)}
              {step.duration_ms !== null ? ` · ${fa(step.duration_ms)}ms` : ""}
              {step.branch ? ` · ${step.branch === "pass" ? "عبور" : "رد"}` : ""}
            </small>
          </div>
          {step.kind === "destination" && step.status === "success" && (
            <div className="ov-inline">
              {detail.run.mode === "test" ? <Badge tone="info">پیش‌نمایش، بدون ارسال</Badge> :
                <Badge tone={step.delivery_status === "published" ? "ok" : "info"}>
                  {step.delivery_status ? DELIVERY[step.delivery_status] ?? step.delivery_status : "وضعیت تحویل در دسترس نیست"}
                </Badge>}
              {step.draft_title && <span dir="auto">{step.draft_title}</span>}
              {step.workflow_tags?.map((tag) => <small key={tag} dir="auto">#{tag}</small>)}
            </div>
          )}
          {step.error === "run_failed" && <small className="ce-sub">به دلیل خطای مرحلهٔ قبلی اجرا نشد.</small>}
          {step.error && step.error !== "run_failed" && <p className="ce-note-err">{step.error}</p>}
          {(step.input !== null || step.output !== null) && (
            <details>
              <summary className="ce-help">ورودی، خروجی و جزئیات</summary>
              <pre className="ce-code" dir="auto">{preview({ input: step.input, output: step.output, meta: step.meta })}</pre>
            </details>
          )}
        </div>
      ))}
      {detail.run.output !== null && detail.run.output !== undefined && (
        <details>
          <summary className="ce-help">نتیجه نهایی اجرا</summary>
          <pre className="ce-code" dir="auto">{preview(detail.run.output)}</pre>
        </details>
      )}
    </div>
  );
}

export function WorkflowPanel({ open, projectId, initData, connectionId, canEdit, canSecrets, initialTab, initialRunId, onClose, onChanged }: {
  open: boolean;
  projectId: string;
  initData: string;
  connectionId: string;
  canEdit: boolean;
  canSecrets: boolean;
  initialTab?: Tab;
  initialRunId?: string;
  onClose: () => void;
  onChanged: (connectionId?: string) => void | Promise<void>;
}) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/workflow`;
  const [tab, setTab] = useState<Tab>("publish");
  const [status, setStatus] = useState<Status | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [vars, setVars] = useState<Variable[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [note, setNote] = useState("");
  const [testSource, setTestSource] = useState<"draft" | "published">("draft");
  const [mock, setMock] = useState(true);
  const [sampleTitle, setSampleTitle] = useState("");
  const [sampleExcerpt, setSampleExcerpt] = useState("");
  const [sampleLink, setSampleLink] = useState("");
  const [varName, setVarName] = useState("");
  const [varValue, setVarValue] = useState("");
  const [varSecret, setVarSecret] = useState(false);
  const [varScope, setVarScope] = useState<"connection" | "project">("connection");

  const get = useCallback(
    <T,>(view: string, extra = "") =>
      apiFetch<T>(`${base}?view=${view}&connectionId=${encodeURIComponent(connectionId)}${extra}`, { initData, projectId }),
    [base, connectionId, initData, projectId]
  );
  const post = useCallback(
    <T,>(body: Record<string, unknown>) =>
      apiFetch<T>(base, { method: "POST", initData, projectId, body: { ...body, connectionId } }),
    [base, connectionId, initData, projectId]
  );

  const refresh = useCallback(async () => {
    if (!open || !connectionId || !initData) return;
    setLoading(true);
    try {
      const [statusResult, versionResult, runResult, varResult] = await Promise.all([
        get<Status>("status"),
        get<{ versions: Version[] }>("versions"),
        get<{ runs: RunRow[] }>("runs"),
        get<{ variables: Variable[] }>("variables")
      ]);
      setStatus(statusResult);
      setIssues(statusResult.issues);
      setVersions(versionResult.versions);
      setRuns(runResult.runs);
      setVars(varResult.variables);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [open, connectionId, initData, get]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act<T>(body: Record<string, unknown>, done?: (result: T) => void | Promise<void>, message?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await post<T>(body);
      if (done) await done(result);
      if (message) setNotice(message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "عملیات انجام نشد.");
    } finally {
      setBusy(false);
    }
  }

  async function openRun(id: string) {
    try {
      const result = await get<Detail>("run", `&runId=${encodeURIComponent(id)}`);
      setDetail(result);
      setTab("runs");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "جزئیات اجرا بارگذاری نشد.");
    }
  }

  useEffect(() => {
    if (!open) return;
    setTab(initialTab ?? "publish");
    setStatus(null);
    setDetail(null);
    setError("");
    setNotice("");
    if (initialRunId) void openRun(initialRunId);
  }, [open, connectionId, initialTab, initialRunId]);

  const errors = issues.filter((issue) => issue.level === "error");
  const warnings = issues.filter((issue) => issue.level === "warn");

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: "publish", label: "انتشار و نسخه‌ها" },
    { key: "test", label: "آزمایش" },
    { key: "runs", label: "اجراها" },
    { key: "vars", label: "متغیرها" }
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={`اجرا و انتشار${status ? ` · ${status.connection.name}` : ""}`}
      description="نسخه‌بندی، آزمایش با داده نمونه، تاریخچه‌ی اجراها و متغیرهای این Connection."
    >
      <nav className="ce-tabs" role="tablist" style={{ marginBottom: 14 }}>
        {tabs.map((item) => (
          <button key={item.key} type="button" role="tab" className="ce-tab" aria-selected={tab === item.key} onClick={() => setTab(item.key)}>
            {item.label}
          </button>
        ))}
      </nav>

      {error && <p className="ce-note-err" style={{ marginBottom: 10 }}>{error}</p>}
      {notice && <p className="ce-help" style={{ marginBottom: 10, color: "var(--ok)" }}>{notice}</p>}
      {loading && !status && <p className="ce-help">در حال بارگذاری…</p>}

      {tab === "publish" && status && (
        <div className="ov-panel" style={{ position: "static", padding: 0, border: 0, background: "transparent" }}>
          <div className="ov-inline" style={{ alignItems: "center" }}>
            <Badge tone={status.published ? (status.dirty ? "warn" : "ok") : "neutral"} dot>
              {status.published ? `نسخه ${fa(status.published.version)}${status.dirty ? " · تغییرات منتشرنشده" : ""}` : "منتشر نشده"}
            </Badge>
            <small className="ce-sub">
              ۲۴ ساعت اخیر: {fa(status.counts.success || 0)} موفق · {fa(status.counts.failed || 0)} ناموفق · {fa((status.counts.queued || 0) + (status.counts.running || 0) + (status.counts.waiting || 0))} در جریان
            </small>
          </div>

          <div className="ov-sec">
            <h4>اعتبارسنجی گراف</h4>
            {issues.length === 0 && <p className="ce-help">مشکلی پیدا نشد.</p>}
            {errors.map((issue, index) => <p className="ce-note-err" key={`e${index}`}>{issue.message}</p>)}
            {warnings.map((issue, index) => <p className="ov-issue" key={`w${index}`}>{issue.message}</p>)}
            <div className="ov-inline">
              <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void act<{ issues: Issue[] }>({ action: "validate" }, (result) => setIssues(result.issues))}>
                <Icon name="refresh" size={13} />
                بررسی اعتبار
              </button>
            </div>
          </div>

          {canEdit && (
            <div className="ov-sec">
              <h4>انتشار نسخه‌ی جدید</h4>
              <input className="ce-input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder="یادداشت تغییرات (اختیاری)" />
              <div className="ov-inline">
                <button
                  type="button"
                  className="ce-btn ce-btn-sm ce-btn-primary"
                  disabled={busy || errors.length > 0}
                  onClick={() => void act({ action: "publish", note }, async () => { setNote(""); await refresh(); await onChanged(); }, "نسخه منتشر شد.")}
                >
                  <Icon name="send" size={13} />
                  انتشار
                </button>
                {status.published && (
                  <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void act({ action: "unpublish" }, async () => { await refresh(); await onChanged(); }, "انتشار لغو شد؛ خبرها به مسیر قبلی می‌روند.")}>
                    لغو انتشار
                  </button>
                )}
                <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void act<{ connectionId: string }>({ action: "duplicate" }, async (result) => { await onChanged(result.connectionId); onClose(); })}>
                  تکثیر
                </button>
              </div>
            </div>
          )}

          <div className="ov-sec">
            <h4>نسخه‌ها</h4>
            {versions.length === 0 && <p className="ce-help">هنوز نسخه‌ای منتشر نشده است.</p>}
            {versions.map((item) => (
              <div className="ov-row" key={item.id}>
                <span>نسخه {fa(item.version)} · {dateTime(item.created_at)}{item.note ? ` · ${item.note}` : ""}</span>
                {item.is_published
                  ? <Badge tone="ok">فعال</Badge>
                  : canEdit && (
                    <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void act({ action: "rollback", versionId: item.id }, async () => { await refresh(); await onChanged(); }, "به این نسخه بازگشت داده شد.")}>
                      بازگشت به این نسخه
                    </button>
                  )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "test" && (
        <div className="ce-form">
          <div className="ov-seg-row">
            <button type="button" className={`ce-btn ce-btn-sm${testSource === "draft" ? " ce-btn-primary" : ""}`} onClick={() => setTestSource("draft")}>پیش‌نویس فعلی</button>
            <button type="button" className={`ce-btn ce-btn-sm${testSource === "published" ? " ce-btn-primary" : ""}`} onClick={() => setTestSource("published")}>نسخه‌ی منتشرشده</button>
          </div>
          <label className="ce-field">
            <span className="ce-label">عنوان نمونه</span>
            <input className="ce-input" dir="auto" value={sampleTitle} onChange={(event) => setSampleTitle(event.target.value)} maxLength={500} />
          </label>
          <label className="ce-field">
            <span className="ce-label">متن نمونه</span>
            <textarea className="ce-textarea" dir="auto" rows={4} value={sampleExcerpt} onChange={(event) => setSampleExcerpt(event.target.value)} maxLength={6000} />
          </label>
          <label className="ce-field">
            <span className="ce-label">لینک نمونه <small>اختیاری</small></span>
            <input className="ce-input" dir="ltr" value={sampleLink} onChange={(event) => setSampleLink(event.target.value)} maxLength={2000} />
          </label>
          <label className="ce-check">
            <input type="checkbox" checked={mock} onChange={(event) => setMock(event.target.checked)} />
            حالت Mock؛ AI، دانلودر و درخواست‌های HTTP واقعی فراخوانی نشوند
          </label>
          <p className="ce-help">اجرای آزمایشی هیچ‌چیز منتشر یا ارسال نمی‌کند. بدون Mock فقط AI و درخواست‌های GET واقعی اجرا می‌شوند و از سهمیه مصرف می‌کنند.</p>
          <div className="ce-actions">
            <button
              type="button"
              className="ce-btn ce-btn-primary"
              disabled={busy || !canEdit || !sampleTitle.trim()}
              onClick={() =>
                void act<Detail & { runId: string }>(
                  { action: "test_run", source: testSource, mock, sample: { title: sampleTitle, excerpt: sampleExcerpt, link: sampleLink } },
                  async (result) => { setDetail({ run: result.run, steps: result.steps }); setTab("runs"); await refresh(); }
                )}
            >
              {busy && <span className="ce-spin" />}
              اجرای آزمایشی
            </button>
          </div>
        </div>
      )}

      {tab === "runs" && (
        <div className="ov-panel" style={{ position: "static", padding: 0, border: 0, background: "transparent" }}>
          {detail && (
            <div className="ov-sec" style={{ borderTop: 0, paddingTop: 0 }}>
              <div className="ov-inline" style={{ alignItems: "center" }}>
                <button type="button" className="ce-btn ce-btn-sm ce-btn-ghost" onClick={() => setDetail(null)}>بازگشت به فهرست</button>
                <button type="button" className="ce-btn ce-btn-sm" onClick={() => void openRun(detail.run.id)}><Icon name="refresh" size={13} />تازه‌سازی</button>
                {canEdit && ["queued", "running", "waiting"].includes(detail.run.status) && (
                  <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void act({ action: "run_pause", runId: detail.run.id }, () => openRun(detail.run.id))}>توقف</button>
                )}
                {canEdit && detail.run.status === "paused" && (
                  <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void act({ action: "run_resume", runId: detail.run.id }, () => openRun(detail.run.id))}>ادامه</button>
                )}
                {canEdit && ["queued", "running", "waiting", "paused"].includes(detail.run.status) && (
                  <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void act({ action: "run_cancel", runId: detail.run.id }, () => openRun(detail.run.id))}>لغو</button>
                )}
                {canEdit && ["failed", "cancelled"].includes(detail.run.status) && (
                  <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" disabled={busy} onClick={() => void act({ action: "run_retry", runId: detail.run.id }, () => openRun(detail.run.id), "اجرا دوباره در صف قرار گرفت.")}>تلاش مجدد</button>
                )}
              </div>
              <Steps detail={detail} />
            </div>
          )}
          {!detail && (
            <>
              {runs.length === 0 && <p className="ce-help">هنوز اجرایی ثبت نشده است.</p>}
              {runs.map((item) => (
                <button type="button" key={item.id} className="ov-pick" onClick={() => void openRun(item.id)}>
                  <span>
                    <Badge tone={tone(item.status)} dot>{RUN_LABEL[item.status] || item.status}</Badge>
                    {item.article_title || (item.mode === "test" ? "اجرای آزمایشی" : "اجرا")}
                  </span>
                  <small>{item.version ? `v${fa(item.version)} · ` : ""}{dateTime(item.created_at)}</small>
                </button>
              ))}
            </>
          )}
        </div>
      )}

      {tab === "vars" && (
        <div className="ov-panel" style={{ position: "static", padding: 0, border: 0, background: "transparent" }}>
          <div className="ov-sec" style={{ borderTop: 0, paddingTop: 0 }}>
            <h4>متغیرها</h4>
            {vars.length === 0 && <p className="ce-help">متغیری تعریف نشده است. در قالب‌ها با <bdi dir="ltr">{"{{vars.name}}"}</bdi> و برای مقدار محرمانه در مرحله HTTP با <bdi dir="ltr">{"{{secrets.name}}"}</bdi> استفاده کن.</p>}
            {vars.map((item) => (
              <div className="ov-row" key={item.id}>
                <span dir="auto">
                  {item.scope_key ? "Connection" : "پروژه"} · <bdi dir="ltr">{item.name}</bdi> = {item.is_secret ? "••••••" : String(item.value ?? "")}
                </span>
                {canEdit && (!item.is_secret || canSecrets) && (
                  <button type="button" className="ce-btn ce-btn-sm ce-btn-ghost" disabled={busy} onClick={() => void act({ action: "delete_variable", variableId: item.id }, refresh)}>
                    <Icon name="trash" size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
          {canEdit && (
            <div className="ov-sec">
              <h4>افزودن یا ویرایش</h4>
              <div className="ov-inline">
                <input className="ce-input" dir="ltr" value={varName} onChange={(event) => setVarName(event.target.value)} placeholder="name" maxLength={64} />
                <input className="ce-input" dir="auto" type={varSecret ? "password" : "text"} autoComplete="new-password" value={varValue} onChange={(event) => setVarValue(event.target.value)} placeholder="مقدار" maxLength={4000} />
              </div>
              <div className="ov-inline">
                <select className="ce-select" value={varScope} onChange={(event) => setVarScope(event.target.value as "connection" | "project")}>
                  <option value="connection">فقط همین Connection</option>
                  <option value="project">کل پروژه</option>
                </select>
                {canSecrets && (
                  <label className="ce-check"><input type="checkbox" checked={varSecret} onChange={(event) => setVarSecret(event.target.checked)} />محرمانه</label>
                )}
              </div>
              <button
                type="button"
                className="ce-btn ce-btn-sm ce-btn-primary"
                disabled={busy || !varName.trim()}
                onClick={() =>
                  void act(
                    { action: "save_variable", name: varName, value: varValue, secret: varSecret, connectionId: varScope === "project" ? "" : connectionId },
                    async () => { setVarName(""); setVarValue(""); await refresh(); },
                    "متغیر ذخیره شد."
                  )}
              >
                ذخیره
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
