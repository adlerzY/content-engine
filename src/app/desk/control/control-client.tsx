"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Badge, Card, Empty, Field, Gate, Modal, Shell, Skeleton, Switch, Toast, useConfirm } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { dateTime, fa } from "@/lib/format";
import { useTelegram } from "@/lib/use-telegram";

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
  settings: { autoPublishEnabled: boolean; killSwitch: boolean; reviewChatId?: string; projectStatus?: string; lastTickAt?: string | null; lastMaintenanceAt?: string | null };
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

function destState(item: Dest): { tone: Tone; label: string } {
  if (!item.enabled) return { tone: "neutral", label: "غیرفعال" };
  if (item.last_status === "ok") return { tone: "ok", label: "سالم" };
  if (item.last_status === "error") return { tone: "err", label: "خطا" };
  return { tone: "neutral", label: "بررسی‌نشده" };
}

function deliveryState(status: string): { tone: Tone; label: string } {
  if (status === "sent") return { tone: "ok", label: "ارسال شد" };
  if (status === "queued") return { tone: "neutral", label: "در صف" };
  if (status === "failed") return { tone: "warn", label: "تلاش مجدد" };
  if (status === "dead") return { tone: "err", label: "ناموفق" };
  return { tone: "info", label: "در حال ارسال" };
}

export function ControlClient({ projectId: requestedProjectId }: { projectId?: string } = {}) {
  const { initData, status: telegramStatus, projectId: routeProjectId } = useTelegram();
  const projectId = requestedProjectId || routeProjectId;
  const endpoint = requestedProjectId ? `/api/projects/${encodeURIComponent(requestedProjectId)}/control` : "/api/desk/control";
  const { ask, dialog } = useConfirm();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [data, setData] = useState<Snapshot | null>(null);
  const [tab, setTab] = useState<Tab>("destinations");
  const [dest, setDest] = useState<DestForm>(emptyDest);
  const [destOpen, setDestOpen] = useState(false);
  const [rule, setRule] = useState<RuleForm>(emptyRule);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [adminForm, setAdminForm] = useState<AdminForm>(emptyAdmin);
  const [adminOpen, setAdminOpen] = useState(false);
  const [reviewChatId, setReviewChatId] = useState("");

  const headers = useMemo(() => ({ "content-type": "application/json", "x-telegram-init-data": initData, "x-project-id": projectId }), [initData, projectId]);

  const load = useCallback(async (auth: string) => {
    setLoading(true);
    try {
      const response = await fetch(endpoint, { cache: "no-store", headers: { "x-telegram-init-data": auth, "x-project-id": projectId } });
      const result = await response.json() as Snapshot;
      if (!response.ok || !result.ok) throw new Error(result.error || "دریافت اطلاعات ناموفق بود.");
      setData(result);
      setReviewChatId(result.settings?.reviewChatId || "");
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [endpoint, projectId]);

  useEffect(() => {
    if (initData) void load(initData);
  }, [initData, load]);

  async function call(action: string, values: Record<string, unknown> = {}) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ action, ...values }) });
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

  async function saveReviewChat() {
    const result = await call("set_review_chat", { reviewChatId });
    if (!result) return;
    setNotice("چت بازبینی این پروژه ذخیره شد.");
    await load(initData);
  }

  function closeDest() {
    setDestOpen(false);
    setDest(emptyDest);
  }

  function openNewDest() {
    setDest(emptyDest);
    setDestOpen(true);
  }

  function editDest(item: Dest) {
    setDest({
      id: item.id, name: item.name, chatId: item.chat_id, enabled: item.enabled, isDefault: item.is_default,
      hourly: item.hourly_limit ? String(item.hourly_limit) : "", daily: item.daily_limit ? String(item.daily_limit) : "",
      gap: String(item.min_gap_minutes), start: String(item.window_start_hour), end: String(item.window_end_hour),
      tz: item.timezone, days: Array.isArray(item.allowed_days) ? item.allowed_days.map(Number) : [0, 1, 2, 3, 4, 5, 6]
    });
    setDestOpen(true);
  }

  async function saveDest(event: FormEvent) {
    event.preventDefault();
    const result = await call("save_destination", {
      destinationId: dest.id || undefined, name: dest.name, chatId: dest.chatId, enabled: dest.enabled, isDefault: dest.isDefault,
      hourlyLimit: dest.hourly ? Number(dest.hourly) : null, dailyLimit: dest.daily ? Number(dest.daily) : null,
      minGapMinutes: Number(dest.gap), windowStartHour: Number(dest.start), windowEndHour: Number(dest.end),
      timezone: dest.tz, allowedDays: dest.days
    });
    if (!result) return;
    closeDest();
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
    const confirmed = await ask({ title: `مقصد «${item.name}» حذف شود؟`, confirmLabel: "حذف مقصد", danger: true });
    if (!confirmed) return;
    if (!(await call("delete_destination", { destinationId: item.id }))) return;
    setNotice("مقصد حذف شد.");
    await load(initData);
  }

  function closeRule() {
    setRuleOpen(false);
    setRule(emptyRule);
  }

  function openNewRule() {
    setRule(emptyRule);
    setRuleOpen(true);
  }

  function editRule(item: RuleRow) {
    setRule({ id: item.id, name: item.name, mode: item.mode, enabled: item.enabled, allSources: item.all_sources, sourceIds: item.source_ids, destinationIds: item.destination_ids });
    setRuleOpen(true);
  }

  async function saveRule(event: FormEvent) {
    event.preventDefault();
    const result = await call("save_rule", {
      ruleId: rule.id || undefined, name: rule.name, mode: rule.mode, enabled: rule.enabled,
      allSources: rule.allSources, sourceIds: rule.sourceIds, destinationIds: rule.destinationIds
    });
    if (!result) return;
    closeRule();
    setNotice("Rule ذخیره شد.");
    await load(initData);
  }

  async function removeRule(item: RuleRow) {
    const confirmed = await ask({ title: `Rule «${item.name}» حذف شود؟`, confirmLabel: "حذف Rule", danger: true });
    if (!confirmed) return;
    if (!(await call("delete_rule", { ruleId: item.id }))) return;
    setNotice("Rule حذف شد.");
    await load(initData);
  }

  function closeAdmin() {
    setAdminOpen(false);
    setAdminForm(emptyAdmin);
  }

  function openNewAdmin() {
    setAdminForm(emptyAdmin);
    setAdminOpen(true);
  }

  function editAdmin(item: AdminRow) {
    setAdminForm({ userId: item.telegram_user_id, name: item.display_name, role: item.role, enabled: item.enabled });
    setAdminOpen(true);
  }

  async function saveAdmin(event: FormEvent) {
    event.preventDefault();
    const result = await call("save_admin", { userId: Number(adminForm.userId), displayName: adminForm.name, role: adminForm.role, enabled: adminForm.enabled });
    if (!result) return;
    closeAdmin();
    setNotice("مدیر ذخیره شد. او باید یک‌بار /start را برای ربات بفرستد.");
    await load(initData);
  }

  async function removeAdmin(item: AdminRow) {
    const confirmed = await ask({
      title: `دسترسی «${item.display_name || item.telegram_user_id}» حذف شود؟`,
      confirmLabel: "حذف دسترسی",
      danger: true
    });
    if (!confirmed) return;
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

  if (telegramStatus === "outside") return <Gate />;

  const tabs: { key: Tab; label: string }[] = [
    { key: "destinations", label: "مقصدها" },
    { key: "rules", label: "قوانین مسیر" },
    { key: "system", label: "سیستم و گزارش" }
  ];

  return (
    <Shell title="مقصدها و قوانین" busy={loading || busy}>
      <div className="ce-page">
        <div className="ce-page-head">
          <div>
            <h1>مقصدها و قوانین انتشار</h1>
            <p>{data ? `نقش شما: ${ROLE_LABELS[data.me.role]}` : "در حال بارگذاری…"}</p>
          </div>
        </div>

        <nav className="ce-tabs" role="tablist" aria-label="بخش‌ها">
          {tabs.map((item) => (
            <button key={item.key} type="button" role="tab" className="ce-tab" aria-selected={tab === item.key} onClick={() => setTab(item.key)}>
              {item.label}
            </button>
          ))}
        </nav>

        {loading && !data && <Card flush><Skeleton rows={3} /></Card>}

        {data && tab === "destinations" && (
          <Card
            title="مقصدهای ثبت‌شده"
            description={`${fa(data.destinations.length)} مقصد؛ هر مقصد سقف و ساعت انتشار مستقل دارد.`}
            flush
            actions={can("destinations.manage") ? (
              <button type="button" className="ce-btn ce-btn-primary ce-btn-sm" onClick={openNewDest}>
                <Icon name="plus" size={13} />
                افزودن مقصد
              </button>
            ) : undefined}
          >
            {data.destinations.length === 0 ? (
              <Empty title="هنوز مقصدی ثبت نشده است" icon="send">برای انتشار، حداقل یک کانال یا چت مقصد لازم است.</Empty>
            ) : (
              <div className="ce-items">
                {data.destinations.map((item) => {
                  const state = destState(item);
                  return (
                    <article key={item.id} className="ce-item is-stack">
                      <div className="ce-item-top">
                        <div className="ce-ident">
                          <i className="ce-dot" data-tone={state.tone} />
                          <div>
                            <strong>{item.name}{item.is_default && <Badge tone="info">پیش‌فرض</Badge>}</strong>
                            <span className="ce-sub ce-mono" dir="ltr">{item.chat_id}</span>
                          </div>
                        </div>
                        <Badge tone={state.tone} dot>{state.label}</Badge>
                      </div>
                      <div className="ce-kv">
                        <div><span>در صف</span><b>{fa(item.queued_count)}</b></div>
                        <div><span>ارسال در ۲۴ ساعت</span><b>{fa(item.sent_24h)}</b></div>
                        <div><span>آخرین انتشار</span><b>{dateTime(item.last_published_at)}</b></div>
                      </div>
                      <p className="ce-sub">
                        سقف: {item.hourly_limit ? `${fa(item.hourly_limit)}/ساعت` : "—"} · {item.daily_limit ? `${fa(item.daily_limit)}/روز` : "—"} · فاصله {fa(item.min_gap_minutes)} دقیقه · ساعت {fa(item.window_start_hour)} تا {fa(item.window_end_hour)} ({item.timezone})
                      </p>
                      {item.last_error && <p className="ce-note-err">{item.last_error}</p>}
                      {can("destinations.manage") && (
                        <div className="ce-actions">
                          <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void checkDest(item, false)}>بررسی اتصال</button>
                          <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void checkDest(item, true)}>
                            <Icon name="send" size={13} />
                            پیام آزمایشی
                          </button>
                          <button type="button" className="ce-btn ce-btn-sm" onClick={() => editDest(item)}>
                            <Icon name="edit" size={13} />
                            ویرایش
                          </button>
                          <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void removeDest(item)}>
                            <Icon name="trash" size={13} />
                            حذف
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        {data && tab === "rules" && (
          <Card
            title="Ruleهای ثبت‌شده"
            description="بدون Rule فعال، خبرها با بازبینی دستی به مقصد پیش‌فرض می‌روند. Auto فقط وقتی کار می‌کند که همهٔ Ruleهای منبع Auto باشند و Kill Switch خاموش باشد."
            flush
            actions={can("rules.manage") ? (
              <button type="button" className="ce-btn ce-btn-primary ce-btn-sm" onClick={openNewRule}>
                <Icon name="plus" size={13} />
                افزودن Rule
              </button>
            ) : undefined}
          >
            {data.rules.length === 0 ? (
              <Empty title="هنوز Ruleای ثبت نشده است" icon="layers">با Rule می‌توانی منبع‌ها را به مقصدها وصل کنی.</Empty>
            ) : (
              <div className="ce-items">
                {data.rules.map((item) => (
                  <article key={item.id} className="ce-item is-stack">
                    <div className="ce-item-top">
                      <div className="ce-ident">
                        <i className="ce-dot" data-tone={item.enabled && item.mode !== "paused" ? "ok" : "neutral"} />
                        <strong>{item.name}</strong>
                      </div>
                      <Badge tone={item.enabled && item.mode !== "paused" ? "ok" : "neutral"} dot>
                        {item.enabled ? MODE_LABELS[item.mode] : "غیرفعال"}
                      </Badge>
                    </div>
                    <div className="ce-meta">
                      <span>منابع: {item.all_sources ? "همه" : item.source_ids.map((id) => data.sources.find((source) => source.id === id)?.name || id).join("، ") || "—"}</span>
                      <span>مقصدها: {item.destination_ids.map((id) => data.destinations.find((destination) => destination.id === id)?.name || id).join("، ") || "—"}</span>
                    </div>
                    {can("rules.manage") && (
                      <div className="ce-actions">
                        <button type="button" className="ce-btn ce-btn-sm" onClick={() => editRule(item)}>
                          <Icon name="edit" size={13} />
                          ویرایش
                        </button>
                        <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void removeRule(item)}>
                          <Icon name="trash" size={13} />
                          حذف
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </Card>
        )}

        {data && tab === "admins" && (
          <Card
            title="مدیران فعلی"
            description={`${fa(data.admins.length + 1)} مدیر`}
            flush
            actions={can("admins.manage") ? (
              <button type="button" className="ce-btn ce-btn-primary ce-btn-sm" onClick={openNewAdmin}>
                <Icon name="plus" size={13} />
                افزودن مدیر
              </button>
            ) : undefined}
          >
            <div className="ce-items">
              <article className="ce-item is-stack">
                <div className="ce-item-top">
                  <div className="ce-ident">
                    <i className="ce-dot" data-tone="ok" />
                    <div>
                      <strong className="ce-mono" dir="ltr">{data.ownerId}</strong>
                      <span className="ce-sub">از متغیر محیطی TELEGRAM_ADMIN_ID خوانده می‌شود و قابل حذف نیست.</span>
                    </div>
                  </div>
                  <Badge tone="ok">مالک اصلی</Badge>
                </div>
              </article>
              {data.admins.map((item) => (
                <article key={item.telegram_user_id} className="ce-item is-stack">
                  <div className="ce-item-top">
                    <div className="ce-ident">
                      <i className="ce-dot" data-tone={item.enabled ? "ok" : "neutral"} />
                      <div>
                        <strong>{item.display_name || item.telegram_user_id}</strong>
                        <span className="ce-sub ce-mono" dir="ltr">{item.telegram_user_id}</span>
                      </div>
                    </div>
                    <Badge tone={item.enabled ? "info" : "neutral"}>{ROLE_LABELS[item.role]}{item.enabled ? "" : " · غیرفعال"}</Badge>
                  </div>
                  {can("admins.manage") && (
                    <div className="ce-actions">
                      <button type="button" className="ce-btn ce-btn-sm" onClick={() => editAdmin(item)}>
                        <Icon name="edit" size={13} />
                        ویرایش
                      </button>
                      <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void removeAdmin(item)}>
                        <Icon name="trash" size={13} />
                        حذف
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
            <div style={{ padding: "14px 20px", borderTop: "1px solid var(--line)" }}>
              <p className="ce-help">Owner: مدیریت کامل · Administrator: همه‌چیز به‌جز مدیریت هم‌سطح‌ها · Approver: ویرایش و تأیید/رد · Editor: فقط ویرایش متن · Operator: منابع، مقصدها و Rule · Viewer: فقط مشاهده.</p>
            </div>
          </Card>
        )}

        {data && tab === "system" && (
          <>
            {requestedProjectId && (
              <Card title="چت بازبینی پروژه" description="پیش‌نویس‌های خبری این پروژه برای بررسی به این چت ارسال می‌شوند. از شناسه عددی چت یا @username استفاده کن.">
                <div className="ce-form">
                  <Field label="شناسه چت بازبینی">
                    <input className="ce-input" dir="ltr" value={reviewChatId} onChange={(event) => setReviewChatId(event.target.value)} placeholder="-1001234567890 یا @username" maxLength={64}/>
                  </Field>
                  <div className="ce-actions"><button type="button" className="ce-btn ce-btn-primary" disabled={busy || !can("system.manage")} onClick={() => void saveReviewChat()}>ذخیره چت بازبینی</button></div>
                  <p className="ce-help">ربات باید عضو این گروه باشد. برای کانال، دسترسی ادمین و ارسال پیام لازم است. پیش از فعال‌سازی پروژه این مقصد را بررسی کن.</p>
                </div>
              </Card>
            )}
            <Card title="کنترل انتشار خودکار" description="Kill Switch انتشارهای خودکار را فوراً متوقف می‌کند و صف و پیش‌نویس‌ها حذف نمی‌شوند." flush>
              <div className="ce-items">
                <div className="ce-item" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
                  <div className="ce-ident">
                    <i className="ce-dot" data-tone={data.settings.killSwitch ? "err" : "ok"} />
                    <div>
                      <strong>Global Kill Switch</strong>
                      <span className="ce-sub">{data.settings.killSwitch ? "روشن؛ انتشار خودکار متوقف است." : "خاموش"}</span>
                    </div>
                  </div>
                  <Switch
                    checked={data.settings.killSwitch}
                    disabled={busy || !can("system.manage")}
                    onChange={(value) => void setSwitch("global_kill_switch", value)}
                    ariaLabel="Global Kill Switch"
                  />
                </div>
                <div className="ce-item" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
                  <div className="ce-ident">
                    <i className="ce-dot" data-tone={data.settings.autoPublishEnabled ? "ok" : "neutral"} />
                    <div>
                      <strong>اجازهٔ انتشار خودکار</strong>
                      <span className="ce-sub">{data.settings.autoPublishEnabled ? "فعال" : "غیرفعال"}</span>
                    </div>
                  </div>
                  <Switch
                    checked={data.settings.autoPublishEnabled}
                    disabled={busy || !can("system.manage")}
                    onChange={(value) => void setSwitch("auto_publish_enabled", value)}
                    ariaLabel="اجازهٔ انتشار خودکار"
                  />
                </div>
              </div>
            </Card>

            <Card title="آخرین ارسال‌ها" description="وضعیت هر مقصد مستقل است." flush>
              {data.deliveries.length === 0 ? (
                <Empty title="هنوز ارسالی ثبت نشده است" icon="send" />
              ) : (
                data.deliveries.map((item, index) => {
                  const state = deliveryState(item.status);
                  return (
                    <div key={`${item.article_id}-${index}`} className="ce-event">
                      <Badge tone={state.tone} dot>{state.label}</Badge>
                      <div>
                        <strong>{item.title}</strong>
                        <p className="ce-sub">{item.destination_name} · {item.origin === "auto" ? "خودکار" : "دستی"} · {dateTime(item.sent_at || item.queued_at)}</p>
                        {item.error_message && <p className="ce-note-err">{item.error_message}</p>}
                      </div>
                    </div>
                  );
                })
              )}
            </Card>

            {data.activity.length > 0 && (
              <Card title="گزارش فعالیت‌ها" flush>
                {data.activity.map((item) => (
                  <div key={item.id} className="ce-event">
                    <div>
                      <strong className="ce-mono" dir="ltr">{item.action}</strong>
                      <p className="ce-sub">{item.target}{item.detail && ` · ${item.detail}`}</p>
                      <p className="ce-sub">{item.actor_id || "سیستم"} · {dateTime(item.created_at)}</p>
                    </div>
                  </div>
                ))}
              </Card>
            )}
          </>
        )}
      </div>

      <Modal
        open={destOpen}
        onClose={closeDest}
        onSubmit={saveDest}
        size="lg"
        title={dest.id ? "ویرایش مقصد" : "افزودن مقصد"}
        description="هر مقصد سقف و ساعت انتشار مستقل دارد."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={closeDest}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy}>
              {busy && <span className="ce-spin" />}
              {dest.id ? "ذخیره تغییرات" : "ثبت مقصد"}
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="نام مقصد">
            <input className="ce-input" value={dest.name} onChange={(event) => setDest({ ...dest, name: event.target.value })} required maxLength={100} />
          </Field>
          <Field label="شناسه چت" hint="@channel یا شناسه عددی">
            <input className="ce-input" dir="ltr" value={dest.chatId} onChange={(event) => setDest({ ...dest, chatId: event.target.value })} required />
          </Field>
          <div className="ce-grid-2">
            <Field label="سقف ساعتی" hint="خالی = نامحدود">
              <input className="ce-input" type="number" min="1" max="1000" value={dest.hourly} onChange={(event) => setDest({ ...dest, hourly: event.target.value })} />
            </Field>
            <Field label="سقف روزانه" hint="خالی = نامحدود">
              <input className="ce-input" type="number" min="1" max="10000" value={dest.daily} onChange={(event) => setDest({ ...dest, daily: event.target.value })} />
            </Field>
            <Field label="حداقل فاصله" hint="دقیقه">
              <input className="ce-input" type="number" min="0" max="1440" value={dest.gap} onChange={(event) => setDest({ ...dest, gap: event.target.value })} />
            </Field>
            <Field label="منطقه زمانی">
              <input className="ce-input" dir="ltr" value={dest.tz} onChange={(event) => setDest({ ...dest, tz: event.target.value })} />
            </Field>
            <Field label="شروع ساعت مجاز">
              <input className="ce-input" type="number" min="0" max="23" value={dest.start} onChange={(event) => setDest({ ...dest, start: event.target.value })} />
            </Field>
            <Field label="پایان ساعت مجاز">
              <input className="ce-input" type="number" min="1" max="24" value={dest.end} onChange={(event) => setDest({ ...dest, end: event.target.value })} />
            </Field>
          </div>
          <div className="ce-field">
            <span className="ce-label">روزهای مجاز</span>
            <div className="ce-chips">
              {DAYS.map((day) => (
                <label key={day.v} className="ce-chip">
                  <input
                    type="checkbox"
                    checked={dest.days.includes(day.v)}
                    onChange={() => setDest({ ...dest, days: dest.days.includes(day.v) ? dest.days.filter((value) => value !== day.v) : [...dest.days, day.v] })}
                  />
                  {day.l}
                </label>
              ))}
            </div>
          </div>
          <label className="ce-check">
            <input type="checkbox" checked={dest.enabled} onChange={(event) => setDest({ ...dest, enabled: event.target.checked })} />
            مقصد فعال باشد
          </label>
          <label className="ce-check">
            <input type="checkbox" checked={dest.isDefault} onChange={(event) => setDest({ ...dest, isDefault: event.target.checked })} />
            مقصد پیش‌فرض (وقتی هیچ Rule فعالی نباشد)
          </label>
        </div>
      </Modal>

      <Modal
        open={ruleOpen}
        onClose={closeRule}
        onSubmit={saveRule}
        title={rule.id ? "ویرایش Rule" : "افزودن Rule"}
        description="منبع‌ها را به مقصدها وصل کن."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={closeRule}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy}>
              {busy && <span className="ce-spin" />}
              {rule.id ? "ذخیره Rule" : "ثبت Rule"}
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="نام Rule">
            <input className="ce-input" value={rule.name} onChange={(event) => setRule({ ...rule, name: event.target.value })} required maxLength={100} />
          </Field>
          <Field label="حالت انتشار">
            <select className="ce-select" value={rule.mode} onChange={(event) => setRule({ ...rule, mode: event.target.value as RuleForm["mode"] })}>
              {(Object.keys(MODE_LABELS) as Array<keyof typeof MODE_LABELS>).map((key) => <option key={key} value={key}>{MODE_LABELS[key]}</option>)}
            </select>
          </Field>
          <label className="ce-check">
            <input type="checkbox" checked={rule.allSources} onChange={(event) => setRule({ ...rule, allSources: event.target.checked })} />
            همهٔ منابع
          </label>
          {!rule.allSources && (
            <div className="ce-field">
              <span className="ce-label">منابع</span>
              <div className="ce-checklist">
                {data?.sources.map((source) => (
                  <label key={source.id} className="ce-check">
                    <input type="checkbox" checked={rule.sourceIds.includes(source.id)} onChange={() => setRule({ ...rule, sourceIds: toggle(rule.sourceIds, source.id) })} />
                    {source.name}
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="ce-field">
            <span className="ce-label">مقصدها</span>
            <div className="ce-checklist">
              {data?.destinations.map((item) => (
                <label key={item.id} className="ce-check">
                  <input type="checkbox" checked={rule.destinationIds.includes(item.id)} onChange={() => setRule({ ...rule, destinationIds: toggle(rule.destinationIds, item.id) })} />
                  {item.name}
                </label>
              ))}
            </div>
          </div>
          <label className="ce-check">
            <input type="checkbox" checked={rule.enabled} onChange={(event) => setRule({ ...rule, enabled: event.target.checked })} />
            Rule فعال باشد
          </label>
        </div>
      </Modal>

      <Modal
        open={adminOpen}
        onClose={closeAdmin}
        onSubmit={saveAdmin}
        title={adminForm.userId && data?.admins.some((item) => item.telegram_user_id === adminForm.userId) ? "ویرایش مدیر" : "افزودن مدیر"}
        description="شناسه عددی را از دستور /myid در چت خصوصی ربات بگیر. مدیر باید یک‌بار /start بزند."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={closeAdmin}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy}>
              {busy && <span className="ce-spin" />}
              ذخیره مدیر
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="شناسه عددی تلگرام">
            <input className="ce-input" dir="ltr" inputMode="numeric" value={adminForm.userId} onChange={(event) => setAdminForm({ ...adminForm, userId: event.target.value })} required />
          </Field>
          <Field label="نام نمایشی">
            <input className="ce-input" value={adminForm.name} onChange={(event) => setAdminForm({ ...adminForm, name: event.target.value })} maxLength={80} />
          </Field>
          <Field label="نقش">
            <select className="ce-select" value={adminForm.role} onChange={(event) => setAdminForm({ ...adminForm, role: event.target.value as Role })}>
              {(Object.keys(ROLE_LABELS) as Role[]).map((key) => <option key={key} value={key}>{ROLE_LABELS[key]}</option>)}
            </select>
          </Field>
          <label className="ce-check">
            <input type="checkbox" checked={adminForm.enabled} onChange={(event) => setAdminForm({ ...adminForm, enabled: event.target.checked })} />
            حساب فعال باشد
          </label>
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