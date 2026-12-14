"use client";

import { SourceFields } from "@/components/source-fields";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Badge, Card, Empty, Field, Gate, Modal, Shell, Skeleton, Stat, Switch, Toast, useConfirm } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { dateTime, fa } from "@/lib/format";
import { useTelegram } from "@/lib/use-telegram";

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

const emptySettings: Settings = { retentionDays: 14, dedupRetentionDays: 365, logRetentionDays: 90 };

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

function statusOf(source: Source): { tone: Tone; label: string } {
  if (source.last_status === "success") return { tone: "ok", label: "سالم" };
  if (source.last_status === "failed") return { tone: "err", label: "خطا" };
  if (source.last_status === "never") return { tone: "neutral", label: "جدید" };
  return { tone: "neutral", label: source.last_status };
}

export function SourcesClient() {
  const { initData, status: telegramStatus, projectId } = useTelegram();
  const { ask, dialog } = useConfirm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sources, setSources] = useState<Source[]>([]);
  const [settings, setSettings] = useState<Settings>(emptySettings);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [name, setName] = useState("");
  const [telegram, setTelegram] = useState(false);
  const [feedUrl, setFeedUrl] = useState("");
  const [pollInterval, setPollInterval] = useState(10);
  const [includeKeywords, setIncludeKeywords] = useState("");
  const [excludeKeywords, setExcludeKeywords] = useState("");
  const [sourceRetention, setSourceRetention] = useState("");

  const headers = useMemo(() => ({
    "content-type": "application/json",
    "x-telegram-init-data": initData,
    "x-project-id": projectId
  }), [initData, projectId]);

  const loadData = useCallback(async (auth: string) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/desk/sources", {
        method: "GET", cache: "no-store",
        headers: { "x-telegram-init-data": auth, "x-project-id": projectId }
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
  }, [projectId]);

  useEffect(() => {
    if (initData) void loadData(initData);
  }, [initData, loadData]);

  function resetForm() {
    setEditingId(null);
    setFormOpen(false);
    setAdvancedOpen(false);
    setName("");
    setTelegram(false);
    setFeedUrl("");
    setPollInterval(10);
    setIncludeKeywords("");
    setExcludeKeywords("");
    setSourceRetention("");
  }

  function openCreate() {
    resetForm();
    setFormOpen(true);
  }

  function beginEdit(source: Source) {
    const include = asKeywords(source.include_keywords);
    const exclude = asKeywords(source.exclude_keywords);
    setEditingId(source.id);
    setName(source.name);
    setTelegram(source.kind === "telegram");
    setFeedUrl(source.feed_url);
    setPollInterval(source.poll_interval_minutes);
    setIncludeKeywords(include);
    setExcludeKeywords(exclude);
    setSourceRetention(source.retention_days == null ? "" : String(source.retention_days));
    setAdvancedOpen(Boolean(include || exclude || source.retention_days != null));
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  async function saveSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    const payload = {
      kind: telegram ? "telegram" : "rss", name: name.trim(), feedUrl: feedUrl.trim(), pollIntervalMinutes: pollInterval,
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
      setNotice(editingId ? "تنظیمات منبع به‌روزرسانی شد." : "منبع ثبت شد. آن را به یک کانکشن فعال وصل کن و نسخهٔ مسیر را منتشر کن.");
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
    const confirmed = await ask({
      title: `منبع «${source.name}» بایگانی شود؟`,
      description: "خبرها و سوابق قبلی حذف نمی‌شوند و هر زمان می‌توانی منبع را دوباره فعال کنی.",
      confirmLabel: "بایگانی",
      danger: true
    });
    if (!confirmed) return;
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
      setSettingsOpen(false);
      setNotice("تنظیمات نگهداری ذخیره شد.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطای نامشخص.");
    } finally {
      setSaving(false);
    }
  }

  const activeSources = sources.filter((source) => !source.archived_at);
  const archivedSources = sources.filter((source) => Boolean(source.archived_at));
  const enabledCount = activeSources.filter((source) => source.enabled).length;
  const failingCount = activeSources.filter((source) => source.last_status === "failed").length;
  const pendingTotal = activeSources.reduce((sum, source) => sum + Number(source.pending_articles || 0), 0);

  if (telegramStatus === "outside") return <Gate />;

  return (
    <Shell title="منابع خبری" busy={loading || saving}>
      <div className="ce-page">
        <div className="ce-page-head">
          <div>
            <h1>منابع خبری</h1>
            <p>مدیریت فیدهای RSS و Atom، کانال‌های تلگرام و فیلترهای ورودی</p>
          </div>
          <div className="ce-page-actions">
            <button type="button" className="ce-btn" onClick={() => setSettingsOpen(true)}>
              <Icon name="sliders" size={14} />
              سیاست نگهداری
            </button>
            <button type="button" className="ce-btn ce-btn-primary" onClick={openCreate}>
              <Icon name="plus" size={14} />
              افزودن منبع
            </button>
          </div>
        </div>

        <div className="ce-stats">
          <Stat label="منابع فعال" value={fa(enabledCount)} note={`از ${fa(activeSources.length)} منبع`} />
          <Stat label="در صف بررسی" value={fa(pendingTotal)} note="خبرهای منتظر تصمیم" />
          <Stat label="منابع دارای خطا" value={fa(failingCount)} note={failingCount ? "نیازمند بررسی" : "همه سالم‌اند"} />
        </div>

        <Card title="فهرست منابع" description={`${fa(activeSources.length)} منبع فعال یا قابل مدیریت`} flush>
          {loading && sources.length === 0 ? (
            <Skeleton rows={3} />
          ) : activeSources.length === 0 ? (
            <Empty title="هنوز منبعی ثبت نشده است" icon="rss">یک فید یا کانال تلگرام اضافه کن و آن را به کانکشن پروژه وصل کن.</Empty>
          ) : (
            <div className="ce-items">
              {activeSources.map((source) => {
                const state = statusOf(source);
                return (
                  <article className="ce-item" key={source.id}>
                    <div className="ce-ident">
                      <i className="ce-dot" data-tone={source.enabled ? "ok" : "neutral"} />
                      <div>
                        <strong>{source.name}</strong>
                        <span className="ce-sub ce-mono" dir="ltr">{source.feed_url}</span>
                      </div>
                    </div>
                    <div style={{ display: "grid", gap: 6 }}>
                      <div className="ce-actions">
                        <Badge tone={state.tone} dot>{state.label}</Badge>
                        <span className="ce-sub">{source.kind === "telegram" ? "تلگرام · وب‌هوک" : `${source.kind.toUpperCase()} · هر ${fa(source.poll_interval_minutes)} دقیقه`}</span>
                      </div>
                      <div className="ce-meta">
                        <span>آخرین دریافت {dateTime(source.last_fetched_at, "هنوز خبری نرسیده")}</span>
                        <span>{fa(source.last_item_count)} دریافت · {fa(source.last_inserted_count)} جدید</span>
                        <span>{fa(source.pending_articles)} در صف بررسی</span>
                      </div>
                      {source.last_error && <p className="ce-note-err">{source.last_error}</p>}
                    </div>
                    <div className="ce-actions">
                      <Switch
                        checked={source.enabled}
                        disabled={saving}
                        onChange={() => void toggleSource(source)}
                        ariaLabel={source.enabled ? "توقف منبع" : "فعال‌سازی منبع"}
                      />
                      <button type="button" className="ce-btn ce-btn-sm" onClick={() => beginEdit(source)}>
                        <Icon name="edit" size={13} />
                        تنظیمات
                      </button>
                      <button type="button" className="ce-btn ce-btn-sm ce-btn-ghost" onClick={() => void archiveSource(source)} disabled={saving}>
                        <Icon name="archive" size={13} />
                        بایگانی
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </Card>

        {archivedSources.length > 0 && (
          <section className="ce-card">
            <details className="ce-details">
              <summary>
                <span>منابع بایگانی‌شده ({fa(archivedSources.length)})</span>
                <Icon name="chevron" size={14} />
              </summary>
              {archivedSources.map((source) => (
                <div key={source.id} className="ce-details-row">
                  <span>{source.name}</span>
                  <button type="button" className="ce-btn ce-btn-sm" onClick={() => void toggleSource(source)} disabled={saving}>
                    فعال‌سازی مجدد
                  </button>
                </div>
              ))}
            </details>
          </section>
        )}
      </div>

      <Modal
        open={formOpen}
        onClose={resetForm}
        onSubmit={saveSource}
        size="lg"
        title={editingId ? "ویرایش منبع" : "افزودن منبع"}
        description="هر منبع زمان‌بندی و فیلتر مستقل دارد."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={resetForm}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={saving}>
              {saving && <span className="ce-spin" />}
              {editingId ? "ذخیره تغییرات" : "ثبت منبع"}
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="نام منبع">
            <input className="ce-input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required placeholder="مثلاً The Verge" />
          </Field>
          <SourceFields telegram={telegram} locked={Boolean(editingId)} onKind={setTelegram}
            url={feedUrl} onUrl={setFeedUrl} interval={String(pollInterval)} onInterval={(value) => setPollInterval(Number(value))} />

          <div>
            <button type="button" className="ce-btn ce-btn-sm ce-btn-ghost" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((value) => !value)}>
              <Icon name="sliders" size={13} />
              {advancedOpen ? "بستن تنظیمات پیشرفته" : "تنظیمات پیشرفته"}
            </button>
          </div>

          {advancedOpen && (
            <>
              <Field label="نگهداری اختصاصی خبرها" hint="روز">
                <input className="ce-input" type="number" min={1} max={365} value={sourceRetention} onChange={(event) => setSourceRetention(event.target.value)} placeholder={`پیش‌فرض: ${settings.retentionDays}`} />
              </Field>
              <Field label="کلمات مجاز">
                <textarea className="ce-textarea" rows={2} value={includeKeywords} onChange={(event) => setIncludeKeywords(event.target.value)} placeholder="مثلاً PlayStation، Xbox، Steam" />
                <span className="ce-help">اگر خالی نباشد، وجود حداقل یکی از این کلمات در عنوان یا متن لازم است.</span>
              </Field>
              <Field label="کلمات غیرمجاز">
                <textarea className="ce-textarea" rows={2} value={excludeKeywords} onChange={(event) => setExcludeKeywords(event.target.value)} placeholder="مثلاً Giveaway، Sponsored" />
                <span className="ce-help">وجود هرکدام از این کلمات، خبر را با وضعیت «فیلتر شد» ثبت می‌کند و برای بررسی ارسال نمی‌شود.</span>
              </Field>
            </>
          )}

          {!telegram && <p className="ce-help">
            فقط فیدهای HTTPS عمومی پذیرفته می‌شوند. آدرس‌های داخلی، IP خصوصی و تغییرمسیر به مقصدهای خصوصی مسدود هستند.
            Workflow گیت‌هاب هر ۵ دقیقه اجرا می‌شود؛ برای فاصله‌های کوتاه‌تر، زمان‌بندی خارجی را هر دقیقه تنظیم کن.
          </p>}
        </div>
      </Modal>

      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSubmit={saveSettings}
        size="sm"
        title="سیاست نگهداری داده‌ها"
        description="حذف واقعی رکوردهای نهایی از دیتابیس؛ موارد حل‌نشده حفظ می‌شوند."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={() => setSettingsOpen(false)}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={saving}>
              {saving && <span className="ce-spin" />}
              ذخیره
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="خبرهای نهایی" hint="روز">
            <input className="ce-input" type="number" min={1} max={365} value={settings.retentionDays} onChange={(event) => setSettings({ ...settings, retentionDays: Number(event.target.value) })} />
          </Field>
          <Field label="Dedup Registry" hint="روز">
            <input className="ce-input" type="number" min={30} max={730} value={settings.dedupRetentionDays} onChange={(event) => setSettings({ ...settings, dedupRetentionDays: Number(event.target.value) })} />
          </Field>
          <Field label="تاریخچه اجراها" hint="روز">
            <input className="ce-input" type="number" min={1} max={365} value={settings.logRetentionDays} onChange={(event) => setSettings({ ...settings, logRetentionDays: Number(event.target.value) })} />
          </Field>
          <p className="ce-help">خبرهای منتشرشده، ردشده و فیلترشده پس از پایان مهلت حذف می‌شوند. نگهداری اختصاصی هر منبع بر مقدار کلی اولویت دارد.</p>
        </div>
      </Modal>

      {dialog}

      {(error || notice) && (
        <Toast
          tone={error ? "error" : "ok"}
          message={error || notice}
          onClose={() => { setError(""); setNotice(""); }}
        />
      )}
    </Shell>
  );
}
