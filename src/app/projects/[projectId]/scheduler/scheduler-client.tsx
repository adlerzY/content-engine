"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Card, Empty, Gate, Shell, Skeleton } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import { dateTime, fa } from "@/lib/format";

type Source = { id: string; kind: string; name: string; enabled: boolean; last_status: string; last_error: string | null; last_fetched_at: string | null; next_fetch_at: string | null; last_item_count: number; last_inserted_count: number };
type Run = { id: number | string; source_id: string | null; status: string; scanned_count: number; inserted_count: number; drafted_count: number; error_message: string | null; started_at: string; finished_at: string | null };
type Snapshot = { ok?: boolean; error?: string; project: { id: string; name: string; status: string; last_tick_at: string | null; last_maintenance_at: string | null } | null; sources: Source[]; runs: Run[]; queue: { processing: number; review: number; scheduled: number }; deliveries: Record<string, number> };

function tone(status: string): Tone {
  if (status === "completed" || status === "success") return "ok";
  if (status === "failed" || status === "error") return "err";
  if (status === "running") return "info";
  return "neutral";
}
function label(status: string) {
  if (status === "completed" || status === "success") return "موفق";
  if (status === "failed" || status === "error") return "خطا";
  if (status === "running") return "در حال اجرا";
  if (status === "paused") return "متوقف";
  if (status === "active") return "فعال";
  return status || "نامشخص";
}

export function SchedulerClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const [data, setData] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const headers = useMemo(() => ({ "x-telegram-init-data": initData, "x-project-id": projectId }), [initData, projectId]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/scheduler`, { cache: "no-store", headers });
      const result = await response.json() as Snapshot;
      if (!response.ok || !result.ok) throw new Error(result.error || "وضعیت زمان‌بندی دریافت نشد.");
      setData(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally { setLoading(false); }
  }, [headers, initData, projectId]);

  useEffect(() => { void load(); }, [load]);
  if (telegramStatus === "outside") return <Gate />;

  return (
    <Shell title="زمان‌بندی" busy={loading}>
      <div className="ce-page">
        <div className="ce-page-head"><div><h1>زمان‌بندی و سلامت اجرا</h1><p>دریافت خبر، پردازش صف و ارسال‌های همین پروژه.</p></div><div className="ce-actions"><button type="button" className="ce-btn" onClick={() => void load()} disabled={loading}>به‌روزرسانی</button><Link className="ce-btn" href={`/projects/${projectId}/control`}>مقصدها و قوانین</Link></div></div>
        {error && <div className="ce-alert ce-alert-error">{error}</div>}
        {loading && !data ? <Card flush><Skeleton rows={4}/></Card> : data && <>
          <div className="ce-grid-3">
            <Card title="وضعیت پروژه"><Badge tone={tone(data.project?.status || "setup")} dot>{label(data.project?.status || "setup")}</Badge><p className="ce-sub">آخرین Tick: {dateTime(data.project?.last_tick_at || null)}</p></Card>
            <Card title="صف پردازش"><div className="ce-stat-row"><b>{fa(Number(data.queue?.processing || 0))}</b><span>در پردازش</span></div><div className="ce-sub">بازبینی: {fa(Number(data.queue?.review || 0))} · صف انتشار: {fa(Number(data.queue?.scheduled || 0))}</div></Card>
            <Card title="ارسال‌ها"><div className="ce-sub">در صف: {fa(data.deliveries.queued || 0)} · ارسال‌شده: {fa(data.deliveries.sent || 0)}</div><div className="ce-sub">ناموفق: {fa((data.deliveries.failed || 0) + (data.deliveries.dead || 0))} · در حال ارسال: {fa(data.deliveries.sending || 0)}</div></Card>
          </div>
          <Card title="منابع و زمان‌بندی دریافت" description="فیدها با فاصلهٔ زمانی انتخابی بررسی می‌شوند. پست‌های تلگرام با وب‌هوک وارد صف می‌شوند." flush>
            {data.sources.length ? data.sources.map((source) => <div className="ce-event" key={source.id}><Badge tone={source.enabled ? tone(source.last_status) : "neutral"} dot>{source.enabled ? label(source.last_status) : "غیرفعال"}</Badge><div><strong>{source.name}</strong><p className="ce-sub">آخرین دریافت: {dateTime(source.last_fetched_at)} · {source.kind === "telegram" ? "وب‌هوک تلگرام" : <>دریافت بعدی {dateTime(source.next_fetch_at)}</>}</p><p className="ce-sub">اسکن: {fa(source.last_item_count || 0)} · خبر جدید: {fa(source.last_inserted_count || 0)}</p>{source.last_error && <p className="ce-note-err">{source.last_error}</p>}</div></div>) : <Empty title="هنوز منبعی ثبت نشده است" icon="rss"/>}
          </Card>
          <Card title="آخرین اجراها" flush>
            {data.runs.length ? data.runs.map((run) => <div className="ce-event" key={String(run.id)}><Badge tone={tone(run.status)} dot>{label(run.status)}</Badge><div><strong>{run.source_id || "عملیات زمان‌بندی"}</strong><p className="ce-sub">شروع: {dateTime(run.started_at)} · پایان: {dateTime(run.finished_at)}</p><p className="ce-sub">اسکن: {fa(run.scanned_count || 0)} · درج: {fa(run.inserted_count || 0)} · پیش‌نویس: {fa(run.drafted_count || 0)}</p>{run.error_message && <p className="ce-note-err">{run.error_message}</p>}</div></div>) : <Empty title="هنوز اجرایی ثبت نشده است" />}
          </Card>
          <p className="ce-help">زمان‌بند خودکار از Cron موجود اجرا می‌شود. این صفحه فقط وضعیت را نمایش می‌دهد؛ اجرای دستی اضافه نشده تا اجرای موازی یا دور زدن محدودیت‌های زمانی رخ ندهد. برای فعال شدن چرخه، وضعیت پروژه باید Active باشد.</p>
        </>}
      </div>
    </Shell>
  );
}
