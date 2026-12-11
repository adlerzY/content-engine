"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Alert, Badge, Card, Empty, Field, Gate, Modal, Shell, Skeleton, Stat, Toast, useConfirm } from "@/components/ui";
import { dateTime, fa } from "@/lib/format";
import { useTelegram } from "@/lib/use-telegram";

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

const providers: { id: Provider; label: string }[] = [
  { id: "gemini", label: "Google Gemini" },
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic Claude" },
  { id: "openai_compatible", label: "OpenAI-Compatible" }
];

function providerName(provider: Provider): string {
  return providers.find((item) => item.id === provider)?.label || provider;
}

export function ModelsClient() {
  const { initData, status: telegramStatus, projectId } = useTelegram();
  const { ask, dialog } = useConfirm();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connections, setConnections] = useState<Connection[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [events, setEvents] = useState<UsageEvent[]>([]);
  const [encryptionReady, setEncryptionReady] = useState(false);
  const [encryptionConfigured, setEncryptionConfigured] = useState(false);

  const [connectionOpen, setConnectionOpen] = useState(false);
  const [connectionId, setConnectionId] = useState("");
  const [connectionName, setConnectionName] = useState("");
  const [provider, setProvider] = useState<Provider>("gemini");
  const [connectionOriginalProvider, setConnectionOriginalProvider] = useState<Provider | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [requestLimit, setRequestLimit] = useState("");
  const [tokenLimit, setTokenLimit] = useState("");
  const [connectionEnabled, setConnectionEnabled] = useState(true);

  const [profileOpen, setProfileOpen] = useState(false);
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
    "x-telegram-init-data": initData,
    "x-project-id": projectId
  }), [initData, projectId]);

  const loadData = useCallback(async (auth: string) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/desk/models", { method: "GET", cache: "no-store", headers: { "x-telegram-init-data": auth, "x-project-id": projectId } });
      const result = await response.json() as { ok?: boolean; error?: string; connections?: Connection[]; profiles?: Profile[]; events?: UsageEvent[]; encryptionReady?: boolean; encryptionStatus?: { configured?: boolean; validLength?: boolean } };
      if (!response.ok || !result.ok) throw new Error(result.error || "دریافت تنظیمات مدل‌ها ناموفق بود.");
      const nextConnections = result.connections || [];
      setConnections(nextConnections);
      setProfiles(result.profiles || []);
      setEvents(result.events || []);
      setEncryptionReady(Boolean(result.encryptionReady));
      setEncryptionConfigured(Boolean(result.encryptionStatus?.configured));
      setProfileConnectionId((current) => nextConnections.some((item) => item.id === current) ? current : nextConnections[0]?.id || "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (initData) void loadData(initData);
  }, [initData, loadData]);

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
    setConnectionOpen(false);
    setConnectionId(""); setConnectionName(""); setProvider("gemini"); setConnectionOriginalProvider(null); setBaseUrl(""); setApiKey("");
    setRequestLimit(""); setTokenLimit(""); setConnectionEnabled(true);
  }

  function openNewConnection() {
    resetConnection();
    setConnectionOpen(true);
  }

  function editConnection(item: Connection) {
    setConnectionId(item.id); setConnectionName(item.name); setProvider(item.provider); setConnectionOriginalProvider(item.provider); setBaseUrl(item.base_url || ""); setApiKey("");
    setRequestLimit(item.daily_request_limit == null ? "" : String(item.daily_request_limit));
    setTokenLimit(item.daily_token_limit == null ? "" : String(item.daily_token_limit)); setConnectionEnabled(item.enabled);
    setConnectionOpen(true);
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
    const confirmed = await ask({
      title: `اتصال «${item.name}» حذف شود؟`,
      description: "تمام پروفایل‌های وابسته به این اتصال هم حذف می‌شوند. این کار قابل بازگشت نیست.",
      confirmLabel: "حذف اتصال",
      danger: true
    });
    if (!confirmed) return;
    const result = await send("delete_connection", { connectionId: item.id });
    if (!result) return;
    setNotice("اتصال حذف شد.");
    if (connectionId === item.id) resetConnection();
    await loadData(initData);
  }

  function resetProfile() {
    setProfileOpen(false);
    setProfileId(""); setProfileName(""); setModelId(""); setTemperature("0.2"); setMaxOutputTokens("700");
    setTimeoutSeconds("7"); setPriority("100"); setProfileEnabled(true);
  }

  function openNewProfile() {
    resetProfile();
    setTestResult("");
    setProfileOpen(true);
  }

  function editProfile(item: Profile) {
    setProfileId(item.id); setProfileName(item.name); setProfileConnectionId(item.connection_id); setModelId(item.model_id);
    setTemperature(String(item.temperature)); setMaxOutputTokens(String(item.max_output_tokens)); setTimeoutSeconds(String(item.timeout_seconds));
    setPriority(String(item.priority)); setProfileEnabled(item.enabled); setTestResult("");
    setProfileOpen(true);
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
    const confirmed = await ask({
      title: `پروفایل «${item.name}» حذف شود؟`,
      confirmLabel: "حذف پروفایل",
      danger: true
    });
    if (!confirmed) return;
    const result = await send("delete_profile", { profileId: item.id });
    if (!result) return;
    if (profileId === item.id) resetProfile();
    setNotice("پروفایل حذف شد.");
    await loadData(initData);
  }

  const activeProfiles = profiles.filter((item) => item.enabled);
  const requestsToday = connections.reduce((sum, item) => sum + Number(item.requests_today || 0), 0);

  if (telegramStatus === "outside") return <Gate />;

  return (
    <Shell title="مدل‌های AI" busy={loading || busy}>
      <div className="ce-page">
        <div className="ce-page-head">
          <div>
            <h1>اتصالات و پروفایل‌های AI</h1>
            <p>مدیریت API Key، انتخاب مدل، اولویت اجرا و سقف مصرف روزانه</p>
          </div>
        </div>

        {!loading && !encryptionReady && <Alert>{encryptionConfigured ? "APP_ENCRYPTION_KEY در محیط فعلی کمتر از ۳۲ کاراکتر است." : "APP_ENCRYPTION_KEY در محیط اجرای فعلی پیدا نشد."} کلید قبلی را در Vercel → Settings → Environment Variables برای محیط Production (و در صورت نیاز Preview) بررسی کن و پس از ذخیره، Redeploy انجام بده. کلید را تغییر نده؛ کلیدهای قبلی با همان مقدار رمزگشایی می‌شوند.</Alert>}

        <div className="ce-stats">
          <Stat label="اتصالات" value={fa(connections.length)} note="کلیدها رمزنگاری‌شده نگهداری می‌شوند." />
          <Stat label="پروفایل‌های فعال" value={fa(activeProfiles.length)} note="فعال در تولید پیش‌نویس خبر" />
          <Stat label="درخواست‌های امروز" value={fa(requestsToday)} note="درخواست‌های ناموفق هم شمرده می‌شوند." />
        </div>

        <Card
          title="اتصالات"
          description={`${fa(connections.length)} اتصال تعریف شده`}
          flush
          actions={
            <button type="button" className="ce-btn ce-btn-primary ce-btn-sm" onClick={openNewConnection}>
              <Icon name="plus" size={13} />
              افزودن اتصال
            </button>
          }
        >
          {loading ? (
            <Skeleton rows={2} />
          ) : connections.length === 0 ? (
            <Empty title="هنوز اتصالی ثبت نشده است" icon="key">برای شروع، یک API Key از ارائه‌دهندهٔ دلخواه اضافه کن.</Empty>
          ) : (
            <div className="ce-items">
              {connections.map((item) => (
                <article key={item.id} className="ce-item">
                  <div className="ce-ident">
                    <i className="ce-dot" data-tone={item.enabled ? "ok" : "neutral"} />
                    <div>
                      <strong>{item.name}</strong>
                      <span className="ce-sub">{providerName(item.provider)} · <bdi dir="ltr">{item.key_hint}</bdi></span>
                      {item.base_url && <span className="ce-sub ce-mono" dir="ltr">{item.base_url}</span>}
                    </div>
                  </div>
                  <div style={{ display: "grid", gap: 6 }}>
                    <div className="ce-actions">
                      <Badge tone={!item.enabled ? "neutral" : item.last_status === "auth_error" ? "err" : "ok"} dot>
                        {item.enabled ? item.last_status === "success" ? "سالم" : "فعال" : "غیرفعال"}
                      </Badge>
                    </div>
                    <div className="ce-meta">
                      <span>{fa(item.profile_count)} پروفایل</span>
                      <span>{fa(item.requests_today)} درخواست امروز</span>
                      <span>{fa(Number(item.input_tokens_today) + Number(item.output_tokens_today))} توکن</span>
                    </div>
                    {item.last_error && <p className="ce-note-err">{item.last_error}</p>}
                    {item.exhausted_until && <p className="ce-sub">محدودیت موقت تا {dateTime(item.exhausted_until)}</p>}
                  </div>
                  <div className="ce-actions">
                    <button type="button" className="ce-btn ce-btn-sm" onClick={() => editConnection(item)}>
                      <Icon name="edit" size={13} />
                      تنظیمات
                    </button>
                    <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void deleteConnection(item)}>
                      <Icon name="trash" size={13} />
                      حذف
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </Card>

        <Card
          title="پروفایل‌های مدل"
          description="اولویت و وضعیت هر پروفایل؛ عدد اولویت کمتر یعنی اجرای زودتر."
          flush
          actions={
            <button type="button" className="ce-btn ce-btn-primary ce-btn-sm" onClick={openNewProfile} disabled={connections.length === 0}>
              <Icon name="plus" size={13} />
              پروفایل جدید
            </button>
          }
        >
          {loading ? (
            <Skeleton rows={2} />
          ) : profiles.length === 0 ? (
            <Empty title="پروفایلی تعریف نشده است" icon="cpu">پس از ساخت یک اتصال، مدل و تنظیمات اجرا را اینجا تعریف کن.</Empty>
          ) : (
            <div className="ce-items">
              {profiles.map((item) => (
                <article key={item.id} className="ce-item">
                  <div className="ce-ident">
                    <i className="ce-dot" data-tone={item.enabled ? "ok" : "neutral"} />
                    <div>
                      <strong>{item.name}</strong>
                      <span className="ce-sub">{item.connection_name} · {providerName(item.provider)}</span>
                    </div>
                  </div>
                  <div style={{ display: "grid", gap: 6 }}>
                    <span className="ce-mono" style={{ color: "#e2c47e", fontSize: 12.5 }}>{item.model_id}</span>
                    <div className="ce-meta">
                      <span>اولویت {fa(item.priority)}</span>
                      <span>خروجی {fa(item.max_output_tokens)} توکن</span>
                      <span>Timeout {fa(item.timeout_seconds)}s</span>
                    </div>
                  </div>
                  <div className="ce-actions">
                    <button type="button" className="ce-btn ce-btn-sm" onClick={() => editProfile(item)}>
                      <Icon name="edit" size={13} />
                      ویرایش
                    </button>
                    <button type="button" className="ce-btn ce-btn-sm" disabled={busy || !item.enabled} onClick={() => void testModel(item)}>
                      <Icon name="spark" size={13} />
                      تست مدل
                    </button>
                    <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void toggleProfile(item)}>
                      {item.enabled ? "غیرفعال‌سازی" : "فعال‌سازی"}
                    </button>
                    <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void deleteProfile(item)}>
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {testResult && (
            <div style={{ padding: "0 20px 20px" }}>
              <pre className="ce-code">{testResult}</pre>
            </div>
          )}
        </Card>

        <Card title="تاریخچه مصرف اخیر" description="درخواست‌های ناموفق هم در محدودیت درخواست روزانه شمرده می‌شوند." flush>
          {events.length === 0 ? (
            <Empty title="هنوز درخواست ثبت‌شده‌ای وجود ندارد" icon="cpu" />
          ) : (
            events.map((item) => (
              <div key={item.id} className="ce-event">
                <Badge tone={item.status === "success" ? "ok" : "err"} dot>{item.status === "success" ? "موفق" : "ناموفق"}</Badge>
                <div>
                  <strong>{providerName(item.provider)} · <bdi dir="ltr">{item.model_id}</bdi></strong>
                  <p className="ce-sub">{dateTime(item.created_at)} · {fa(item.input_tokens)} ورودی · {fa(item.output_tokens)} خروجی · {fa(item.latency_ms)}ms</p>
                  {item.error_message && <p className="ce-note-err">{item.error_message}</p>}
                </div>
              </div>
            ))
          )}
        </Card>

        <p className="ce-help">فعلاً این سیستم فقط برای وظیفه «تولید پیش‌نویس خبر» استفاده می‌شود. تست مدل یک درخواست واقعی است و از سهمیه مصرف می‌کند.</p>
      </div>

      <Modal
        open={connectionOpen}
        onClose={resetConnection}
        onSubmit={saveConnection}
        title={connectionId ? "ویرایش اتصال" : "افزودن اتصال"}
        description="کلید API فقط یک‌بار ارسال و در دیتابیس رمزنگاری می‌شود."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={resetConnection}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy || !encryptionReady}>
              {busy && <span className="ce-spin" />}
              {connectionId ? "ذخیره اتصال" : "ثبت اتصال"}
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="نام اتصال">
            <input className="ce-input" value={connectionName} onChange={(event) => setConnectionName(event.target.value)} required maxLength={100} placeholder="مثلاً Gemini Main" />
          </Field>
          <Field label="ارائه‌دهنده">
            <select className="ce-select" value={provider} onChange={(event) => setProvider(event.target.value as Provider)}>
              {providers.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </Field>
          {provider === "openai_compatible" && (
            <Field label="Base URL (HTTPS)" hint="مثال: https://api.example.com/v1">
              <input className="ce-input" dir="ltr" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} required placeholder="https://..." />
            </Field>
          )}
          <Field label={connectionId ? (provider !== connectionOriginalProvider ? "API Key جدید (به‌دلیل تغییر ارائه‌دهنده الزامی)" : "API Key جدید (خالی = بدون تغییر)") : "API Key"}>
            <input
              className="ce-input"
              dir="ltr"
              autoComplete="new-password"
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              required={!connectionId || provider !== connectionOriginalProvider}
              placeholder={connectionId && provider === connectionOriginalProvider ? "برای حفظ کلید فعلی خالی بگذار" : "API key"}
            />
          </Field>
          <div className="ce-grid-2">
            <Field label="سقف درخواست روزانه" hint="خالی = بدون محدودیت">
              <input className="ce-input" type="number" min="1" max="1000000" value={requestLimit} onChange={(event) => setRequestLimit(event.target.value)} placeholder="نامحدود" />
            </Field>
            <Field label="سقف توکن روزانه" hint="خالی = بدون محدودیت">
              <input className="ce-input" type="number" min="1" max="1000000000" value={tokenLimit} onChange={(event) => setTokenLimit(event.target.value)} placeholder="نامحدود" />
            </Field>
          </div>
          <label className="ce-check">
            <input type="checkbox" checked={connectionEnabled} onChange={(event) => setConnectionEnabled(event.target.checked)} />
            اتصال فعال باشد
          </label>
        </div>
      </Modal>

      <Modal
        open={profileOpen}
        onClose={resetProfile}
        onSubmit={saveProfile}
        title={profileId ? "ویرایش پروفایل" : "پروفایل جدید"}
        description="پروفایل، مدل و تنظیمات اجرای یک وظیفه مشخص را نگه می‌دارد."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={resetProfile}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy || connections.length === 0}>
              {busy && <span className="ce-spin" />}
              {profileId ? "ذخیره پروفایل" : "ثبت پروفایل"}
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="نام پروفایل">
            <input className="ce-input" value={profileName} onChange={(event) => setProfileName(event.target.value)} required maxLength={100} placeholder="مثلاً Fast News Draft" />
          </Field>
          <Field label="اتصال">
            <select className="ce-select" value={profileConnectionId} onChange={(event) => setProfileConnectionId(event.target.value)} required>
              {connections.length === 0 && <option value="">ابتدا یک اتصال بساز</option>}
              {connections.map((item) => <option key={item.id} value={item.id}>{item.name} · {providerName(item.provider)}</option>)}
            </select>
          </Field>
          <Field label="Model ID">
            <input className="ce-input" dir="ltr" value={modelId} onChange={(event) => setModelId(event.target.value)} required maxLength={160} placeholder="gemini-3.1-flash-lite" />
          </Field>
          <div className="ce-grid-2">
            <Field label="Temperature">
              <input className="ce-input" type="number" min="0" max="2" step="0.05" value={temperature} onChange={(event) => setTemperature(event.target.value)} required />
            </Field>
            <Field label="حداکثر خروجی" hint="توکن">
              <input className="ce-input" type="number" min="128" max="8000" value={maxOutputTokens} onChange={(event) => setMaxOutputTokens(event.target.value)} required />
            </Field>
            <Field label="Timeout" hint="ثانیه">
              <input className="ce-input" type="number" min="5" max="7" value={timeoutSeconds} onChange={(event) => setTimeoutSeconds(event.target.value)} required />
            </Field>
            <Field label="اولویت اجرا">
              <input className="ce-input" type="number" min="1" max="1000" value={priority} onChange={(event) => setPriority(event.target.value)} required />
            </Field>
          </div>
          <label className="ce-check">
            <input type="checkbox" checked={profileEnabled} onChange={(event) => setProfileEnabled(event.target.checked)} />
            پروفایل فعال باشد
          </label>
          <p className="ce-help">عدد اولویت کمتر یعنی اولویت بالاتر. زمان درخواست واقعی در سمت سرور حداکثر ۷ ثانیه و بودجه کل AI محدود شده است.</p>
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