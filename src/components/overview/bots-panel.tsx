"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Badge, Modal } from "@/components/ui";
import { TONE } from "./graph-canvas";
import { STATUS_LABEL, type BotRole, type GraphBot, type Snapshot } from "@/lib/graph-types";

type Act = (action: string, values?: Record<string, unknown>) => Promise<Record<string, unknown> | null>;

type Form = {
  id: string;
  name: string;
  role: BotRole;
  token: string;
  enabled: boolean;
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
  const [form, setForm] = useState<Form>(EMPTY);
  const [formOpen, setFormOpen] = useState(false);
  const [testUrl, setTestUrl] = useState("");
  const [testBot, setTestBot] = useState("");
  const [testResult, setTestResult] = useState("");
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));

  function edit(bot: GraphBot) {
    const c = bot.config;
    setForm({
      id: bot.id,
      name: bot.name,
      role: bot.role,
      token: "",
      enabled: bot.enabled,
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
      config: form.role === "downloader" ? {
        endpoint: form.endpoint,
        method: form.method,
        authHeader: form.authHeader,
        authScheme: form.authScheme,
        requestField: form.requestField,
        resultPath: form.resultPath,
        echoPath: form.echoPath,
        timeoutSeconds: Number(form.timeout)
      } : {}
    });
    if (result) closeForm();
  }

  async function test() {
    const result = await onAct("test_downloader", { botId: testBot, url: testUrl });
    const run = result?.run as { ok: boolean; reason: string; verified: boolean } | undefined;
    if (run) setTestResult(run.ok ? `موفق${run.verified ? " و تطبیق داده شد" : ""}. ${run.reason}` : run.reason);
  }

  return (
    <>
      <Modal open={open && !formOpen} onClose={onClose} size="lg" title="Botها" description="Botها مستقل از Connection ثبت می‌شوند و هر Connection می‌تواند از آن‌ها استفاده کند.">
        <div className="ov-picks">
          {data.bots.map((bot) => (
            <div className="ov-row" style={{ display: "grid", gap: 8 }} key={bot.id}>
              <div className="ov-inline" style={{ alignItems: "center" }}>
                <b style={{ flex: "2 1 160px" }}>{bot.name}</b>
                <Badge tone="info">{bot.role === "publisher" ? "انتشار" : "Downloader"}</Badge>
                <Badge tone={TONE[bot.health.status]} dot>{STATUS_LABEL[bot.health.status]}</Badge>
              </div>
              <span className="ce-help" style={{ whiteSpace: "normal" }}>
                {bot.username ? `@${bot.username} · ` : ""}{bot.health.detail} · در {bot.usage.toLocaleString("fa-IR")} مرحله استفاده شده
              </span>
              {canManage && !bot.system && (
                <div className="ov-inline">
                  <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void onAct("check_bot", { botId: bot.id })}>بررسی</button>
                  <button type="button" className="ce-btn ce-btn-sm" onClick={() => edit(bot)}><Icon name="edit" size={13} />ویرایش</button>
                  {bot.role === "downloader" && <button type="button" className="ce-btn ce-btn-sm" onClick={() => setTestBot(bot.id)}>آزمایش</button>}
                  <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void onAct("delete_bot", { botId: bot.id })}><Icon name="trash" size={13} /></button>
                </div>
              )}
            </div>
          ))}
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
          <label className="ce-field">
            <span className="ce-label">{form.role === "publisher" ? "توکن Bot" : "کلید API"} <small>{form.id ? "خالی = بدون تغییر" : form.role === "downloader" ? "اختیاری" : "الزامی"}</small></span>
            <input className="ce-input" dir="ltr" type="password" autoComplete="new-password" value={form.token} onChange={(e) => set("token", e.target.value)} required={form.role === "publisher" && !form.id} />
          </label>

          {form.role === "downloader" && (
            <>
              <p className="ce-help">Bot API تلگرام اجازه‌ی گفتگوی مستقیم بات با بات دیگر را نمی‌دهد؛ بنابراین Downloader فقط از طریق API/HTTP خود سرویس متصل می‌شود.</p>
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
    </>
  );
}