"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties, FormEvent, ReactNode } from "react";

type Provider = "gemini" | "openai" | "anthropic" | "openai_compatible";
type Connection = {
  id: string;
  name: string;
  provider: Provider;
  base_url: string | null;
  key_hint: string;
  enabled: boolean;
  daily_request_limit: number | null;
  daily_token_limit: number | string | null;
  usage_date: string;
  requests_today: number;
  input_tokens_today: number | string;
  output_tokens_today: number | string;
  last_status: string;
  last_error: string | null;
  last_used_at: string | null;
  exhausted_until: string | null;
  profile_count: number;
};
type Profile = {
  id: string;
  name: string;
  connection_id: string;
  connection_name: string;
  provider: Provider;
  model_id: string;
  temperature: number | string;
  max_output_tokens: number;
  timeout_seconds: number;
  priority: number;
  enabled: boolean;
};
type UsageEvent = {
  id: number;
  connection_id: string | null;
  profile_id: string | null;
  provider: Provider;
  model_id: string;
  status: string;
  input_tokens: number | string;
  output_tokens: number | string;
  latency_ms: number;
  error_message: string | null;
  created_at: string;
};
type TelegramWebApp = { initData?: string; ready?: () => void; expand?: () => void; setHeaderColor?: (color: string) => void; setBackgroundColor?: (color: string) => void };


const panel: CSSProperties = { background: "#17191f", border: "1px solid #2b2e37", borderRadius: 10, padding: 20, minWidth: 0 };
const input: CSSProperties = { width: "100%", minWidth: 0, border: "1px solid #343741", borderRadius: 7, background: "#15171d", color: "#f3f4f6", padding: "10px 11px", outline: "none", font: "inherit", boxSizing: "border-box" };
const button: CSSProperties = { border: "1px solid #3a3d47", borderRadius: 7, background: "#232630", color: "#f4f4f5", padding: "8px 12px", cursor: "pointer", font: "inherit", fontSize: 12 };
const primary: CSSProperties = { ...button, background: "#f0b323", color: "#181818", borderColor: "#f0b323", fontWeight: 700 };
const providers: { id: Provider; label: string }[] = [
  { id: "gemini", label: "Google Gemini" },
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic Claude" },
  { id: "openai_compatible", label: "OpenAI-Compatible" }
];

function providerName(provider: Provider): string {
  return providers.find((item) => item.id === provider)?.label || provider;
}
function number(value: number | string | null | undefined): string {
  return new Intl.NumberFormat("fa-IR").format(Number(value || 0));
}
function date(value: string | null | undefined): string {
  if (!value) return "ثبت نشده";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "نامشخص" : new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

export function ModelsClient() {
  const [initData, setInitData] = useState("");
  const [telegramReady, setTelegramReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connections, setConnections] = useState<Connection[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [events, setEvents] = useState<UsageEvent[]>([]);
  const [encryptionReady, setEncryptionReady] = useState(false);
  const [connectionId, setConnectionId] = useState("");
  const [connectionName, setConnectionName] = useState("");
  const [provider, setProvider] = useState<Provider>("gemini");
  const [connectionOriginalProvider, setConnectionOriginalProvider] = useState<Provider | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [requestLimit, setRequestLimit] = useState("");
  const [tokenLimit, setTokenLimit] = useState("");
  const [connectionEnabled, setConnectionEnabled] = useState(true);
  const [profileId, setProfileId] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileConnectionId, setProfileConnectionId] = useState("");
  const [modelId, setModelId] = useState("");
  const [temperature, setTemperature] = useState("0.2");
  const [maxOutputTokens, setMaxOutputTokens] = useState("700");
  const [timeoutSeconds, setTimeoutSeconds] = useState("7");
  const [priority, setPriority] = useState("100");
  const [profileEnabled, setProfileEnabled] = useState(true);
  const [testResult, setTestResult] = useState("");

  const headers = useMemo(() => ({
    "content-type": "application/json",
    "x-telegram-init-data": initData
  }), [initData]);

  const loadData = useCallback(async (auth: string) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/desk/models", { method: "GET", cache: "no-store", headers: { "x-telegram-init-data": auth } });
      const result = await response.json() as { ok?: boolean; error?: string; connections?: Connection[]; profiles?: Profile[]; events?: UsageEvent[]; encryptionReady?: boolean };
      if (!response.ok || !result.ok) throw new Error(result.error || "دریافت تنظیمات مدل‌ها ناموفق بود.");
      const nextConnections = result.connections || [];
      const nextProfiles = result.profiles || [];
      setConnections(nextConnections);
      setProfiles(nextProfiles);
      setEvents(result.events || []);
      setEncryptionReady(Boolean(result.encryptionReady));
      setProfileConnectionId((current) => nextConnections.some((item) => item.id === current) ? current : nextConnections[0]?.id || "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const webApp = window.Telegram?.WebApp;
      if (!webApp?.initData) return false;
      webApp.ready?.();
      webApp.expand?.();
      webApp.setHeaderColor?.("#0d0e11");
      webApp.setBackgroundColor?.("#0d0e11");
      setInitData(webApp.initData);
      setTelegramReady(true);
      void loadData(webApp.initData);
      return true;
    };
    if (!connect()) timer = setTimeout(() => setLoading(false), 2500);
    const onReady = () => { connect(); };
    window.addEventListener("telegram-webapp-ready", onReady);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("telegram-webapp-ready", onReady);
    };
  }, [loadData]);

  async function send(action: string, values: Record<string, unknown> = {}) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/desk/models", { method: "POST", headers, body: JSON.stringify({ action, ...values }) });
      const result = await response.json() as { ok?: boolean; error?: string; profileId?: string; connectionId?: string; result?: { title: string; summary: string; provider: Provider; model: string } };
      if (!response.ok || !result.ok) throw new Error(result.error || "عملیات انجام نشد.");
      return result;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطای نامشخص.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  function resetConnection() {
    setConnectionId(""); setConnectionName(""); setProvider("gemini"); setConnectionOriginalProvider(null); setBaseUrl(""); setApiKey("");
    setRequestLimit(""); setTokenLimit(""); setConnectionEnabled(true);
  }

  function editConnection(item: Connection) {
    setConnectionId(item.id); setConnectionName(item.name); setProvider(item.provider); setConnectionOriginalProvider(item.provider); setBaseUrl(item.base_url || ""); setApiKey("");
    setRequestLimit(item.daily_request_limit == null ? "" : String(item.daily_request_limit));
    setTokenLimit(item.daily_token_limit == null ? "" : String(item.daily_token_limit)); setConnectionEnabled(item.enabled);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await send("save_connection", {
      connectionId: connectionId || undefined,
      name: connectionName,
      provider,
      baseUrl: provider === "openai_compatible" ? baseUrl : null,
      apiKey,
      dailyRequestLimit: requestLimit ? Number(requestLimit) : null,
      dailyTokenLimit: tokenLimit ? Number(tokenLimit) : null,
      enabled: connectionEnabled
    });
    if (!saved) return;
    resetConnection();
    setNotice(connectionId ? "اتصال به‌روزرسانی شد." : "اتصال جدید ذخیره شد.");
    await loadData(initData);
  }

  async function deleteConnection(item: Connection) {
    if (!window.confirm(`اتصال «${item.name}» و تمام پروفایل‌های وابسته به آن حذف شوند؟ این کار قابل بازگشت نیست.`)) return;
    const result = await send("delete_connection", { connectionId: item.id });
    if (!result) return;
    setNotice("اتصال حذف شد.");
    if (connectionId === item.id) resetConnection();
    await loadData(initData);
  }

  function resetProfile() {
    setProfileId(""); setProfileName(""); setModelId(""); setTemperature("0.2"); setMaxOutputTokens("700");
    setTimeoutSeconds("7"); setPriority("100"); setProfileEnabled(true); setTestResult("");
  }

  function editProfile(item: Profile) {
    setProfileId(item.id); setProfileName(item.name); setProfileConnectionId(item.connection_id); setModelId(item.model_id);
    setTemperature(String(item.temperature)); setMaxOutputTokens(String(item.max_output_tokens)); setTimeoutSeconds(String(item.timeout_seconds));
    setPriority(String(item.priority)); setProfileEnabled(item.enabled); setTestResult("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await send("save_profile", {
      profileId: profileId || undefined, name: profileName, connectionId: profileConnectionId,
      modelId, temperature: Number(temperature), maxOutputTokens: Number(maxOutputTokens),
      timeoutSeconds: Number(timeoutSeconds), priority: Number(priority), enabled: profileEnabled
    });
    if (!saved) return;
    resetProfile();
    setNotice("پروفایل مدل ذخیره شد.");
    await loadData(initData);
  }

  async function testModel(item: Profile) {
    setTestResult("");
    const result = await send("test_profile", { profileId: item.id });
    if (!result?.result) return;
    const output = result.result;
    setTestResult(`${providerName(output.provider)} · ${output.model}\n\n${output.title}\n\n${output.summary}`);
    setNotice("تست مدل موفق بود؛ عنوان و خلاصه فارسی دریافت شد.");
    await loadData(initData);
  }

  async function toggleProfile(item: Profile) {
    const result = await send("toggle_profile", { profileId: item.id, enabled: !item.enabled });
    if (!result) return;
    await loadData(initData);
  }

  async function deleteProfile(item: Profile) {
    if (!window.confirm(`پروفایل «${item.name}» حذف شود؟`)) return;
    const result = await send("delete_profile", { profileId: item.id });
    if (!result) return;
    if (profileId === item.id) resetProfile();
    setNotice("پروفایل حذف شد.");
    await loadData(initData);
  }

  if (!telegramReady && !loading) {
    return <main dir="rtl" style={shell}><section style={{ ...panel, maxWidth: 560, margin: "15vh auto" }}><h1>مدیریت مدل‌های AI</h1><p style={muted}>این بخش فقط از داخل Telegram Mini App قابل استفاده است.</p><a href="/desk" style={link}>بازگشت به میز خبر</a></section></main>;
  }

  const activeProfiles = profiles.filter((item) => item.enabled);

  return (
    <main dir="rtl" style={shell}>
      <header style={header}>
        <div>
          <p style={eyebrow}>CONTENT ENGINE / AI CONTROL</p>
          <h1 style={heading}>اتصالات و پروفایل‌های AI</h1>
          <p style={muted}>مدیریت API Key، انتخاب مدل، اولویت اجرا و سقف مصرف روزانه</p>
        </div>
        <a href="/desk" style={link}>بازگشت به میز خبر ↗</a>
      </header>

      {error && <div style={alertError}>{error}</div>}
      {notice && <div style={alertOk}>{notice}</div>}
      {!encryptionReady && <div style={alertError}>APP_ENCRYPTION_KEY تنظیم نشده است. تا تنظیم آن امکان ذخیره API Key وجود ندارد.</div>}

      <section style={summaryGrid}>
        <Summary title="اتصالات" value={number(connections.length)} note="کلیدها به‌صورت رمزنگاری‌شده نگهداری می‌شوند." />
        <Summary title="پروفایل‌های فعال" value={number(activeProfiles.length)} note="پروفایل‌هایی که در تولید پیش‌نویس خبر فعال هستند." />
        <Summary title="درخواست‌های امروز" value={number(connections.reduce((sum, item) => sum + Number(item.requests_today || 0), 0))} note="در سطح اتصال؛ درخواست‌های ناموفق نیز محاسبه می‌شوند." />
      </section>

      <div style={contentGrid}>
        <section style={panel}>
          <div style={sectionHead}><div><h2 style={subheading}>{connectionId ? "ویرایش اتصال" : "افزودن اتصال"}</h2><p style={muted}>کلید API فقط یک‌بار ارسال و در دیتابیس رمزنگاری می‌شود.</p></div><span style={sectionNo}>01</span></div>
          <form onSubmit={saveConnection} style={form}>
            <Field label="نام اتصال"><input style={input} value={connectionName} onChange={(e) => setConnectionName(e.target.value)} required maxLength={100} placeholder="مثلاً Gemini Main" /></Field>
            <Field label="ارائه‌دهنده"><select style={input} value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>{providers.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></Field>
            {provider === "openai_compatible" && <Field label="Base URL (HTTPS)" hint="مثال: https://api.example.com/v1"><input style={input} dir="ltr" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required placeholder="https://..." /></Field>}
            <Field label={connectionId ? (provider !== connectionOriginalProvider ? "API Key جدید (به‌دلیل تغییر ارائه‌دهنده الزامی)" : "API Key جدید (خالی = بدون تغییر)") : "API Key"}><input style={input} dir="ltr" autoComplete="new-password" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} required={!connectionId || provider !== connectionOriginalProvider} placeholder={connectionId && provider === connectionOriginalProvider ? "برای حفظ کلید فعلی خالی بگذار" : "API key"} /></Field>
            <div style={twoColumns}>
              <Field label="سقف درخواست روزانه" hint="خالی = بدون محدودیت"><input style={input} type="number" min="1" max="1000000" value={requestLimit} onChange={(e) => setRequestLimit(e.target.value)} placeholder="نامحدود" /></Field>
              <Field label="سقف توکن روزانه" hint="خالی = بدون محدودیت"><input style={input} type="number" min="1" max="1000000000" value={tokenLimit} onChange={(e) => setTokenLimit(e.target.value)} placeholder="نامحدود" /></Field>
            </div>
            <label style={checkLabel}><input type="checkbox" checked={connectionEnabled} onChange={(e) => setConnectionEnabled(e.target.checked)} /> اتصال فعال باشد</label>
            <div style={actions}><button style={primary} disabled={busy || !encryptionReady}>{busy ? "در حال ذخیره…" : connectionId ? "ذخیره اتصال" : "ثبت اتصال"}</button>{connectionId && <button type="button" style={button} onClick={resetConnection}>انصراف</button>}</div>
          </form>
        </section>

        <section style={panel}>
          <div style={sectionHead}><div><h2 style={subheading}>اتصالات ثبت‌شده</h2><p style={muted}>{number(connections.length)} اتصال تعریف شده</p></div><span style={sectionNo}>02</span></div>
          {loading ? <Empty>در حال دریافت اطلاعات…</Empty> : connections.length === 0 ? <Empty>هنوز اتصالی ثبت نشده است.</Empty> : <div style={stack}>
            {connections.map((item) => <article key={item.id} style={itemCard}>
              <div style={itemTop}><div><strong>{item.name}</strong><p style={smallMuted}>{providerName(item.provider)} · {item.key_hint}</p></div><span style={pill(item.enabled && item.last_status !== "auth_error")}>{item.enabled ? item.last_status === "success" ? "سالم" : "فعال" : "غیرفعال"}</span></div>
              {item.base_url && <div style={urlText} dir="ltr">{item.base_url}</div>}
              <div style={statsLine}><span>{number(item.profile_count)} پروفایل</span><span>{number(item.requests_today)} درخواست امروز</span><span>{number(Number(item.input_tokens_today) + Number(item.output_tokens_today))} توکن</span></div>
              {item.last_error && <p style={errorText}>{item.last_error}</p>}
              {item.exhausted_until && <p style={smallMuted}>محدودیت موقت تا {date(item.exhausted_until)}</p>}
              <div style={actions}><button style={button} onClick={() => editConnection(item)}>تنظیمات</button><button style={dangerButton} disabled={busy} onClick={() => void deleteConnection(item)}>حذف اتصال</button></div>
            </article>)}
          </div>}
        </section>
      </div>

      <div style={contentGrid}>
        <section style={panel}>
          <div style={sectionHead}><div><h2 style={subheading}>{profileId ? "ویرایش پروفایل" : "پروفایل جدید"}</h2><p style={muted}>پروفایل، مدل و تنظیمات اجرای یک وظیفه مشخص را نگه می‌دارد.</p></div><span style={sectionNo}>03</span></div>
          <form onSubmit={saveProfile} style={form}>
            <Field label="نام پروفایل"><input style={input} value={profileName} onChange={(e) => setProfileName(e.target.value)} required maxLength={100} placeholder="مثلاً Fast News Draft" /></Field>
            <Field label="اتصال"><select style={input} value={profileConnectionId} onChange={(e) => setProfileConnectionId(e.target.value)} required>{connections.length === 0 && <option value="">ابتدا یک اتصال بساز</option>}{connections.map((item) => <option key={item.id} value={item.id}>{item.name} · {providerName(item.provider)}</option>)}</select></Field>
            <Field label="Model ID"><input style={input} dir="ltr" value={modelId} onChange={(e) => setModelId(e.target.value)} required maxLength={160} placeholder="gemini-3.1-flash-lite" /></Field>
            <div style={twoColumns}>
              <Field label="Temperature"><input style={input} type="number" min="0" max="2" step="0.05" value={temperature} onChange={(e) => setTemperature(e.target.value)} required /></Field>
              <Field label="حداکثر خروجی (توکن)"><input style={input} type="number" min="128" max="8000" value={maxOutputTokens} onChange={(e) => setMaxOutputTokens(e.target.value)} required /></Field>
              <Field label="Timeout (ثانیه)"><input style={input} type="number" min="5" max="7" value={timeoutSeconds} onChange={(e) => setTimeoutSeconds(e.target.value)} required /></Field>
              <Field label="اولویت اجرا"><input style={input} type="number" min="1" max="1000" value={priority} onChange={(e) => setPriority(e.target.value)} required /></Field>
            </div>
            <label style={checkLabel}><input type="checkbox" checked={profileEnabled} onChange={(e) => setProfileEnabled(e.target.checked)} /> پروفایل فعال باشد</label>
            <p style={footnote}>عدد اولویت کمتر یعنی اولویت بالاتر. برای اجرای سریع Scheduler، زمان درخواست واقعی در سمت سرور حداکثر ۷ ثانیه و بودجه کل AI محدود شده است. تست مدل نیز یک درخواست واقعی محسوب می‌شود و از سهمیه استفاده می‌کند.</p>
            <div style={actions}><button style={primary} disabled={busy || connections.length === 0}>{busy ? "در حال ذخیره…" : profileId ? "ذخیره پروفایل" : "ثبت پروفایل"}</button>{profileId && <button type="button" style={button} onClick={resetProfile}>انصراف</button>}</div>
          </form>
        </section>

        <section style={panel}>
          <div style={sectionHead}><div><h2 style={subheading}>پروفایل‌های مدل</h2><p style={muted}>اولویت و وضعیت هر پروفایل</p></div><span style={sectionNo}>04</span></div>
          {loading ? <Empty>در حال دریافت اطلاعات…</Empty> : profiles.length === 0 ? <Empty>پروفایلی تعریف نشده است.</Empty> : <div style={stack}>
            {profiles.map((item) => <article key={item.id} style={itemCard}>
              <div style={itemTop}><div><strong>{item.name}</strong><p style={smallMuted}>{item.connection_name} · {providerName(item.provider)}</p></div><span style={pill(item.enabled)}>{item.enabled ? "فعال" : "غیرفعال"}</span></div>
              <div style={modelName} dir="ltr">{item.model_id}</div>
              <div style={statsLine}><span>اولویت {number(item.priority)}</span><span>خروجی {number(item.max_output_tokens)} توکن</span><span>Timeout {number(item.timeout_seconds)}s</span></div>
              <div style={actions}>
                <button style={button} onClick={() => editProfile(item)}>ویرایش</button>
                <button style={button} disabled={busy || !item.enabled} onClick={() => void testModel(item)}>تست مدل</button>
                <button style={button} disabled={busy} onClick={() => void toggleProfile(item)}>{item.enabled ? "غیرفعال‌سازی" : "فعال‌سازی"}</button>
                <button style={dangerButton} disabled={busy} onClick={() => void deleteProfile(item)}>حذف</button>
              </div>
            </article>)}
          </div>}
          {testResult && <pre style={testBox}>{testResult}</pre>}
        </section>
      </div>

      <section style={panel}>
        <div style={sectionHead}><div><h2 style={subheading}>تاریخچه مصرف اخیر</h2><p style={muted}>درخواست‌های ناموفق هم در محدودیت درخواست روزانه شمرده می‌شوند.</p></div><span style={sectionNo}>05</span></div>
        {events.length === 0 ? <Empty>هنوز درخواست ثبت‌شده‌ای وجود ندارد.</Empty> : <div style={eventList}>
          {events.map((item) => <div key={item.id} style={eventRow}>
            <span style={pill(item.status === "success")}>{item.status === "success" ? "موفق" : "ناموفق"}</span>
            <div style={{ minWidth: 0, flex: 1 }}><strong>{providerName(item.provider)} · <bdi dir="ltr">{item.model_id}</bdi></strong><p style={smallMuted}>{date(item.created_at)} · {number(item.input_tokens)} ورودی · {number(item.output_tokens)} خروجی · {number(item.latency_ms)}ms</p>{item.error_message && <p style={errorText}>{item.error_message}</p>}</div>
          </div>)}
        </div>}
      </section>
      <footer style={footer}>فعلاً این سیستم فقط برای وظیفه «تولید پیش‌نویس خبر» استفاده می‌شود. مدیریت مقصدها، Rules و محدودیت نرخ انتشار در مرحله بعد اضافه می‌شوند.</footer>
    </main>
  );
}

function Summary({ title, value, note }: { title: string; value: string; note: string }) {
  return <div style={summaryCard}><span style={smallMuted}>{title}</span><strong style={{ fontSize: 25, fontVariantNumeric: "tabular-nums" }}>{value}</strong><p style={smallMuted}>{note}</p></div>;
}
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label style={field}><span>{label}{hint && <small style={hintStyle}> · {hint}</small>}</span>{children}</label>;
}
function Empty({ children }: { children: ReactNode }) { return <div style={empty}>{children}</div>; }

const shell: CSSProperties = { minHeight: "100vh", background: "#0d0e11", color: "#f1f2f4", padding: "34px 26px 56px", fontFamily: "var(--font-vazirmatn), sans-serif", boxSizing: "border-box" };
const header: CSSProperties = { maxWidth: 1180, margin: "0 auto 24px", display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 18, flexWrap: "wrap" };
const eyebrow: CSSProperties = { margin: "0 0 7px", color: "#8f95a3", font: "600 10px/1.5 ui-monospace,monospace", letterSpacing: 1.4 };
const heading: CSSProperties = { fontSize: 25, lineHeight: 1.4, margin: "0 0 7px", fontWeight: 750 };
const muted: CSSProperties = { color: "#9298a5", fontSize: 12, margin: 0, lineHeight: 1.9 };
const link: CSSProperties = { color: "#d9dce2", textDecoration: "none", border: "1px solid #343741", borderRadius: 7, padding: "8px 12px", fontSize: 12 };
const summaryGrid: CSSProperties = { maxWidth: 1180, margin: "0 auto 16px", display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", gap: 12 };
const summaryCard: CSSProperties = { ...panel, display: "grid", gap: 7 };
const contentGrid: CSSProperties = { maxWidth: 1180, margin: "0 auto 16px", display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,440px),1fr))", gap: 16, alignItems: "start" };
const sectionHead: CSSProperties = { display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", marginBottom: 18 };
const subheading: CSSProperties = { fontSize: 15, margin: "0 0 4px", fontWeight: 700 };
const sectionNo: CSSProperties = { font: "12px ui-monospace,monospace", color: "#767d8b" };
const form: CSSProperties = { display: "grid", gap: 13 };
const field: CSSProperties = { display: "grid", gap: 6, color: "#dfe1e6", fontSize: 12 };
const hintStyle: CSSProperties = { color: "#818795", fontWeight: 400 };
const twoColumns: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 11 };
const checkLabel: CSSProperties = { display: "flex", alignItems: "center", gap: 8, color: "#c3c6ce", fontSize: 12 };
const actions: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 7, marginTop: 8 };
const stack: CSSProperties = { display: "grid", gap: 10 };
const itemCard: CSSProperties = { border: "1px solid #30333d", borderRadius: 8, padding: 13, background: "#14161b" };
const itemTop: CSSProperties = { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 };
const smallMuted: CSSProperties = { color: "#858b99", fontSize: 10, margin: "4px 0 0", lineHeight: 1.8 };
const urlText: CSSProperties = { color: "#8c94a3", fontSize: 10, marginTop: 9, overflowWrap: "anywhere" };
const modelName: CSSProperties = { color: "#e2c47e", fontSize: 12, marginTop: 10, overflowWrap: "anywhere" };
const statsLine: CSSProperties = { display: "flex", flexWrap: "wrap", gap: "4px 14px", color: "#8f95a3", fontSize: 10, marginTop: 9 };
const errorText: CSSProperties = { color: "#e6a19b", fontSize: 11, lineHeight: 1.8, margin: "8px 0 0" };
const footnote: CSSProperties = { color: "#858b99", fontSize: 10, lineHeight: 1.9, margin: 0 };
const dangerButton: CSSProperties = { ...button, background: "transparent", color: "#db8e88", borderColor: "#543331" };
const empty: CSSProperties = { border: "1px dashed #343741", borderRadius: 8, padding: 24, textAlign: "center", color: "#8f95a3", fontSize: 12 };
const pill = (active: boolean): CSSProperties => ({ border: `1px solid ${active ? "#3e5b43" : "#4a3836"}`, borderRadius: 20, padding: "2px 9px", color: active ? "#a5d5a9" : "#d9a09a", fontSize: 10, whiteSpace: "nowrap" });
const testBox: CSSProperties = { whiteSpace: "pre-wrap", border: "1px solid #3d493e", borderRadius: 8, background: "#151d17", color: "#d8e6d9", padding: 13, margin: "14px 0 0", font: "12px/2 var(--font-vazirmatn),sans-serif" };
const eventList: CSSProperties = { display: "grid", gap: 0 };
const eventRow: CSSProperties = { display: "flex", alignItems: "flex-start", gap: 12, padding: "12px 0", borderBottom: "1px solid #2b2e37" };
const footer: CSSProperties = { maxWidth: 1180, margin: "18px auto 0", color: "#747b88", fontSize: 10, lineHeight: 1.9 };
const alertError: CSSProperties = { maxWidth: 1180, margin: "0 auto 12px", padding: "10px 13px", border: "1px solid #5a3835", borderRadius: 8, background: "#241918", color: "#e8aaa4", fontSize: 12 };
const alertOk: CSSProperties = { maxWidth: 1180, margin: "0 auto 12px", padding: "10px 13px", border: "1px solid #38533b", borderRadius: 8, background: "#172119", color: "#aad7ad", fontSize: 12 };
