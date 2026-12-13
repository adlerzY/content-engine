"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Badge, Modal, useConfirm } from "@/components/ui";
import { TONE } from "./graph-canvas";
import { STATUS_LABEL, type BotRole, type GraphBot, type Snapshot } from "@/lib/graph-types";

type Act = (action: string, values?: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
type Filter = "all" | BotRole;

type Form = {
  id: string;
  name: string;
  role: BotRole;
  token: string;
  enabled: boolean;
  transport: "telegram" | "http";
  chatRef: string;
  template: string;
  waitSeconds: string;
  platforms: string;
  endpoint: string;
  method: string;
  authHeader: string;
  authScheme: string;
  requestField: string;
  resultPath: string;
  echoPath: string;
  timeout: string;
};

const EMPTY: Form = {
  id: "",
  name: "",
  role: "publisher",
  token: "",
  enabled: true,
  transport: "telegram",
  chatRef: "",
  template: "{url}",
  waitSeconds: "180",
  platforms: "",
  endpoint: "",
  method: "POST",
  authHeader: "authorization",
  authScheme: "Bearer",
  requestField: "url",
  resultPath: "url",
  echoPath: "",
  timeout: "15"
};

export function BotsPanel({ open, data, busy, canManage, onClose, onAct }: {
  open: boolean;
  data: Snapshot;
  busy: boolean;
  canManage: boolean;
  onClose: () => void;
  onAct: Act;
}) {
  const { ask, dialog } = useConfirm();
  const [form, setForm] = useState<Form>(EMPTY);
  const [formOpen, setFormOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [testUrl, setTestUrl] = useState("");
  const [testBot, setTestBot] = useState("");
  const [testResult, setTestResult] = useState("");
  const [checking, setChecking] = useState(false);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));

  const visible = data.bots.filter((bot) => filter === "all" || bot.role === filter);
  const external = data.bots.filter((bot) => !bot.system);

  function edit(bot: GraphBot) {
    const c = bot.config;
    setForm({
      id: bot.id,
      name: bot.name,
      role: bot.role,
      token: "",
      enabled: bot.enabled,
      transport: bot.transport === "telegram_bot" ? "telegram" : "http",
      chatRef: String(c.chatRef || ""),
      template: String(c.template || "{url}"),
      waitSeconds: String(c.waitSeconds || "180"),
      platforms: Array.isArray(c.platforms) ? (c.platforms as string[]).join(", ") : "",
      endpoint: String(c.endpoint || ""),
      method: String(c.method || "POST"),
      authHeader: String(c.authHeader || "authorization"),
      authScheme: String(c.authScheme ?? "Bearer"),
      requestField: String(c.requestField || "url"),
      resultPath: String(c.resultPath || "url"),
      echoPath: String(c.echoPath || ""),
      timeout: String(c.timeoutSeconds || "15")
    });
    setFormOpen(true);
  }

  function closeForm() {
    setForm(EMPTY);
    setFormOpen(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await onAct("save_bot", {
      botId: form.id || undefined,
      name: form.name,
      role: form.role,
      token: form.token,
      enabled: form.enabled,
      config: form.role === "downloader"
        ? form.transport === "telegram"
          ? { transport: "telegram", chatRef: form.chatRef, template: form.template, waitSeconds: Number(form.waitSeconds), platforms: form.platforms }
          : {
              transport: "http",
              endpoint: form.endpoint,
              method: form.method,
              authHeader: form.authHeader,
              authScheme: form.authScheme,
              requestField: form.requestField,
              resultPath: form.resultPath,
              echoPath: form.echoPath,
              timeoutSeconds: Number(form.timeout)
            }
        : {}
    });
    if (result) closeForm();
  }

  async function test() {
    setTestResult("");
    const result = await onAct("test_downloader", { botId: testBot, url: testUrl });
    const run = result?.run as { ok: boolean; reason: string; verified: boolean } | undefined;
    if (run) setTestResult(run.ok ? `موفق${run.verified ? " و تطبیق داده شد" : ""}. ${run.reason}` : run.reason);
  }

  async function checkAll() {
    setChecking(true);
    try {
      for (const bot of external) await onAct("check_bot", { botId: bot.id });
    } finally {
      setChecking(false);
    }
  }

  async function remove(bot: GraphBot) {
    const confirmed = await ask({
      title: `Bot «${bot.name}» حذف شود؟`,
      description: bot.usage > 0
        ? `این Bot در ${bot.usage.toLocaleString("fa-IR")} مرحله استفاده شده و تا برداشتن آن‌ها حذف نمی‌شود.`
        : "توکن و تنظیمات این Bot برای همیشه حذف می‌شود.",
      confirmLabel: "حذف Bot",
      danger: true
    });
    if (confirmed) await onAct("delete_bot", { botId: bot.id });
  }

  return (
    <>
      <Modal open={open && !formOpen} onClose={onClose} size="lg" title="Botها" description="Botها مستقل از Connection ثبت می‌شوند و هر Connection می‌تواند از آن‌ها استفاده کند.">
        <div className="ov-inline" style={{ alignItems: "center", marginBottom: 12 }}>
          <div className="ce-seg" role="tablist" aria-label="نقش Bot">
            <button type="button" role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>همه ({data.bots.length.toLocaleString("fa-IR")})</button>
            <button type="button" role="tab" aria-selected={filter === "publisher"} onClick={() => setFilter("publisher")}>انتشار</button>
            <button type="button" role="tab" aria-selected={filter === "downloader"} onClick={() => setFilter("downloader")}>Downloader</button>
          </div>
          {canManage && external.length > 0 && (
            <button type="button" className="ce-btn ce-btn-sm" disabled={busy || checking} onClick={() => void checkAll()}>
              {checking ? <span className="ce-spin" /> : <Icon name="refresh" size={13} />}
              بررسی همه
            </button>
          )}
        </div>

        <div className="ov-picks">
          {visible.map((bot) => (
            <div className="ov-row" style={{ display: "grid", gap: 8 }} key={bot.id}>
              <div className="ov-inline" style={{ alignItems: "center" }}>
                <b style={{ flex: "2 1 160px" }}>{bot.name}</b>
                <Badge tone="info">{bot.role === "publisher" ? "انتشار" : "Downloader"}</Badge>
                {!bot.enabled && <Badge tone="neutral">غیرفعال</Badge>}
                <Badge tone={TONE[bot.health.status]} dot>{STATUS_LABEL[bot.health.status]}</Badge>
              </div>
              <span className="ce-help" style={{ whiteSpace: "normal" }}>
                {bot.username ? `@${bot.username} · ` : ""}{bot.health.detail} · در {bot.usage.toLocaleString("fa-IR")} مرحله استفاده شده
              </span>
              {canManage && !bot.system && (
                <div className="ov-inline">
                  <button type="button" className="ce-btn ce-btn-sm" disabled={busy || checking} onClick={() => void onAct("check_bot", { botId: bot.id })}>بررسی</button>
                  <button type="button" className="ce-btn ce-btn-sm" onClick={() => edit(bot)}><Icon name="edit" size={13} />ویرایش</button>
                  {bot.role === "downloader" && <button type="button" className="ce-btn ce-btn-sm" onClick={() => { setTestBot(bot.id); setTestResult(""); }}>آزمایش</button>}
                  <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void remove(bot)} aria-label="حذف"><Icon name="trash" size={13} /></button>
                </div>
              )}
            </div>
          ))}
          {visible.length === 0 && <p className="ce-help">Botی از این نوع ثبت نشده است.</p>}
        </div>

        {testBot && (
          <div className="ov-sec" style={{ marginBottom: 14 }}>
            <h4>آزمایش Downloader</h4>
            <input className="ce-input" dir="ltr" value={testUrl} onChange={(e) => setTestUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=..." />
            <div className="ov-inline">
              <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" disabled={busy || !testUrl} onClick={() => void test()}>اجرا</button>
              <button type="button" className="ce-btn ce-btn-sm ce-btn-ghost" onClick={() => { setTestBot(""); setTestResult(""); }}>بستن</button>
            </div>
            {testResult && <p className="ce-help">{testResult}</p>}
          </div>
        )}

        <div className="ov-sec">
          <h4>راهنمای راه‌اندازی</h4>
          <p className="ce-help">
            Bot انتشار: توکن را از BotFather بگیر، Bot را در کانال مقصد ادمین کن و مجوز «ارسال پیام» بده؛ سپس در مرحلهٔ «مقصد» آن را انتخاب کن و «بررسی سلامت» را بزن.
            Bot پیش‌فرض سیستم از TELEGRAM_BOT_TOKEN استفاده می‌کند و نیازی به ثبت ندارد.
          </p>
        </div>

        {canManage && (
          <div className="ce-actions">
            <button type="button" className="ce-btn ce-btn-primary" onClick={() => { setForm(EMPTY); setFormOpen(true); }}>
              <Icon name="plus" size={14} />
              Bot جدید
            </button>
          </div>
        )}
      </Modal>

      <Modal
        open={open && formOpen}
        onClose={closeForm}
        onSubmit={submit}
        size="lg"
        title={form.id ? "ویرایش Bot" : "Bot جدید"}
        footer={
          <>
            <button type="button" className="ce-btn" onClick={closeForm}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy}>
              {busy && <span className="ce-spin" />}
              {form.id ? "ذخیره" : "ثبت Bot"}
            </button>
          </>
        }
      >
        <div className="ce-form">
          <div className="ce-grid-2">
            <label className="ce-field">
              <span className="ce-label">نام</span>
              <input className="ce-input" value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={100} required />
            </label>
            <label className="ce-field">
              <span className="ce-label">نقش</span>
              <select className="ce-select" value={form.role} disabled={Boolean(form.id)} onChange={(e) => set("role", e.target.value as BotRole)}>
                <option value="publisher">انتشار (Telegram Bot API)</option>
                <option value="downloader">Downloader (HTTP API)</option>
              </select>
            </label>
          </div>
          {!(form.role === "downloader" && form.transport === "telegram") && (
            <label className="ce-field">
              <span className="ce-label">{form.role === "publisher" ? "توکن Bot" : "کلید API"} <small>{form.id ? "خالی = بدون تغییر" : form.role === "downloader" ? "اختیاری" : "الزامی"}</small></span>
              <input className="ce-input" dir="ltr" type="password" autoComplete="new-password" value={form.token} onChange={(e) => set("token", e.target.value)} required={form.role === "publisher" && !form.id} />
            </label>
          )}

          {form.role === "downloader" && (
            <label className="ce-field">
              <span className="ce-label">نوع اتصال</span>
              <select className="ce-select" value={form.transport} disabled={Boolean(form.id)} onChange={(e) => set("transport", e.target.value as Form["transport"])}>
                <option value="telegram">بات تلگرام (ارسال لینک و دریافت فایل)</option>
                <option value="http">HTTP API</option>
              </select>
            </label>
          )}

          {form.role === "downloader" && form.transport === "telegram" && (
            <>
              <p className="ce-help">درخواست‌ها با بات سیستم به این بات می‌روند. Bot-to-Bot Communication Mode باید برای بات سیستم و (طبق مستندات تلگرام) برای بات دانلودر فعال باشد. فایل دریافتی با file_id فقط از طریق بات سیستم قابل ارسال است.</p>
              <div className="ce-grid-2">
                <label className="ce-field">
                  <span className="ce-label">شناسه بات دانلودر <small>عددی یا @username</small></span>
                  <input className="ce-input" dir="ltr" value={form.chatRef} onChange={(e) => set("chatRef", e.target.value)} required />
                </label>
                <label className="ce-field">
                  <span className="ce-label">قالب پیام <small>{"{url}"} جای لینک</small></span>
                  <input className="ce-input" dir="ltr" value={form.template} onChange={(e) => set("template", e.target.value)} />
                </label>
                <label className="ce-field">
                  <span className="ce-label">پلتفرم‌ها <small>مثل youtube, twitter</small></span>
                  <input className="ce-input" dir="ltr" value={form.platforms} onChange={(e) => set("platforms", e.target.value)} />
                </label>
                <label className="ce-field">
                  <span className="ce-label">مهلت انتظار <small>ثانیه، ۲۰ تا ۹۰۰</small></span>
                  <input className="ce-input" type="number" min={20} max={900} value={form.waitSeconds} onChange={(e) => set("waitSeconds", e.target.value)} />
                </label>
              </div>
            </>
          )}

          {form.role === "downloader" && form.transport === "http" && (
            <>
              <p className="ce-help">Bot API تلگرام اجازهٔ گفتگوی مستقیم بات با بات دیگر را نمی‌دهد؛ بنابراین Downloader فقط از طریق API/HTTP خود سرویس متصل می‌شود.</p>
              <label className="ce-field">
                <span className="ce-label">Endpoint (HTTPS)</span>
                <input className="ce-input" dir="ltr" value={form.endpoint} onChange={(e) => set("endpoint", e.target.value)} placeholder="https://downloader.example.com/api/resolve" required />
              </label>
              <div className="ce-grid-2">
                <label className="ce-field">
                  <span className="ce-label">متد</span>
                  <select className="ce-select" value={form.method} onChange={(e) => set("method", e.target.value)}>
                    <option value="POST">POST (JSON)</option>
                    <option value="GET">GET (Query)</option>
                  </select>
                </label>
                <label className="ce-field">
                  <span className="ce-label">فیلد آدرس در درخواست</span>
                  <input className="ce-input" dir="ltr" value={form.requestField} onChange={(e) => set("requestField", e.target.value)} />
                </label>
                <label className="ce-field">
                  <span className="ce-label">هدر احراز هویت</span>
                  <input className="ce-input" dir="ltr" value={form.authHeader} onChange={(e) => set("authHeader", e.target.value)} />
                </label>
                <label className="ce-field">
                  <span className="ce-label">پیشوند مقدار <small>مثل Bearer</small></span>
                  <input className="ce-input" dir="ltr" value={form.authScheme} onChange={(e) => set("authScheme", e.target.value)} />
                </label>
                <label className="ce-field">
                  <span className="ce-label">مسیر آدرس فایل در پاسخ</span>
                  <input className="ce-input" dir="ltr" value={form.resultPath} onChange={(e) => set("resultPath", e.target.value)} placeholder="data.file_url" />
                </label>
                <label className="ce-field">
                  <span className="ce-label">مسیر شناسه برای تطبیق <small>اختیاری</small></span>
                  <input className="ce-input" dir="ltr" value={form.echoPath} onChange={(e) => set("echoPath", e.target.value)} placeholder="data.source_url" />
                </label>
              </div>
              <label className="ce-field">
                <span className="ce-label">Timeout <small>ثانیه، ۳ تا ۲۰</small></span>
                <input className="ce-input" type="number" min={3} max={20} value={form.timeout} onChange={(e) => set("timeout", e.target.value)} />
              </label>
            </>
          )}

          <label className="ce-check"><input type="checkbox" checked={form.enabled} onChange={(e) => set("enabled", e.target.checked)} />Bot فعال باشد</label>
        </div>
      </Modal>
      {dialog}
    </>
  );
}