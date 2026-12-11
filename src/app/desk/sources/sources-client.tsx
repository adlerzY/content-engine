"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties, FormEvent } from "react";

type Source = {
  id: string;
  name: string;
  kind: string;
  feed_url: string;
  enabled: boolean;
  poll_interval_minutes: number;
  include_keywords: string[] | string;
  exclude_keywords: string[] | string;
  retention_days: number | null;
  last_status: string;
  last_error: string | null;
  last_fetched_at: string | null;
  next_fetch_at: string | null;
  last_item_count: number;
  last_inserted_count: number;
  archived_at: string | null;
  total_articles: number;
  pending_articles: number;
};

type Settings = { retentionDays: number; dedupRetentionDays: number; logRetentionDays: number };
type TelegramWebApp = { initData?: string; ready?: () => void; expand?: () => void };

const emptySettings: Settings = { retentionDays: 14, dedupRetentionDays: 365, logRetentionDays: 90 };
const inputStyle: CSSProperties = {
  width: "100%", minWidth: 0, border: "1px solid #343741", borderRadius: 7,
  background: "#15171d", color: "#f3f4f6", padding: "10px 11px", outline: "none",
  font: "inherit", boxSizing: "border-box"
};
const buttonStyle: CSSProperties = {
  border: "1px solid #3a3d47", borderRadius: 7, background: "#232630", color: "#f4f4f5",
  padding: "8px 12px", cursor: "pointer", font: "inherit", fontSize: 13
};

function asKeywords(value: string[] | string | null | undefined): string {
  if (Array.isArray(value)) return value.join("، ");
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.join("، ");
    } catch { /* use the original value */ }
    return value;
  }
  return "";
}

function formatDate(value: string | null): string {
  if (!value) return "هنوز اجرا نشده";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "زمان نامشخص" : new Intl.DateTimeFormat("fa-IR", {
    dateStyle: "medium", timeStyle: "short"
  }).format(date);
}

export function SourcesClient() {
  const [initData, setInitData] = useState("");
  const [telegramReady, setTelegramReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sources, setSources] = useState<Source[]>([]);
  const [settings, setSettings] = useState<Settings>(emptySettings);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [interval, setInterval] = useState(10);
  const [includeKeywords, setIncludeKeywords] = useState("");
  const [excludeKeywords, setExcludeKeywords] = useState("");
  const [sourceRetention, setSourceRetention] = useState("");

  const headers = useMemo(() => ({
    "content-type": "application/json",
    "x-telegram-init-data": initData
  }), [initData]);

  const loadData = useCallback(async (auth: string) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/desk/sources", {
        method: "GET", cache: "no-store",
        headers: { "x-telegram-init-data": auth }
      });
      const result = await response.json() as { ok?: boolean; error?: string; sources?: Source[]; settings?: Settings };
      if (!response.ok || !result.ok) throw new Error(result.error || "دریافت اطلاعات ناموفق بود.");
      setSources(result.sources || []);
      setSettings(result.settings || emptySettings);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطای نامشخص در دریافت اطلاعات.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const webApp = (window as Window & { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp;
      if (!webApp?.initData) return false;
      webApp.ready?.();
      webApp.expand?.();
      setInitData(webApp.initData);
      setTelegramReady(true);
      void loadData(webApp.initData);
      return true;
    };
    if (!connect()) {
      timeout = setTimeout(() => setLoading(false), 2500);
    }
    const onReady = () => { connect(); };
    window.addEventListener("telegram-webapp-ready", onReady);
    return () => {
      if (timeout) clearTimeout(timeout);
      window.removeEventListener("telegram-webapp-ready", onReady);
    };
  }, [loadData]);

  function resetForm() {
    setEditingId(null);
    setName("");
    setFeedUrl("");
    setInterval(10);
    setIncludeKeywords("");
    setExcludeKeywords("");
    setSourceRetention("");
  }

  function beginEdit(source: Source) {
    setEditingId(source.id);
    setName(source.name);
    setFeedUrl(source.feed_url);
    setInterval(source.poll_interval_minutes);
    setIncludeKeywords(asKeywords(source.include_keywords));
    setExcludeKeywords(asKeywords(source.exclude_keywords));
    setSourceRetention(source.retention_days == null ? "" : String(source.retention_days));
    setError("");
    setNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    const payload = {
      name: name.trim(), feedUrl: feedUrl.trim(), pollIntervalMinutes: interval,
      includeKeywords, excludeKeywords,
      retentionDays: sourceRetention.trim() ? Number(sourceRetention) : null
    };
    try {
      const response = await fetch("/api/desk/sources", {
        method: editingId ? "PATCH" : "POST",
        headers,
        body: JSON.stringify(editingId ? { ...payload, sourceId: editingId } : payload)
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "ذخیره منبع ناموفق بود.");
      resetForm();
      setNotice(editingId ? "تنظیمات منبع به‌روزرسانی شد." : "منبع جدید ثبت شد و در چرخه بعدی بررسی می‌شود.");
      await loadData(initData);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطای نامشخص در ذخیره منبع.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleSource(source: Source) {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/desk/sources", {
        method: "PATCH", headers,
        body: JSON.stringify({
          sourceId: source.id, enabled: !source.enabled,
          name: source.name, feedUrl: source.feed_url,
          pollIntervalMinutes: source.poll_interval_minutes,
          includeKeywords: asKeywords(source.include_keywords),
          excludeKeywords: asKeywords(source.exclude_keywords),
          retentionDays: source.retention_days
        })
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "تغییر وضعیت منبع انجام نشد.");
      await loadData(initData);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطای نامشخص.");
    } finally {
      setSaving(false);
    }
  }

  async function archiveSource(source: Source) {
    if (!window.confirm(`منبع «${source.name}» بایگانی شود؟ خبرها و سوابق قبلی حذف نمی‌شوند.`)) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/desk/sources", {
        method: "DELETE", headers,
        body: JSON.stringify({ sourceId: source.id })
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "بایگانی منبع انجام نشد.");
      await loadData(initData);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطای نامشخص.");
    } finally {
      setSaving(false);
    }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/desk/sources", {
        method: "POST", headers,
        body: JSON.stringify({ action: "settings", ...settings })
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "ذخیره تنظیمات انجام نشد.");
      setNotice("تنظیمات نگهداری ذخیره شد.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطای نامشخص.");
    } finally {
      setSaving(false);
    }
  }

  const activeSources = sources.filter((source) => !source.archived_at);
  const archivedSources = sources.filter((source) => Boolean(source.archived_at));

  if (!telegramReady && !loading) {
    return <main dir="rtl" className="source-shell"><section className="source-panel"><h1>مدیریت منابع خبری</h1><p>این بخش فقط از داخل Telegram Mini App قابل استفاده است.</p><a href="/desk">بازگشت به میز خبر</a></section></main>;
  }

  return (
    <main dir="rtl" className="source-shell">
      <header className="source-header">
        <div><p className="eyebrow">CONTENT ENGINE / CONTROL PANEL</p><h1>منابع خبری</h1><p className="muted">مدیریت RSS و Atom، فاصله بررسی، فیلترها و نگهداری خبرها</p></div>
        <a className="back-link" href="/desk">بازگشت به میز خبر <span>↗</span></a>
      </header>

      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice success">{notice}</div>}

      <div className="source-grid">
        <section className="source-panel">
          <div className="panel-heading"><div><h2>{editingId ? "ویرایش منبع" : "افزودن منبع"}</h2><p>هر منبع زمان‌بندی و فیلتر مستقل دارد.</p></div><span className="section-index">01</span></div>
          <form onSubmit={saveSource} className="source-form">
            <label>نام منبع<input style={inputStyle} value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required placeholder="مثلاً The Verge" /></label>
            <label>آدرس RSS / Atom<input style={inputStyle} type="url" value={feedUrl} onChange={(event) => setFeedUrl(event.target.value)} required placeholder="https://example.com/feed.xml" dir="ltr" /></label>
            <div className="form-two">
              <label>فاصله بررسی (دقیقه)<input style={inputStyle} type="number" min={1} max={10080} value={interval} onChange={(event) => setInterval(Number(event.target.value))} required /></label>
              <label>نگهداری اختصاصی خبرها (روز)<input style={inputStyle} type="number" min={1} max={365} value={sourceRetention} onChange={(event) => setSourceRetention(event.target.value)} placeholder={`پیش‌فرض: ${settings.retentionDays}`} /></label>
            </div>
            <label>کلمات مجاز <small>اگر خالی نباشد، وجود حداقل یکی از این کلمات در عنوان یا متن لازم است.</small><textarea style={inputStyle} rows={2} value={includeKeywords} onChange={(event) => setIncludeKeywords(event.target.value)} placeholder="مثلاً PlayStation، Xbox، Steam" /></label>
            <label>کلمات غیرمجاز <small>وجود هرکدام از این کلمات، خبر را با وضعیت «فیلتر شد» ثبت می‌کند و برای بررسی ارسال نمی‌کند.</small><textarea style={inputStyle} rows={2} value={excludeKeywords} onChange={(event) => setExcludeKeywords(event.target.value)} placeholder="مثلاً Giveaway، Sponsored" /></label>
            <div className="form-actions"><button className="primary-button" disabled={saving}>{saving ? "در حال ذخیره…" : editingId ? "ذخیره تغییرات" : "ثبت منبع"}</button>{editingId && <button type="button" className="secondary-button" onClick={resetForm}>انصراف</button>}</div>
          </form>
          <p className="footnote">فقط فیدهای HTTPS عمومی پذیرفته می‌شوند. آدرس‌های داخلی، IP خصوصی و تغییرمسیر به مقصدهای خصوصی مسدود هستند. Workflow گیت‌هاب هر ۵ دقیقه اجرا می‌شود؛ برای فاصله‌های کوتاه‌تر، زمان‌بندی خارجی را هر دقیقه تنظیم کن.</p>
        </section>

        <section className="source-panel list-panel">
          <div className="panel-heading"><div><h2>فهرست منابع</h2><p>{activeSources.length} منبع فعال یا قابل مدیریت</p></div><span className="section-index">02</span></div>
          {loading ? <div className="empty">در حال دریافت اطلاعات…</div> : activeSources.length === 0 ? <div className="empty">هنوز منبعی ثبت نشده است.</div> : (
            <div className="source-list">
              {activeSources.map((source) => (
                <article className="source-item" key={source.id}>
                  <div className="source-item-top">
                    <div className="source-name"><span className={`status-dot ${source.enabled ? "online" : "offline"}`} /><div><strong>{source.name}</strong><small>{source.kind.toUpperCase()} · هر {source.poll_interval_minutes} دقیقه</small></div></div>
                    <span className={`status-pill ${source.last_status === "success" ? "ok" : source.last_status === "failed" ? "failed" : "neutral"}`}>{source.last_status === "success" ? "سالم" : source.last_status === "failed" ? "خطا" : source.last_status === "never" ? "جدید" : source.last_status}</span>
                  </div>
                  <div className="source-url" dir="ltr">{source.feed_url}</div>
                  <div className="source-meta"><span>آخرین بررسی: {formatDate(source.last_fetched_at)}</span><span>{source.last_item_count} دریافت · {source.last_inserted_count} جدید</span><span>{source.pending_articles} در صف بررسی</span></div>
                  {source.last_error && <p className="source-error">{source.last_error}</p>}
                  <div className="source-actions">
                    <button style={buttonStyle} onClick={() => beginEdit(source)}>تنظیمات</button>
                    <button style={buttonStyle} onClick={() => void toggleSource(source)} disabled={saving}>{source.enabled ? "توقف" : "فعال‌سازی"}</button>
                    <button className="archive-button" onClick={() => void archiveSource(source)} disabled={saving}>بایگانی</button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {archivedSources.length > 0 && <details className="archived-list"><summary>منابع بایگانی‌شده ({archivedSources.length})</summary>{archivedSources.map((source) => <div key={source.id} className="archived-row"><span>{source.name}</span><button style={buttonStyle} onClick={() => void toggleSource(source)} disabled={saving}>فعال‌سازی مجدد</button></div>)}</details>}
        </section>
      </div>

      <section className="source-panel retention-panel">
        <div className="panel-heading"><div><h2>سیاست نگهداری داده‌ها</h2><p>حذف واقعی رکوردهای نهایی از دیتابیس؛ موارد حل‌نشده حفظ می‌شوند.</p></div><span className="section-index">03</span></div>
        <form className="retention-form" onSubmit={saveSettings}>
          <label>خبرهای نهایی (روز)<input style={inputStyle} type="number" min={1} max={365} value={settings.retentionDays} onChange={(event) => setSettings({ ...settings, retentionDays: Number(event.target.value) })} /></label>
          <label>Dedup Registry (روز)<input style={inputStyle} type="number" min={30} max={730} value={settings.dedupRetentionDays} onChange={(event) => setSettings({ ...settings, dedupRetentionDays: Number(event.target.value) })} /></label>
          <label>تاریخچه اجراها (روز)<input style={inputStyle} type="number" min={1} max={365} value={settings.logRetentionDays} onChange={(event) => setSettings({ ...settings, logRetentionDays: Number(event.target.value) })} /></label>
          <button className="primary-button" disabled={saving}>ذخیره سیاست نگهداری</button>
        </form>
        <p className="footnote">خبرهای منتشرشده، ردشده، فیلترشده و نهایی‌شده پس از پایان مهلت حذف می‌شوند. خبرهای در انتظار بررسی، در حال پردازش یا دارای خطای قابل Retry حذف خودکار نمی‌شوند. نگهداری اختصاصی هر منبع بر مقدار کلی اولویت دارد.</p>
      </section>
    </main>
  );
}

const styles = `
.source-shell{min-height:100vh;background:#0d0e11;color:#f1f2f4;padding:36px 28px 64px;font-family:var(--font-vazirmatn),sans-serif;box-sizing:border-box}
.source-shell *{box-sizing:border-box}.source-header{max-width:1180px;margin:0 auto 26px;display:flex;align-items:flex-end;justify-content:space-between;gap:20px}.eyebrow{font:600 10px/1.5 ui-monospace,monospace;letter-spacing:1.4px;color:#8f95a3;margin:0 0 7px}.source-header h1{font-size:25px;line-height:1.3;margin:0 0 7px;font-weight:700}.muted,.panel-heading p{color:#9298a5;font-size:12px;margin:0}.back-link{color:#d9dce2;text-decoration:none;border:1px solid #343741;border-radius:7px;padding:8px 12px;font-size:12px}.source-grid{max-width:1180px;margin:0 auto;display:grid;grid-template-columns:minmax(320px,.9fr) minmax(420px,1.1fr);gap:16px;align-items:start}.source-panel{background:#17191f;border:1px solid #2b2e37;border-radius:10px;padding:20px;min-width:0}.panel-heading{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:20px}.panel-heading h2{font-size:15px;margin:0 0 4px;font-weight:650}.section-index{font:12px ui-monospace,monospace;color:#767d8b}.source-form{display:grid;gap:15px}.source-form label,.retention-form label{display:grid;gap:6px;color:#dfe1e6;font-size:12px}.source-form label small{font-size:10px;color:#858b99;font-weight:400}.source-form textarea{resize:vertical;line-height:1.7}.form-two{display:grid;grid-template-columns:1fr 1fr;gap:12px}.form-actions,.source-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.primary-button,.secondary-button,.archive-button{border:1px solid #414551;border-radius:7px;padding:9px 14px;font:inherit;font-size:12px;cursor:pointer}.primary-button{background:#f0b323;color:#181818;border-color:#f0b323;font-weight:700}.secondary-button{background:#252832;color:#e8e9ed}.archive-button{border:0;background:transparent;color:#d68a84}.primary-button:disabled,.secondary-button:disabled,.source-actions button:disabled{opacity:.55;cursor:not-allowed}.footnote{font-size:10px;line-height:1.9;color:#828896;margin:16px 0 0}.source-list{display:grid;gap:10px}.source-item{border:1px solid #30333d;border-radius:8px;padding:13px;background:#14161b}.source-item-top,.source-name{display:flex;align-items:center;justify-content:space-between;gap:10px}.source-name{justify-content:flex-start;min-width:0}.source-name>div{display:grid;gap:2px;min-width:0}.source-name strong{font-size:13px}.source-name small{font:10px ui-monospace,monospace;color:#858b99}.status-dot{width:7px;height:7px;border-radius:50%;flex:none}.status-dot.online{background:#75dd04;box-shadow:0 0 0 3px #75dd041a}.status-dot.offline{background:#717784}.status-pill{font-size:10px;border-radius:20px;padding:3px 8px;white-space:nowrap}.status-pill.ok{color:#9fe26b;background:#75dd0418}.status-pill.failed{color:#f18a86;background:#e25d5718}.status-pill.neutral{color:#a7adba;background:#ffffff0b}.source-url{overflow-wrap:anywhere;font:10px/1.7 ui-monospace,monospace;color:#9da4b1;margin:10px 0 8px}.source-meta{display:flex;gap:8px 14px;flex-wrap:wrap;color:#828a98;font-size:10px}.source-error{color:#e58b86;font-size:11px;line-height:1.7;margin:8px 0}.source-actions{border-top:1px solid #2c2f38;padding-top:10px;margin-top:10px}.source-actions button{font-size:11px;padding:6px 10px}.empty{padding:34px 12px;text-align:center;color:#828896;font-size:12px}.archived-list{border-top:1px solid #2e313b;margin-top:14px;padding-top:12px;color:#aab0bc;font-size:11px}.archived-list summary{cursor:pointer}.archived-row{display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid #2a2d36}.retention-panel{max-width:1180px;margin:16px auto 0}.retention-form{display:grid;grid-template-columns:repeat(3,minmax(120px,1fr)) auto;gap:12px;align-items:end}.notice{max-width:1180px;margin:0 auto 14px;padding:10px 13px;border-radius:7px;font-size:12px}.notice.error{border:1px solid #763e3e;color:#f1aaa5;background:#6c29291b}.notice.success{border:1px solid #496c36;color:#b5e295;background:#507d2918}
@media(max-width:850px){.source-shell{padding:24px 14px 40px}.source-grid{grid-template-columns:1fr}.source-header{align-items:flex-start}.retention-form{grid-template-columns:1fr 1fr}.retention-form button{grid-column:1/-1}}
@media(max-width:480px){.source-header{display:block}.back-link{display:inline-block;margin-top:14px}.form-two,.retention-form{grid-template-columns:1fr}.source-panel{padding:15px}}
`;

if (typeof document !== "undefined" && !document.getElementById("content-engine-sources-css")) {
  const style = document.createElement("style");
  style.id = "content-engine-sources-css";
  style.textContent = styles;
  document.head.appendChild(style);
}
