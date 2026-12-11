"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties, FormEvent, ReactNode } from "react";

type Role = "owner" | "administrator" | "editor" | "approver" | "operator" | "viewer";
type AdminRow = { telegram_user_id: string; display_name: string; role: Role; enabled: boolean };
type Dest = {
  id: string; name: string; chat_id: string; enabled: boolean; is_default: boolean;
  hourly_limit: number | null; daily_limit: number | null; min_gap_minutes: number;
  window_start_hour: number; window_end_hour: number; timezone: string; allowed_days: number[];
  last_status: string; last_error: string | null; last_checked_at: string | null;
  last_published_at: string | null; queued_count: number; sent_24h: number;
};
type RuleRow = { id: string; name: string; mode: "review" | "auto" | "paused"; enabled: boolean; all_sources: boolean; source_ids: string[]; destination_ids: string[] };
type SourceRow = { id: string; name: string };
type Delivery = { article_id: string; status: string; origin: string; attempts: number; error_message: string | null; destination_name: string; title: string; sent_at: string | null; queued_at: string };
type Activity = { id: number; actor_id: string | null; action: string; target: string; detail: string; created_at: string };
type Snapshot = {
  ok?: boolean; error?: string;
  me: { id: number; role: Role; permissions: string[] };
  ownerId: number;
  admins: AdminRow[]; destinations: Dest[]; rules: RuleRow[]; sources: SourceRow[];
  deliveries: Delivery[]; activity: Activity[];
  settings: { autoPublishEnabled: boolean; killSwitch: boolean };
};
type Tab = "destinations" | "rules" | "admins" | "system";
type DestForm = { id: string; name: string; chatId: string; enabled: boolean; isDefault: boolean; hourly: string; daily: string; gap: string; start: string; end: string; tz: string; days: number[] };
type RuleForm = { id: string; name: string; mode: "review" | "auto" | "paused"; enabled: boolean; allSources: boolean; sourceIds: string[]; destinationIds: string[] };
type AdminForm = { userId: string; name: string; role: Role; enabled: boolean };

const ROLE_LABELS: Record<Role, string> = {
  owner: "مالک", administrator: "مدیر ارشد", editor: "ویراستار", approver: "تأییدکننده", operator: "اپراتور", viewer: "بیننده"
};
const MODE_LABELS = { review: "بازبینی دستی", auto: "انتشار خودکار", paused: "متوقف" };
const DAYS = [{ v: 6, l: "شنبه" }, { v: 0, l: "یکشنبه" }, { v: 1, l: "دوشنبه" }, { v: 2, l: "سه‌شنبه" }, { v: 3, l: "چهارشنبه" }, { v: 4, l: "پنجشنبه" }, { v: 5, l: "جمعه" }];
const emptyDest: DestForm = { id: "", name: "", chatId: "", enabled: true, isDefault: false, hourly: "", daily: "", gap: "0", start: "0", end: "24", tz: "Asia/Tehran", days: [0, 1, 2, 3, 4, 5, 6] };
const emptyRule: RuleForm = { id: "", name: "", mode: "review", enabled: true, allSources: false, sourceIds: [], destinationIds: [] };
const emptyAdmin: AdminForm = { userId: "", name: "", role: "approver", enabled: true };

const fmt = new Intl.NumberFormat("fa-IR");
const dateFmt = new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short" });
const n = (value: number | null | undefined) => fmt.format(Number(value || 0));
const when = (value: string | null) => {
  if (!value) return "ثبت نشده";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "نامشخص" : dateFmt.format(parsed);
};

const shell: CSSProperties = { minHeight: "100vh", background: "#0d0e11", color: "#f1f2f4", padding: "34px 26px 56px", fontFamily: "var(--font-vazirmatn), sans-serif", boxSizing: "border-box" };
const wrap: CSSProperties = { maxWidth: 1180, margin: "0 auto" };
const panel: CSSProperties = { background: "#17191f", border: "1px solid #2b2e37", borderRadius: 10, padding: 20, minWidth: 0 };
const input: CSSProperties = { width: "100%", minWidth: 0, border: "1px solid #343741", borderRadius: 7, background: "#15171d", color: "#f3f4f6", padding: "10px 11px", outline: "none", font: "inherit", boxSizing: "border-box" };
const button: CSSProperties = { border: "1px solid #3a3d47", borderRadius: 7, background: "#232630", color: "#f4f4f5", padding: "8px 12px", cursor: "pointer", font: "inherit", fontSize: 12 };
const primary: CSSProperties = { ...button, background: "#f0b323", color: "#181818", borderColor: "#f0b323", fontWeight: 700 };
const danger: CSSProperties = { ...button, background: "transparent", color: "#db8e88", borderColor: "#543331" };
const muted: CSSProperties = { color: "#9298a5", fontSize: 12, margin: 0, lineHeight: 1.9 };
const small: CSSProperties = { color: "#858b99", fontSize: 10, margin: "4px 0 0", lineHeight: 1.8 };
const grid: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,430px),1fr))", gap: 16, alignItems: "start" };
const card: CSSProperties = { border: "1px solid #30333d", borderRadius: 8, padding: 13, background: "#14161b" };
const row: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 7, marginTop: 10 };
const two: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 11 };
const pill = (ok: boolean): CSSProperties => ({ border: `1px solid ${ok ? "#3e5b43" : "#4a3836"}`, borderRadius: 20, padding: "2px 9px", color: ok ? "#a5d5a9" : "#d9a09a", fontSize: 10, whiteSpace: "nowrap" });
const alertBox = (ok: boolean): CSSProperties => ({ margin: "0 0 12px", padding: "10px 13px", border: `1px solid ${ok ? "#38533b" : "#5a3835"}`, borderRadius: 8, background: ok ? "#172119" : "#241918", color: ok ? "#aad7ad" : "#e8aaa4", fontSize: 12 });

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label style={{ display: "grid", gap: 6, color: "#dfe1e6", fontSize: 12 }}><span>{label}{hint && <small style={{ color: "#818795", fontWeight: 400 }}> · {hint}</small>}</span>{children}</label>;
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <section style={panel}><div style={{ marginBottom: 16 }}><h2 style={{ fontSize: 15, margin: "0 0 4px", fontWeight: 700 }}>{title}</h2>{note && <p style={muted}>{note}</p>}</div>{children}</section>;
}

export function ControlClient() {
  const [initData, setInitData] = useState("");
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [data, setData] = useState<Snapshot | null>(null);
  const [tab, setTab] = useState<Tab>("destinations");
  const [dest, setDest] = useState<DestForm>(emptyDest);
  const [rule, setRule] = useState<RuleForm>(emptyRule);
  const [adminForm, setAdminForm] = useState<AdminForm>(emptyAdmin);

  const headers = useMemo(() => ({ "content-type": "application/json", "x-telegram-init-data": initData }), [initData]);

  const load = useCallback(async (auth: string) => {
    setLoading(true);
    try {
      const response = await fetch("/api/desk/control", { cache: "no-store", headers: { "x-telegram-init-data": auth } });
      const result = await response.json() as Snapshot;
      if (!response.ok || !result.ok) throw new Error(result.error || "دریافت اطلاعات ناموفق بود.");
      setData(result);
      setError("");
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
      webApp.ready();
      webApp.expand();
      setInitData(webApp.initData);
      setReady(true);
      void load(webApp.initData);
      return true;
    };
    if (!connect()) timer = setTimeout(() => setLoading(false), 2500);
    const onReady = () => { connect(); };
    window.addEventListener("telegram-webapp-ready", onReady);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("telegram-webapp-ready", onReady);
    };
  }, [load]);

  async function call(action: string, values: Record<string, unknown> = {}) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/desk/control", { method: "POST", headers, body: JSON.stringify({ action, ...values }) });
      const result = await response.json() as { ok?: boolean; error?: string; result?: { ok: boolean; reason: string; title: string; type: string; botStatus: string } };
      if (!response.ok || !result.ok) throw new Error(result.error || "عملیات انجام نشد.");
      return result;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطای نامشخص.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  const can = (permission: string) => Boolean(data?.me.permissions.includes(permission));

  async function saveDest(event: FormEvent) {
    event.preventDefault();
    const result = await call("save_destination", {
      destinationId: dest.id || undefined, name: dest.name, chatId: dest.chatId, enabled: dest.enabled, isDefault: dest.isDefault,
      hourlyLimit: dest.hourly ? Number(dest.hourly) : null, dailyLimit: dest.daily ? Number(dest.daily) : null,
      minGapMinutes: Number(dest.gap), windowStartHour: Number(dest.start), windowEndHour: Number(dest.end),
      timezone: dest.tz, allowedDays: dest.days
    });
    if (!result) return;
    setDest(emptyDest);
    setNotice("مقصد ذخیره شد. برای اطمینان، «بررسی اتصال» را بزن.");
    await load(initData);
  }

  async function checkDest(item: Dest, test: boolean) {
    const result = await call(test ? "test_destination" : "check_destination", { destinationId: item.id });
    if (!result?.result) return;
    const info = result.result;
    if (info.ok) setNotice(`${info.title} · ${info.type} · وضعیت ربات: ${info.botStatus}${test ? " · پیام آزمایشی ارسال شد." : ""}`);
    else setError(info.reason || "اتصال معتبر نیست.");
    await load(initData);
  }

  async function removeDest(item: Dest) {
    if (!window.confirm(`مقصد «${item.name}» حذف شود؟`)) return;
    if (!(await call("delete_destination", { destinationId: item.id }))) return;
    setNotice("مقصد حذف شد.");
    await load(initData);
  }

  async function saveRule(event: FormEvent) {
    event.preventDefault();
    const result = await call("save_rule", {
      ruleId: rule.id || undefined, name: rule.name, mode: rule.mode, enabled: rule.enabled,
      allSources: rule.allSources, sourceIds: rule.sourceIds, destinationIds: rule.destinationIds
    });
    if (!result) return;
    setRule(emptyRule);
    setNotice("Rule ذخیره شد.");
    await load(initData);
  }

  async function removeRule(item: RuleRow) {
    if (!window.confirm(`Rule «${item.name}» حذف شود؟`)) return;
    if (!(await call("delete_rule", { ruleId: item.id }))) return;
    setNotice("Rule حذف شد.");
    await load(initData);
  }

  async function saveAdmin(event: FormEvent) {
    event.preventDefault();
    const result = await call("save_admin", { userId: Number(adminForm.userId), displayName: adminForm.name, role: adminForm.role, enabled: adminForm.enabled });
    if (!result) return;
    setAdminForm(emptyAdmin);
    setNotice("مدیر ذخیره شد. او باید یک‌بار /start را برای ربات بفرستد.");
    await load(initData);
  }

  async function removeAdmin(item: AdminRow) {
    if (!window.confirm(`دسترسی «${item.display_name || item.telegram_user_id}» حذف شود؟`)) return;
    if (!(await call("remove_admin", { userId: Number(item.telegram_user_id) }))) return;
    setNotice("مدیر حذف شد.");
    await load(initData);
  }

  async function setSwitch(key: string, value: boolean) {
    if (!(await call("set_switch", { key, value }))) return;
    setNotice("تنظیمات ذخیره شد.");
    await load(initData);
  }

  function toggle(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  }

  if (!ready && !loading) {
    return <main dir="rtl" style={shell}><section style={{ ...panel, maxWidth: 560, margin: "15vh auto" }}><h1>مقصدها و دسترسی‌ها</h1><p style={muted}>این بخش فقط از داخل Telegram Mini App قابل استفاده است.</p><a href="/desk" style={{ color: "#d9dce2" }}>بازگشت به میز خبر</a></section></main>;
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: "destinations", label: "مقصدها" },
    { key: "rules", label: "قوانین مسیر" },
    { key: "admins", label: "مدیران" },
    { key: "system", label: "سیستم و گزارش" }
  ];

  return (
    <main dir="rtl" style={shell}>
      <div style={wrap}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap", marginBottom: 20 }}>
          <div>
            <p style={{ margin: "0 0 7px", color: "#8f95a3", font: "600 10px/1.5 ui-monospace,monospace", letterSpacing: 1.4 }}>CONTENT ENGINE / CONTROL</p>
            <h1 style={{ fontSize: 25, margin: "0 0 6px", fontWeight: 750 }}>مقصدها، قوانین و دسترسی‌ها</h1>
            <p style={muted}>{data ? `نقش شما: ${ROLE_LABELS[data.me.role]}` : "در حال بارگذاری…"}</p>
          </div>
          <a href="/desk" style={{ ...button, textDecoration: "none" }}>بازگشت به میز خبر ↗</a>
        </header>

        {error && <div style={alertBox(false)}>{error}</div>}
        {notice && <div style={alertBox(true)}>{notice}</div>}

        <nav style={{ display: "flex", gap: 18, borderBottom: "1px solid #2b2e37", marginBottom: 18, overflowX: "auto" }}>
          {tabs.map((item) => (
            <button key={item.key} onClick={() => setTab(item.key)} style={{ background: "none", border: 0, borderBottom: tab === item.key ? "2px solid #f0b323" : "2px solid transparent", color: tab === item.key ? "#f1f2f4" : "#8f95a3", padding: "10px 2px", cursor: "pointer", font: "inherit", fontSize: 13, whiteSpace: "nowrap" }}>{item.label}</button>
          ))}
        </nav>

        {loading && !data && <p style={muted}>در حال دریافت اطلاعات…</p>}

        {data && tab === "destinations" && (
          <div style={grid}>
            <Section title={dest.id ? "ویرایش مقصد" : "افزودن مقصد"} note="هر مقصد سقف و ساعت انتشار مستقل دارد.">
              {can("destinations.manage") ? (
                <form onSubmit={saveDest} style={{ display: "grid", gap: 13 }}>
                  <Field label="نام مقصد"><input style={input} value={dest.name} onChange={(e) => setDest({ ...dest, name: e.target.value })} required maxLength={100} /></Field>
                  <Field label="شناسه چت" hint="@channel یا شناسه عددی"><input style={input} dir="ltr" value={dest.chatId} onChange={(e) => setDest({ ...dest, chatId: e.target.value })} required /></Field>
                  <div style={two}>
                    <Field label="سقف ساعتی" hint="خالی = نامحدود"><input style={input} type="number" min="1" max="1000" value={dest.hourly} onChange={(e) => setDest({ ...dest, hourly: e.target.value })} /></Field>
                    <Field label="سقف روزانه" hint="خالی = نامحدود"><input style={input} type="number" min="1" max="10000" value={dest.daily} onChange={(e) => setDest({ ...dest, daily: e.target.value })} /></Field>
                    <Field label="حداقل فاصله (دقیقه)"><input style={input} type="number" min="0" max="1440" value={dest.gap} onChange={(e) => setDest({ ...dest, gap: e.target.value })} /></Field>
                    <Field label="منطقه زمانی"><input style={input} dir="ltr" value={dest.tz} onChange={(e) => setDest({ ...dest, tz: e.target.value })} /></Field>
                    <Field label="شروع ساعت مجاز"><input style={input} type="number" min="0" max="23" value={dest.start} onChange={(e) => setDest({ ...dest, start: e.target.value })} /></Field>
                    <Field label="پایان ساعت مجاز"><input style={input} type="number" min="1" max="24" value={dest.end} onChange={(e) => setDest({ ...dest, end: e.target.value })} /></Field>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10, fontSize: 12 }}>
                    {DAYS.map((day) => (
                      <label key={day.v} style={{ display: "flex", gap: 5, alignItems: "center" }}>
                        <input type="checkbox" checked={dest.days.includes(day.v)} onChange={() => setDest({ ...dest, days: dest.days.includes(day.v) ? dest.days.filter((x) => x !== day.v) : [...dest.days, day.v] })} />{day.l}
                      </label>
                    ))}
                  </div>
                  <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}><input type="checkbox" checked={dest.enabled} onChange={(e) => setDest({ ...dest, enabled: e.target.checked })} /> مقصد فعال باشد</label>
                  <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}><input type="checkbox" checked={dest.isDefault} onChange={(e) => setDest({ ...dest, isDefault: e.target.checked })} /> مقصد پیش‌فرض (وقتی هیچ Rule فعالی نباشد)</label>
                  <div style={row}>
                    <button style={primary} disabled={busy}>{dest.id ? "ذخیره تغییرات" : "ثبت مقصد"}</button>
                    {dest.id && <button type="button" style={button} onClick={() => setDest(emptyDest)}>انصراف</button>}
                  </div>
                </form>
              ) : <p style={muted}>دسترسی مدیریت مقصدها را نداری.</p>}
            </Section>

            <Section title="مقصدهای ثبت‌شده" note={`${n(data.destinations.length)} مقصد`}>
              <div style={{ display: "grid", gap: 10 }}>
                {data.destinations.map((item) => (
                  <article key={item.id} style={card}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                      <div><strong>{item.name}</strong>{item.is_default && <span style={{ ...pill(true), marginInlineStart: 8 }}>پیش‌فرض</span>}<p style={small} dir="ltr">{item.chat_id}</p></div>
                      <span style={pill(item.enabled && item.last_status !== "error")}>{!item.enabled ? "غیرفعال" : item.last_status === "ok" ? "سالم" : item.last_status === "error" ? "خطا" : "بررسی‌نشده"}</span>
                    </div>
                    <p style={small}>{n(item.queued_count)} در صف · {n(item.sent_24h)} ارسال در ۲۴ ساعت · آخرین انتشار: {when(item.last_published_at)}</p>
                    <p style={small}>سقف: {item.hourly_limit ? `${n(item.hourly_limit)}/ساعت` : "—"} · {item.daily_limit ? `${n(item.daily_limit)}/روز` : "—"} · فاصله {n(item.min_gap_minutes)} دقیقه · ساعت {n(item.window_start_hour)} تا {n(item.window_end_hour)} ({item.timezone})</p>
                    {item.last_error && <p style={{ ...small, color: "#e6a19b" }}>{item.last_error}</p>}
                    {can("destinations.manage") && (
                      <div style={row}>
                        <button style={button} disabled={busy} onClick={() => void checkDest(item, false)}>بررسی اتصال</button>
                        <button style={button} disabled={busy} onClick={() => void checkDest(item, true)}>پیام آزمایشی</button>
                        <button style={button} onClick={() => { setDest({ id: item.id, name: item.name, chatId: item.chat_id, enabled: item.enabled, isDefault: item.is_default, hourly: item.hourly_limit ? String(item.hourly_limit) : "", daily: item.daily_limit ? String(item.daily_limit) : "", gap: String(item.min_gap_minutes), start: String(item.window_start_hour), end: String(item.window_end_hour), tz: item.timezone, days: Array.isArray(item.allowed_days) ? item.allowed_days.map(Number) : [0, 1, 2, 3, 4, 5, 6] }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>ویرایش</button>
                        <button style={danger} disabled={busy} onClick={() => void removeDest(item)}>حذف</button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </Section>
          </div>
        )}

        {data && tab === "rules" && (
          <div style={grid}>
            <Section title={rule.id ? "ویرایش Rule" : "افزودن Rule"} note="منبع‌ها به مقصدها وصل می‌شوند. Auto فقط وقتی کار می‌کند که همهٔ Ruleهای منبع Auto باشند و Kill Switch خاموش باشد.">
              {can("rules.manage") ? (
                <form onSubmit={saveRule} style={{ display: "grid", gap: 13 }}>
                  <Field label="نام Rule"><input style={input} value={rule.name} onChange={(e) => setRule({ ...rule, name: e.target.value })} required maxLength={100} /></Field>
                  <Field label="حالت انتشار">
                    <select style={input} value={rule.mode} onChange={(e) => setRule({ ...rule, mode: e.target.value as RuleForm["mode"] })}>
                      {(Object.keys(MODE_LABELS) as Array<keyof typeof MODE_LABELS>).map((key) => <option key={key} value={key}>{MODE_LABELS[key]}</option>)}
                    </select>
                  </Field>
                  <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}><input type="checkbox" checked={rule.allSources} onChange={(e) => setRule({ ...rule, allSources: e.target.checked })} /> همهٔ منابع</label>
                  {!rule.allSources && (
                    <Field label="منابع">
                      <div style={{ display: "grid", gap: 6 }}>
                        {data.sources.map((source) => <label key={source.id} style={{ display: "flex", gap: 7, alignItems: "center", fontSize: 12 }}><input type="checkbox" checked={rule.sourceIds.includes(source.id)} onChange={() => setRule({ ...rule, sourceIds: toggle(rule.sourceIds, source.id) })} />{source.name}</label>)}
                      </div>
                    </Field>
                  )}
                  <Field label="مقصدها">
                    <div style={{ display: "grid", gap: 6 }}>
                      {data.destinations.map((item) => <label key={item.id} style={{ display: "flex", gap: 7, alignItems: "center", fontSize: 12 }}><input type="checkbox" checked={rule.destinationIds.includes(item.id)} onChange={() => setRule({ ...rule, destinationIds: toggle(rule.destinationIds, item.id) })} />{item.name}</label>)}
                    </div>
                  </Field>
                  <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}><input type="checkbox" checked={rule.enabled} onChange={(e) => setRule({ ...rule, enabled: e.target.checked })} /> Rule فعال باشد</label>
                  <div style={row}>
                    <button style={primary} disabled={busy}>{rule.id ? "ذخیره Rule" : "ثبت Rule"}</button>
                    {rule.id && <button type="button" style={button} onClick={() => setRule(emptyRule)}>انصراف</button>}
                  </div>
                </form>
              ) : <p style={muted}>دسترسی مدیریت Ruleها را نداری.</p>}
            </Section>

            <Section title="Ruleهای ثبت‌شده" note="بدون Rule فعال، خبرها با بازبینی دستی به مقصد پیش‌فرض می‌روند.">
              {data.rules.length === 0 ? <p style={muted}>هنوز Ruleای ثبت نشده است.</p> : (
                <div style={{ display: "grid", gap: 10 }}>
                  {data.rules.map((item) => (
                    <article key={item.id} style={card}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                        <strong>{item.name}</strong>
                        <span style={pill(item.enabled && item.mode !== "paused")}>{item.enabled ? MODE_LABELS[item.mode] : "غیرفعال"}</span>
                      </div>
                      <p style={small}>منابع: {item.all_sources ? "همه" : item.source_ids.map((id) => data.sources.find((s) => s.id === id)?.name || id).join("، ") || "—"}</p>
                      <p style={small}>مقصدها: {item.destination_ids.map((id) => data.destinations.find((d) => d.id === id)?.name || id).join("، ") || "—"}</p>
                      {can("rules.manage") && (
                        <div style={row}>
                          <button style={button} onClick={() => { setRule({ id: item.id, name: item.name, mode: item.mode, enabled: item.enabled, allSources: item.all_sources, sourceIds: item.source_ids, destinationIds: item.destination_ids }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>ویرایش</button>
                          <button style={danger} disabled={busy} onClick={() => void removeRule(item)}>حذف</button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </Section>
          </div>
        )}

        {data && tab === "admins" && (
          <div style={grid}>
            <Section title="افزودن یا ویرایش مدیر" note="شناسه عددی را از دستور /myid در چت خصوصی ربات بگیر. مدیر باید یک‌بار /start بزند.">
              {can("admins.manage") ? (
                <form onSubmit={saveAdmin} style={{ display: "grid", gap: 13 }}>
                  <Field label="شناسه عددی تلگرام"><input style={input} dir="ltr" inputMode="numeric" value={adminForm.userId} onChange={(e) => setAdminForm({ ...adminForm, userId: e.target.value })} required /></Field>
                  <Field label="نام نمایشی"><input style={input} value={adminForm.name} onChange={(e) => setAdminForm({ ...adminForm, name: e.target.value })} maxLength={80} /></Field>
                  <Field label="نقش">
                    <select style={input} value={adminForm.role} onChange={(e) => setAdminForm({ ...adminForm, role: e.target.value as Role })}>
                      {(Object.keys(ROLE_LABELS) as Role[]).map((key) => <option key={key} value={key}>{ROLE_LABELS[key]}</option>)}
                    </select>
                  </Field>
                  <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}><input type="checkbox" checked={adminForm.enabled} onChange={(e) => setAdminForm({ ...adminForm, enabled: e.target.checked })} /> حساب فعال باشد</label>
                  <div style={row}>
                    <button style={primary} disabled={busy}>ذخیره مدیر</button>
                    <button type="button" style={button} onClick={() => setAdminForm(emptyAdmin)}>پاک‌کردن فرم</button>
                  </div>
                </form>
              ) : <p style={muted}>دسترسی مدیریت مدیران را نداری.</p>}
              <p style={{ ...small, marginTop: 14 }}>Owner: مدیریت کامل · Administrator: همه‌چیز به‌جز مدیریت هم‌سطح‌ها · Approver: ویرایش و تأیید/رد · Editor: فقط ویرایش متن · Operator: منابع، مقصدها و Rule · Viewer: فقط مشاهده.</p>
            </Section>

            <Section title="مدیران فعلی" note={`${n(data.admins.length + 1)} مدیر`}>
              <div style={{ display: "grid", gap: 10 }}>
                <article style={card}><div style={{ display: "flex", justifyContent: "space-between" }}><strong dir="ltr">{data.ownerId}</strong><span style={pill(true)}>مالک اصلی</span></div><p style={small}>از متغیر محیطی TELEGRAM_ADMIN_ID خوانده می‌شود و قابل حذف نیست.</p></article>
                {data.admins.map((item) => (
                  <article key={item.telegram_user_id} style={card}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                      <div><strong>{item.display_name || item.telegram_user_id}</strong><p style={small} dir="ltr">{item.telegram_user_id}</p></div>
                      <span style={pill(item.enabled)}>{ROLE_LABELS[item.role]}{item.enabled ? "" : " · غیرفعال"}</span>
                    </div>
                    {can("admins.manage") && (
                      <div style={row}>
                        <button style={button} onClick={() => setAdminForm({ userId: item.telegram_user_id, name: item.display_name, role: item.role, enabled: item.enabled })}>ویرایش</button>
                        <button style={danger} disabled={busy} onClick={() => void removeAdmin(item)}>حذف</button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </Section>
          </div>
        )}

        {data && tab === "system" && (
          <div style={{ display: "grid", gap: 16 }}>
            <Section title="کنترل انتشار خودکار" note="Kill Switch انتشارهای خودکار را فوراً متوقف می‌کند و صف و پیش‌نویس‌ها حذف نمی‌شوند.">
              <div style={{ display: "grid", gap: 12 }}>
                <label style={{ display: "flex", gap: 9, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" disabled={busy || !can("system.manage")} checked={data.settings.killSwitch} onChange={(e) => void setSwitch("global_kill_switch", e.target.checked)} />
                  Global Kill Switch {data.settings.killSwitch ? "(روشن؛ انتشار خودکار متوقف است)" : "(خاموش)"}
                </label>
                <label style={{ display: "flex", gap: 9, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" disabled={busy || !can("system.manage")} checked={data.settings.autoPublishEnabled} onChange={(e) => void setSwitch("auto_publish_enabled", e.target.checked)} />
                  اجازهٔ انتشار خودکار {data.settings.autoPublishEnabled ? "(فعال)" : "(غیرفعال)"}
                </label>
              </div>
            </Section>

            <Section title="آخرین ارسال‌ها" note="وضعیت هر مقصد مستقل است.">
              {data.deliveries.length === 0 ? <p style={muted}>هنوز ارسالی ثبت نشده است.</p> : data.deliveries.map((item, index) => (
                <div key={`${item.article_id}-${index}`} style={{ display: "flex", gap: 12, padding: "11px 0", borderBottom: "1px solid #2b2e37", alignItems: "flex-start" }}>
                  <span style={pill(item.status === "sent")}>{item.status === "sent" ? "ارسال شد" : item.status === "queued" ? "در صف" : item.status === "failed" ? "تلاش مجدد" : item.status === "dead" ? "ناموفق" : "در حال ارسال"}</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong style={{ fontSize: 12 }}>{item.title}</strong>
                    <p style={small}>{item.destination_name} · {item.origin === "auto" ? "خودکار" : "دستی"} · {when(item.sent_at || item.queued_at)}</p>
                    {item.error_message && <p style={{ ...small, color: "#e6a19b" }}>{item.error_message}</p>}
                  </div>
                </div>
              ))}
            </Section>

            {data.activity.length > 0 && (
              <Section title="گزارش فعالیت‌ها">
                {data.activity.map((item) => (
                  <div key={item.id} style={{ padding: "9px 0", borderBottom: "1px solid #2b2e37", fontSize: 12 }}>
                    <strong dir="ltr">{item.action}</strong> <span style={small}>{item.target} {item.detail && `· ${item.detail}`}</span>
                    <p style={small}>{item.actor_id || "سیستم"} · {when(item.created_at)}</p>
                  </div>
                ))}
              </Section>
            )}
          </div>
        )}
      </div>
    </main>
  );
}