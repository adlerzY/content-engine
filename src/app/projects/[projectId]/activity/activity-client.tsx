"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Badge, Card, Empty, Field, Gate, Modal, Shell, Skeleton } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import { dateTime, fa } from "@/lib/format";

type Row = Record<string, string | number | null>;
type Snapshot = { ok?: boolean; error?: string; activity: Row[]; runs: Row[]; deliveries: Row[]; aiUsage: Row[]; summary: Row };

const KINDS = [
  { id: "runs", label: "اجرای زمان‌بند" },
  { id: "activity", label: "رویدادهای مدیریتی" },
  { id: "ai_usage", label: "مصرف مدل‌های هوش مصنوعی" },
  { id: "deliveries", label: "تاریخچه ارسال‌ها (فقط قدیمی‌تر از ۲ روز)" }
];
const AGES = [
  { value: "0", label: "همه" },
  { value: "7", label: "قدیمی‌تر از ۷ روز" },
  { value: "30", label: "قدیمی‌تر از ۳۰ روز" },
  { value: "90", label: "قدیمی‌تر از ۹۰ روز" }
];

function tone(status: string): Tone { if (["completed", "success", "sent", "ok"].includes(status)) return "ok"; if (["failed", "error", "dead"].includes(status)) return "err"; if (["running", "queued", "sending"].includes(status)) return "info"; return "neutral"; }
function statusLabel(value: string) { const labels: Record<string, string> = { completed: "موفق", success: "موفق", failed: "ناموفق", error: "خطا", sent: "ارسال‌شده", queued: "در صف", sending: "در حال ارسال", dead: "متوقف", running: "در حال اجرا" }; return labels[value] || value; }

export function ActivityClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const [data, setData] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [cleanOpen, setCleanOpen] = useState(false);
  const [kinds, setKinds] = useState<string[]>([]);
  const [age, setAge] = useState("30");
  const headers = useMemo(() => ({ "x-telegram-init-data": initData, "x-project-id": projectId }), [initData, projectId]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/activity`, { cache: "no-store", headers });
      const result = await response.json() as Snapshot;
      if (!response.ok || !result.ok) throw new Error(result.error || "گزارش دریافت نشد.");
      setData(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [headers, initData, projectId]);

  useEffect(() => { void load(); }, [load]);

  async function clear(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (kinds.length === 0 || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/activity`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ kinds, olderThanDays: Number(age) })
      });
      const result = await response.json() as { ok?: boolean; error?: string; counts?: Record<string, number> };
      if (!response.ok || !result.ok) throw new Error(result.error || "پاکسازی انجام نشد.");
      const total = Object.values(result.counts || {}).reduce((sum, value) => sum + Number(value || 0), 0);
      setNotice(`${fa(total)} رکورد حذف شد.`);
      setKinds([]);
      setCleanOpen(false);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "پاکسازی انجام نشد.");
    } finally {
      setBusy(false);
    }
  }

  function toggleKind(id: string) {
    setKinds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  if (telegramStatus === "outside") return <Gate />;

  return (
    <Shell title="فعالیت و گزارش‌ها" busy={loading || busy}>
      <main className="ce-page" dir="rtl">
        <div className="ce-page-head">
          <div>
            <h1>فعالیت و گزارش‌ها</h1>
            <p>تاریخچه رویدادها، اجرای زمان‌بند، ارسال‌ها و مصرف AI در همین پروژه.</p>
          </div>
          <div className="ce-actions">
            <Link className="ce-btn" href={`/projects/${projectId}`}>بازگشت به پروژه</Link>
            <button type="button" className="ce-btn" onClick={() => void load()} disabled={loading}>به‌روزرسانی</button>
            <button type="button" className="ce-btn ce-btn-danger" onClick={() => setCleanOpen(true)}>
              <Icon name="trash" size={14} />
              پاکسازی گزارش‌ها
            </button>
          </div>
        </div>
        {error && <div className="ce-alert ce-alert-error">{error}</div>}
        {notice && <div className="ce-alert ce-alert-success">{notice}</div>}
        {loading && !data ? <Card flush><Skeleton rows={4} /></Card> : data && <>
          <div className="ce-grid-3">
            <Card title="رویدادهای ثبت‌شده"><div className="ce-stat-row"><b>{fa(Number(data.summary.activity_count || 0))}</b><span>کل سابقه</span></div></Card>
            <Card title="اجراهای ۲۴ ساعت"><div className="ce-stat-row"><b>{fa(Number(data.summary.runs_24h || 0))}</b><span>زمان‌بندی و پردازش</span></div></Card>
            <Card title="ارسال‌های ۲۴ ساعت"><div className="ce-stat-row"><b>{fa(Number(data.summary.sent_24h || 0))}</b><span>موفق</span></div><div className="ce-sub">درخواست هوش مصنوعی: {fa(Number(data.summary.ai_calls_24h || 0))}</div></Card>
          </div>

          <Card title="رویدادهای مدیریتی" flush>{data.activity.length ? data.activity.map((row, i) => <div className="ce-event" key={String(row.id || i)}><Badge tone="neutral">{String(row.action || "event")}</Badge><div><strong>{String(row.target || "رویداد پروژه")}</strong><p className="ce-sub">{String(row.detail || "بدون توضیح")}</p><small>{dateTime(String(row.created_at || ""))} · کاربر {String(row.actor_id || "سیستم")}</small></div></div>) : <Empty title="رویدادی ثبت نشده است" icon="layers" />}</Card>
          <Card title="اجرای زمان‌بند" flush>{data.runs.length ? data.runs.map((row, i) => <div className="ce-event" key={String(row.id || i)}><Badge tone={tone(String(row.status || ""))}>{statusLabel(String(row.status || "unknown"))}</Badge><div><strong>{String(row.source_id || "اجرای عمومی")}</strong><p className="ce-sub">شروع: {dateTime(String(row.started_at || ""))} · پایان: {dateTime(row.finished_at ? String(row.finished_at) : null)}</p><p className="ce-sub">اسکن: {fa(Number(row.scanned_count || 0))} · خبر جدید: {fa(Number(row.inserted_count || 0))} · پیش‌نویس: {fa(Number(row.drafted_count || 0))}</p>{row.error_message && <p className="ce-note-err">{String(row.error_message)}</p>}</div></div>) : <Empty title="اجرایی ثبت نشده است" icon="sliders" />}</Card>
          <Card title="ارسال‌ها به مقصدها" flush>{data.deliveries.length ? data.deliveries.map((row, i) => <div className="ce-event" key={`${String(row.article_id)}-${i}`}><Badge tone={tone(String(row.status || ""))}>{statusLabel(String(row.status || "unknown"))}</Badge><div><strong>{String(row.article_title || "خبر")}</strong><p className="ce-sub">{String(row.destination_name || "مقصد")} · {String(row.origin || "manual")} · تلاش: {fa(Number(row.attempts || 0))}</p><small>{dateTime(String(row.sent_at || row.queued_at || ""))}</small>{row.error_message && <p className="ce-note-err">{String(row.error_message)}</p>}</div></div>) : <Empty title="ارسالی ثبت نشده است" icon="send" />}</Card>
          <Card title="مصرف مدل‌های هوش مصنوعی" flush>{data.aiUsage.length ? data.aiUsage.map((row, i) => <div className="ce-event" key={String(row.id || i)}><Badge tone={tone(String(row.status || ""))}>{statusLabel(String(row.status || "unknown"))}</Badge><div><strong>{String(row.provider || "AI")} / {String(row.model_id || "model")}</strong><p className="ce-sub">ورودی: {fa(Number(row.input_tokens || 0))} توکن · خروجی: {fa(Number(row.output_tokens || 0))} توکن · زمان: {fa(Number(row.latency_ms || 0))} ms</p><small>{dateTime(String(row.created_at || ""))}</small>{row.error_message && <p className="ce-note-err">{String(row.error_message)}</p>}</div></div>) : <Empty title="مصرف AI ثبت نشده است" icon="cpu" />}</Card>
        </>}
      </main>

      <Modal
        open={cleanOpen}
        onClose={() => { if (!busy) setCleanOpen(false); }}
        onSubmit={clear}
        size="sm"
        title="پاکسازی گزارش‌ها"
        description="رکوردهای قدیمی حذف می‌شوند. خبرها و تنظیمات پروژه تغییری نمی‌کنند. این کار قابل بازگشت نیست و اجراهای در حال انجام حذف نمی‌شوند."
        footer={
          <>
            <button type="button" className="ce-btn" disabled={busy} onClick={() => setCleanOpen(false)}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-danger-solid" disabled={busy || kinds.length === 0}>
              {busy && <span className="ce-spin" />}
              حذف گزارش‌ها
            </button>
          </>
        }
      >
        <div className="ce-form">
          <div className="ce-field">
            <span className="ce-label">نوع گزارش</span>
            <div className="ce-checklist">
              {KINDS.map((item) => (
                <label key={item.id} className="ce-check">
                  <input type="checkbox" checked={kinds.includes(item.id)} onChange={() => toggleKind(item.id)} />
                  {item.label}
                </label>
              ))}
            </div>
          </div>
          <Field label="بازه‌ی زمانی">
            <select className="ce-select" value={age} onChange={(event) => setAge(event.target.value)}>
              {AGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
        </div>
      </Modal>
    </Shell>
  );
}