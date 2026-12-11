"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Card, Empty, Gate, Shell, Skeleton } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import { dateTime, fa } from "@/lib/format";

type Row = Record<string, string | number | null>;
type Snapshot = { ok?: boolean; error?: string; activity: Row[]; runs: Row[]; deliveries: Row[]; aiUsage: Row[]; summary: Row };
function tone(status: string): Tone { if (["completed", "success", "sent", "ok"].includes(status)) return "ok"; if (["failed", "error", "dead"].includes(status)) return "err"; if (["running", "queued", "sending"].includes(status)) return "info"; return "neutral"; }
function statusLabel(value: string) { const labels: Record<string, string> = { completed: "موفق", success: "موفق", failed: "ناموفق", error: "خطا", sent: "ارسال‌شده", queued: "در صف", sending: "در حال ارسال", dead: "متوقف", running: "در حال اجرا" }; return labels[value] || value; }

export function ActivityClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const [data, setData] = useState<Snapshot | null>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  const headers = useMemo(() => ({ "x-telegram-init-data": initData, "x-project-id": projectId }), [initData, projectId]);
  const load = useCallback(async () => {
    if (!initData) return; setLoading(true); setError("");
    try { const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/activity`, { cache: "no-store", headers }); const result = await response.json() as Snapshot; if (!response.ok || !result.ok) throw new Error(result.error || "گزارش دریافت نشد."); setData(result); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد."); }
    finally { setLoading(false); }
  }, [headers, initData, projectId]);
  useEffect(() => { void load(); }, [load]);
  if (telegramStatus === "outside") return <Gate />;
  return <Shell title="فعالیت و گزارش‌ها" busy={loading}>
    <main className="ce-page" dir="rtl">
      <div className="ce-page-head"><div><h1>فعالیت و گزارش‌ها</h1><p>تاریخچه رویدادها، اجرای زمان‌بند، ارسال‌ها و مصرف AI در همین پروژه.</p></div><div className="ce-actions"><Link className="ce-btn" href={`/projects/${projectId}`}>بازگشت به پروژه</Link><button className="ce-btn" onClick={() => void load()} disabled={loading}>به‌روزرسانی</button></div></div>
      {error && <div className="ce-alert ce-alert-error">{error}</div>}
      {loading && !data ? <Card flush><Skeleton rows={4}/></Card> : data && <>
        <div className="ce-grid-3"><Card title="رویدادهای ثبت‌شده"><div className="ce-stat-row"><b>{fa(Number(data.summary.activity_count || 0))}</b><span>کل سابقه</span></div></Card><Card title="اجراهای ۲۴ ساعت"><div className="ce-stat-row"><b>{fa(Number(data.summary.runs_24h || 0))}</b><span>زمان‌بندی و پردازش</span></div></Card><Card title="ارسال‌های ۲۴ ساعت"><div className="ce-stat-row"><b>{fa(Number(data.summary.sent_24h || 0))}</b><span>موفق</span></div><div className="ce-sub">درخواست هوش مصنوعی: {fa(Number(data.summary.ai_calls_24h || 0))}</div></Card></div>
        <Card title="رویدادهای مدیریتی" flush>{data.activity.length ? data.activity.map((row, i) => <div className="ce-event" key={String(row.id || i)}><Badge tone="neutral">{String(row.action || "event")}</Badge><div><strong>{String(row.target || "رویداد پروژه")}</strong><p className="ce-sub">{String(row.detail || "بدون توضیح")}</p><small>{dateTime(String(row.created_at || ""))} · کاربر {String(row.actor_id || "سیستم")}</small></div></div>) : <Empty title="رویدادی ثبت نشده است" icon="layers"/>}</Card>
        <Card title="اجرای زمان‌بند" flush>{data.runs.length ? data.runs.map((row, i) => <div className="ce-event" key={String(row.id || i)}><Badge tone={tone(String(row.status || ""))}>{statusLabel(String(row.status || "unknown"))}</Badge><div><strong>{String(row.source_id || "اجرای عمومی")}</strong><p className="ce-sub">شروع: {dateTime(String(row.started_at || ""))} · پایان: {dateTime(row.finished_at ? String(row.finished_at) : null)}</p><p className="ce-sub">اسکن: {fa(Number(row.scanned_count || 0))} · خبر جدید: {fa(Number(row.inserted_count || 0))} · پیش‌نویس: {fa(Number(row.drafted_count || 0))}</p>{row.error_message && <p className="ce-note-err">{String(row.error_message)}</p>}</div></div>) : <Empty title="اجرایی ثبت نشده است" icon="sliders"/>}</Card>
        <Card title="ارسال‌ها به مقصدها" flush>{data.deliveries.length ? data.deliveries.map((row, i) => <div className="ce-event" key={`${String(row.article_id)}-${i}`}><Badge tone={tone(String(row.status || ""))}>{statusLabel(String(row.status || "unknown"))}</Badge><div><strong>{String(row.article_title || "خبر")}</strong><p className="ce-sub">{String(row.destination_name || "مقصد")} · {String(row.origin || "manual")} · تلاش: {fa(Number(row.attempts || 0))}</p><small>{dateTime(String(row.sent_at || row.queued_at || ""))}</small>{row.error_message && <p className="ce-note-err">{String(row.error_message)}</p>}</div></div>) : <Empty title="ارسالی ثبت نشده است" icon="send"/>}</Card>
        <Card title="مصرف مدل‌های هوش مصنوعی" flush>{data.aiUsage.length ? data.aiUsage.map((row, i) => <div className="ce-event" key={String(row.id || i)}><Badge tone={tone(String(row.status || ""))}>{statusLabel(String(row.status || "unknown"))}</Badge><div><strong>{String(row.provider || "AI")} / {String(row.model_id || "model")}</strong><p className="ce-sub">ورودی: {fa(Number(row.input_tokens || 0))} توکن · خروجی: {fa(Number(row.output_tokens || 0))} توکن · زمان: {fa(Number(row.latency_ms || 0))} ms</p><small>{dateTime(String(row.created_at || ""))}</small>{row.error_message && <p className="ce-note-err">{String(row.error_message)}</p>}</div></div>) : <Empty title="مصرف AI ثبت نشده است" icon="cpu"/>}</Card>
      </>}
    </main>
  </Shell>;
}
