"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Card, Empty, Gate, Shell, Skeleton } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import { fa, dateTime } from "@/lib/format";

type MediaItem = { id: string; file_name: string; mime_type: string; size_bytes: string; public_url: string; alt_text: string; created_at: string };
type Snapshot = { ok?: boolean; error?: string; items: MediaItem[]; usage: { count: number; bytes: string }; limits: { maxFileBytes: number; maxProjectBytes: number; maxFiles: number }; configured: boolean; canManage?: boolean };
function bytes(value: number): string { return value < 1024 * 1024 ? `${fa(Math.ceil(value / 1024))} KB` : `${(value / 1024 / 1024).toFixed(1)} MB`; }

export function MediaClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const [data, setData] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [altText, setAltText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const headers = useMemo(() => ({ "x-telegram-init-data": initData, "x-project-id": projectId }), [initData, projectId]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/media`, { cache: "no-store", headers });
      const result = await response.json() as Snapshot;
      if (!response.ok || !result.ok) throw new Error(result.error || "کتابخانه رسانه دریافت نشد.");
      setData(result);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد."); }
    finally { setLoading(false); }
  }, [headers, initData, projectId]);
  useEffect(() => { void load(); }, [load]);

  async function upload() {
    const file = inputRef.current?.files?.[0];
    if (!file || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const form = new FormData(); form.append("file", file); form.append("altText", altText);
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/media`, { method: "POST", headers, body: form });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "بارگذاری ناموفق بود.");
      if (inputRef.current) inputRef.current.value = "";
      setAltText(""); setNotice("تصویر به کتابخانه پروژه اضافه شد."); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "بارگذاری انجام نشد."); }
    finally { setBusy(false); }
  }

  async function remove(item: MediaItem) {
    if (busy || !window.confirm(`فایل «${item.file_name}» حذف شود؟`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/media`, { method: "DELETE", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ id: item.id }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "حذف فایل انجام نشد.");
      setNotice("فایل حذف شد."); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "حذف فایل انجام نشد."); }
    finally { setBusy(false); }
  }

  if (telegramStatus === "outside") return <Gate />;
  const usedBytes = Number(data?.usage?.bytes || 0);
  return (
    <Shell title="کتابخانه رسانه" busy={loading || busy}>
      <main className="ce-page" dir="rtl">
        <div className="ce-page-head"><div><h1>کتابخانه رسانه</h1><p>تصاویر این فضا فقط در محدوده همین پروژه ذخیره و فهرست می‌شوند.</p></div><div className="ce-actions"><Link className="ce-btn" href={`/projects/${projectId}`}>بازگشت به پروژه</Link><button type="button" className="ce-btn" onClick={() => void load()} disabled={loading}>به‌روزرسانی</button></div></div>
        {error && <div className="ce-alert ce-alert-error">{error}</div>}{notice && <div className="ce-alert ce-alert-success">{notice}</div>}
        {loading && !data ? <Card flush><Skeleton rows={4}/></Card> : data && <>
          <div className="ce-grid-3">
            <Card title="تعداد فایل‌ها"><div className="ce-stat-row"><b>{fa(Number(data.usage.count || 0))}</b><span>از {fa(data.limits.maxFiles)} فایل</span></div></Card>
            <Card title="فضای مصرف‌شده"><div className="ce-stat-row"><b>{bytes(usedBytes)}</b><span>از {bytes(data.limits.maxProjectBytes)}</span></div></Card>
            <Card title="حداکثر حجم هر فایل"><div className="ce-stat-row"><b>{bytes(data.limits.maxFileBytes)}</b><span>برای هر بارگذاری</span></div></Card>
          </div>
          <Card title="افزودن تصویر" description="فرمت‌های مجاز: JPG، PNG، WebP و GIF. فایل‌های SVG و سایر انواع فایل پذیرفته نمی‌شوند.">
            {!data.configured ? <div className="ce-alert ce-alert-error">اتصال Cloudflare R2 هنوز تنظیم نشده است. پس از تعریف متغیرهای R2 در محیط سرور، بارگذاری فعال می‌شود.</div> : data.canManage === false ? <div className="ce-help">نقش فعلی فقط اجازه مشاهده کتابخانه را دارد.</div> : <div className="ce-upload-form">
              <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" disabled={busy}/>
              <input value={altText} onChange={(event) => setAltText(event.target.value)} placeholder="توضیح یا متن جایگزین تصویر (اختیاری)" maxLength={300}/>
              <button type="button" className="ce-btn ce-btn-primary" onClick={() => void upload()} disabled={busy}>{busy ? "در حال انجام…" : "بارگذاری تصویر"}</button>
            </div>}
          </Card>
          <Card title="فایل‌های پروژه" description="آدرس عمومی هر فایل برای استفاده در کارت خبر یا مقصد انتشار قابل کپی است." flush>
            {data.items.length ? <div className="ce-media-grid">{data.items.map((item) => <article className="ce-media-card" key={item.id}>
              <a href={item.public_url} target="_blank" rel="noreferrer" className="ce-media-preview"><img src={item.public_url} alt={item.alt_text || item.file_name} loading="lazy"/></a>
              <div className="ce-media-meta"><strong title={item.file_name}>{item.file_name}</strong><small>{item.mime_type} · {bytes(Number(item.size_bytes))}</small><small>{dateTime(item.created_at)}</small><div className="ce-actions"><a className="ce-btn" href={item.public_url} target="_blank" rel="noreferrer">نمایش فایل</a>{data.canManage !== false && <button className="ce-btn ce-btn-danger" onClick={() => void remove(item)} disabled={busy}>حذف</button>}</div></div>
            </article>)}</div> : <Empty title="هنوز تصویری در این پروژه ثبت نشده است" icon="archive"/>}
          </Card>
        </>}
      </main>
    </Shell>
  );
}
