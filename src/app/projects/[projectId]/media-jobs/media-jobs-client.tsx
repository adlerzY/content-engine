"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Badge, Card, Empty, Field, Gate, Shell, Skeleton, Toast } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { apiFetch, useResource } from "@/lib/client-api";
import { dateTime, fa } from "@/lib/format";
import { useTelegram } from "@/lib/use-telegram";

type Job = {
  id: string;
  run_id: string;
  source_url: string;
  kind: string;
  platform: string;
  method: string;
  bot_name: string | null;
  status: string;
  file_id: string | null;
  file_kind: string | null;
  last_text: string | null;
  error: string | null;
  created_at: string;
  sent_at: string | null;
  done_at: string | null;
};
type Bot = { id: string; name: string; chatRef: string; enabled: boolean; platforms: string[] };
type Snapshot = { ok?: boolean; jobs: Job[]; bots: Bot[]; counts: Record<string, number> };
type Probe = {
  report: { tier: string; scope: string; finalUrl: string; htmlBytes: number; items: Array<{ url: string; kind: string; platform: string; via: string }> };
  plan: Array<{ url: string; method: string; botName: string; reason: string }>;
};

const LABEL: Record<string, string> = {
  queued: "در صف",
  sent: "منتظر پاسخ",
  done: "دریافت شد",
  failed: "ناموفق",
  timeout: "مهلت تمام شد",
  skipped: "رد شد"
};

function tone(status: string): Tone {
  if (status === "done") return "ok";
  if (status === "failed" || status === "timeout") return "err";
  if (status === "sent") return "info";
  if (status === "queued") return "warn";
  return "neutral";
}

export function MediaJobsClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/media-jobs`;
  const snapshot = useResource<Snapshot>(
    initData ? `media-jobs:${projectId}` : null,
    () => apiFetch<Snapshot>(endpoint, { initData, projectId }),
    5_000
  );
  const { reload } = snapshot;
  const data = snapshot.data;

  const [pageUrl, setPageUrl] = useState("");
  const [probe, setProbe] = useState<Probe | null>(null);
  const [botId, setBotId] = useState("");
  const [testUrl, setTestUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ tone: "ok" | "error"; message: string } | null>(null);

  useEffect(() => {
    if (!initData) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [initData, reload]);

  async function act<T>(body: Record<string, unknown>): Promise<T | null> {
    setBusy(true);
    try {
      return await apiFetch<T>(endpoint, { method: "POST", initData, projectId, body });
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "عملیات انجام نشد." });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function runProbe() {
    setProbe(null);
    const result = await act<Probe>({ action: "probe_page", url: pageUrl });
    if (result) setProbe(result);
  }

  async function sendTest() {
    const chosen = botId || data?.bots[0]?.id || "";
    const result = await act({ action: "send_test", botId: chosen, url: testUrl });
    if (result) {
      setToast({ tone: "ok", message: "درخواست آزمایشی ارسال شد؛ پاسخ را در فهرست پایین دنبال کن." });
      await reload();
    }
  }

  async function jobAction(action: string, job: Job, message: string) {
    const result = await act({ action, jobId: job.id });
    if (result) {
      setToast({ tone: "ok", message });
      await reload();
    }
  }

  if (telegramStatus === "outside") return <Gate />;

  const bots = data?.bots ?? [];
  const chosenBot = botId || bots[0]?.id || "";

  return (
    <Shell title="کارهای رسانه" busy={snapshot.loading || busy}>
      <div className="ce-page">
        <div className="ce-page-head">
          <div>
            <h1>کارهای رسانه و بات‌های دانلودر</h1>
            <p>آزمایش استخراج رسانه از مقاله، ارسال لینک به بات دانلودر و پایش پاسخ‌ها.</p>
          </div>
          <div className="ce-page-actions">
            <button type="button" className="ce-btn" disabled={busy} onClick={() => void act({ action: "sweep" }).then(() => reload())}>
              <Icon name="refresh" size={14} />
              بررسی مهلت‌ها
            </button>
            <button type="button" className="ce-btn" onClick={() => void reload()}>تازه‌سازی</button>
          </div>
        </div>

        <div className="ce-stats">
          {["queued", "sent", "done", "failed", "timeout"].map((key) => (
            <div className="ce-stat" key={key}>
              <span>{LABEL[key]} (۲۴ ساعت)</span>
              <strong>{fa(data?.counts[key] || 0)}</strong>
            </div>
          ))}
        </div>

        <Card title="آزمایش استخراج از صفحهٔ مقاله" description="آدرس یک مقاله را بده تا ببینی چه تصویر و ویدیویی و به چه ترتیبی پیدا می‌شود و هر کدام از کدام مسیر می‌رود.">
          <div className="ce-form">
            <Field label="آدرس مقاله">
              <input className="ce-input" dir="ltr" value={pageUrl} onChange={(event) => setPageUrl(event.target.value)} placeholder="https://www.wowhead.com/news/..." />
            </Field>
            <div className="ce-actions">
              <button type="button" className="ce-btn ce-btn-primary" disabled={busy || !pageUrl.trim()} onClick={() => void runProbe()}>
                {busy && <span className="ce-spin" />}
                استخراج
              </button>
            </div>
            {probe && (
              <div className="ov-plan">
                <p>روش: <b>{probe.report.tier}</b> {probe.report.scope && `· ${probe.report.scope}`} · {fa(probe.report.htmlBytes)} بایت · <bdi dir="ltr">{probe.report.finalUrl}</bdi></p>
                {probe.report.items.length === 0 && <p>رسانه‌ای پیدا نشد.</p>}
                {probe.report.items.map((item, index) => {
                  const plan = probe.plan.find((entry) => entry.url === item.url);
                  return (
                    <p key={item.url}>
                      <b>{fa(index + 1)}. {item.kind === "image" ? "تصویر" : "ویدیو"}</b> {item.platform && `· ${item.platform}`} · {item.via}
                      <br /><bdi dir="ltr">{item.url}</bdi>
                      <br />{plan ? `${plan.method}${plan.botName ? ` · ${plan.botName}` : ""} — ${plan.reason}` : ""}
                    </p>
                  );
                })}
              </div>
            )}
          </div>
        </Card>

        <Card title="ارسال آزمایشی به بات دانلودر" description="لینک را با بات سیستم به بات دانلودر می‌فرستد و منتظر فایل می‌ماند.">
          {bots.length === 0 ? (
            <Empty title="بات دانلودر تلگرامی ثبت نشده است" icon="key">از نمای کلی ← Botها یک Downloader با نوع «بات تلگرام» بساز.</Empty>
          ) : (
            <div className="ce-form">
              <Field label="بات دانلودر">
                <select className="ce-select" value={chosenBot} onChange={(event) => setBotId(event.target.value)}>
                  {bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.name} · {bot.chatRef}{bot.enabled ? "" : " (غیرفعال)"}</option>)}
                </select>
              </Field>
              <Field label="لینک ویدیو">
                <input className="ce-input" dir="ltr" value={testUrl} onChange={(event) => setTestUrl(event.target.value)} placeholder="https://www.youtube.com/watch?v=..." />
              </Field>
              <div className="ce-actions">
                <button type="button" className="ce-btn ce-btn-primary" disabled={busy || !testUrl.trim() || !chosenBot} onClick={() => void sendTest()}>
                  <Icon name="send" size={14} />
                  ارسال آزمایشی
                </button>
              </div>
            </div>
          )}
        </Card>

        <Card title="کارهای اخیر" description="هر ویدیو یک کار است؛ در هر لحظه فقط یک کار برای هر بات دانلودر فعال است." flush>
          {snapshot.loading && !data ? (
            <Skeleton rows={3} />
          ) : !data || data.jobs.length === 0 ? (
            <Empty title="هنوز کاری ثبت نشده است" icon="inbox" />
          ) : (
            data.jobs.map((job) => (
              <div className="ce-event" key={job.id}>
                <Badge tone={tone(job.status)} dot>{LABEL[job.status] || job.status}</Badge>
                <div>
                  <strong dir="ltr" style={{ textAlign: "left", display: "block" }}>{job.source_url}</strong>
                  <p className="ce-sub">
                    {job.kind === "image" ? "تصویر" : "ویدیو"}{job.platform ? ` · ${job.platform}` : ""} · {job.method}
                    {job.bot_name ? ` · ${job.bot_name}` : ""}{job.run_id.startsWith("probe:") ? " · آزمایشی" : ""}
                  </p>
                  <p className="ce-sub">ایجاد: {dateTime(job.created_at)} · ارسال: {dateTime(job.sent_at, "—")} · پایان: {dateTime(job.done_at, "—")}</p>
                  {job.file_id && <p className="ce-sub">فایل: {job.file_kind} · <bdi dir="ltr">{job.file_id.slice(0, 28)}…</bdi></p>}
                  {job.last_text && job.status !== "done" && <p className="ce-sub">آخرین پیام بات: {job.last_text}</p>}
                  {job.error && <p className="ce-note-err">{job.error}</p>}
                  <div className="ce-actions" style={{ marginTop: 6 }}>
                    {job.status === "done" && job.file_id && (
                      <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void jobAction("preview", job, "فایل برای چت بازبینی ارسال شد.")}>ارسال به چت بازبینی</button>
                    )}
                    {["failed", "timeout", "skipped"].includes(job.status) && job.method === "downloader" && (
                      <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void jobAction("retry", job, "کار دوباره در صف قرار گرفت.")}>تلاش مجدد</button>
                    )}
                    {["queued", "sent"].includes(job.status) && (
                      <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void jobAction("cancel", job, "کار لغو شد.")}>لغو</button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </Card>
      </div>
      {toast && <Toast tone={toast.tone} message={toast.message} onClose={() => setToast(null)} />}
    </Shell>
  );
}
