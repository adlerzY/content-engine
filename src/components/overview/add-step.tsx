"use client";

import { SourceFields } from "@/components/source-fields";
import { useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Modal } from "@/components/ui";
import {
  KIND_META,
  type AiProfile,
  type Branch,
  type Cfg,
  type GraphComponent,
  type GraphConnection,
  type NodeKind,
  type Snapshot
} from "@/lib/graph-types";
import {
  formatAssignments,
  formatHeaders,
  formatMappings,
  formatReplacements,
  parseAssignments,
  parseHeaders,
  parseMappings,
  parseReplacements
} from "@/lib/workflow/text-config";

type Values = Record<string, string | boolean>;

function initialValues(kind: NodeKind, initial: { name: string; config: Cfg } | undefined, profiles: AiProfile[]): Values {
  const c = initial?.config || {};
  const s = (key: string, fallback = "") => (c[key] === undefined || c[key] === null ? fallback : String(c[key]));
  const b = (key: string, fallback: boolean) => (typeof c[key] === "boolean" ? c[key] as boolean : fallback);
  return {
    name: initial?.name || "",
    sourceKind: "rss",
    feedUrl: "",
    interval: "10",
    chatId: "",
    profileId: s("profileId", profiles[0]?.id || ""),
    instruction: s("instruction"),
    agentTask: s("task", "rewrite"),
    agentTarget: s("target", "draft"),
    agentField: s("field"),
    field: s("field", "any"),
    operator: s("operator", "contains"),
    value: s("value"),
    passTags: s("passTags"),
    failTags: s("failTags"),
    caseSensitive: b("caseSensitive", false),
    threshold: s("threshold", "60"),
    agentComponentId: s("agentComponentId"),
    extractImages: b("extractImages", true),
    extractVideos: b("extractVideos", true),
    preferDirectUrl: b("preferDirectUrl", true),
    reuseTelegramFiles: b("reuseTelegramFiles", true),
    scanArticlePage: b("scanArticlePage", true),
    failOnMissing: b("failOnMissing", false),
    maxDirectMb: s("maxDirectMb", "20"),
    mappings: formatMappings(c.mappings),
    replacements: formatReplacements(c.replacements),
    strategy: s("strategy", "merge"),
    assignments: formatAssignments(c.assignments),
    httpUrl: s("url"),
    httpMethod: s("method", "GET"),
    httpHeaders: formatHeaders(c.headers),
    httpBody: s("body"),
    httpPath: s("responsePath"),
    httpTarget: s("target", "http"),
    failOnStatus: b("failOnStatus", true),
    kind
  };
}

export function ComponentForm({ kind, initial, profiles, agents, busy, submitLabel, nameOnly, onSubmit }: {
  kind: NodeKind;
  initial?: { name: string; config: Cfg };
  profiles: AiProfile[];
  agents: GraphComponent[];
  busy: boolean;
  submitLabel: string;
  nameOnly?: boolean;
  onSubmit: (name: string, config: Cfg) => void;
}) {
  const [v, setV] = useState<Values>(() => initialValues(kind, initial, profiles));
  const set = (key: string, value: string | boolean) => setV((previous) => ({ ...previous, [key]: value }));
  const text = (key: string) => String(v[key] ?? "");
  const flag = (key: string) => Boolean(v[key]);

  function submit(event: FormEvent) {
    event.preventDefault();
    let config: Cfg = {};
    if (!nameOnly) {
      if (kind === "source") config = { sourceKind: text("sourceKind"), feedUrl: text("feedUrl"), pollIntervalMinutes: Number(text("interval")) };
      if (kind === "destination") config = { chatId: text("chatId") };
      if (kind === "ai_agent") {
        config = {
          profileId: text("profileId"),
          instruction: text("instruction"),
          task: text("agentTask"),
          target: text("agentTarget"),
          field: text("agentField")
        };
      }
      if (kind === "rule") config = { field: text("field"), operator: text("operator"), value: text("value"), caseSensitive: flag("caseSensitive") };
      if (kind === "jev") config = { instruction: text("instruction"), threshold: Number(text("threshold")), agentComponentId: text("agentComponentId") };
      if (kind === "rule" || kind === "jev") config = { ...config, passTags: text("passTags"), failTags: text("failTags") };
      if (kind === "media") {
        config = {
          extractImages: flag("extractImages"),
          extractVideos: flag("extractVideos"),
          preferDirectUrl: flag("preferDirectUrl"),
          reuseTelegramFiles: flag("reuseTelegramFiles"),
          scanArticlePage: flag("scanArticlePage"),
          failOnMissing: flag("failOnMissing"),
          maxDirectMb: Number(text("maxDirectMb"))
        };
      }
      if (kind === "transform") config = { mappings: parseMappings(text("mappings")), replacements: parseReplacements(text("replacements")) };
      if (kind === "merge") config = { strategy: text("strategy") };
      if (kind === "variable") config = { assignments: parseAssignments(text("assignments")) };
      if (kind === "http") {
        config = {
          url: text("httpUrl"),
          method: text("httpMethod"),
          headers: parseHeaders(text("httpHeaders")),
          body: text("httpBody"),
          responsePath: text("httpPath"),
          target: text("httpTarget"),
          failOnStatus: flag("failOnStatus")
        };
      }
    }
    onSubmit(text("name"), config);
  }

  return (
    <form className="ce-form" onSubmit={submit}>
      <label className="ce-field">
        <span className="ce-label">نام</span>
        <input className="ce-input" value={text("name")} onChange={(e) => set("name", e.target.value)} maxLength={100} required />
      </label>

      {!nameOnly && kind === "source" && (
        <SourceFields telegram={text("sourceKind") === "telegram"} onKind={(on) => set("sourceKind", on ? "telegram" : "rss")}
          url={text("feedUrl")} onUrl={(url) => set("feedUrl", url)}
          interval={text("interval")} onInterval={(value) => set("interval", value)} />
      )}

      {!nameOnly && kind === "destination" && (
        <label className="ce-field">
          <span className="ce-label">شناسه چت <small>@channel یا شناسه عددی</small></span>
          <input className="ce-input" dir="ltr" value={text("chatId")} onChange={(e) => set("chatId", e.target.value)} required />
        </label>
      )}

      {!nameOnly && kind === "ai_agent" && (
        <>
          <label className="ce-field">
            <span className="ce-label">پروفایل مدل</span>
            <select className="ce-select" value={text("profileId")} onChange={(e) => set("profileId", e.target.value)} required>
              {profiles.length === 0 && <option value="">پروفایلی تعریف نشده است</option>}
              {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} · {profile.model_id}</option>)}
            </select>
          </label>
          <div className="ce-grid-2">
            <label className="ce-field">
              <span className="ce-label">وظیفه</span>
              <select className="ce-select" value={text("agentTask")} onChange={(e) => set("agentTask", e.target.value)}>
                <option value="rewrite">بازنویسی با قوانین پرامپت پروژه</option>
                <option value="custom">فقط دستور همین عامل</option>
              </select>
            </label>
            <label className="ce-field">
              <span className="ce-label">محل نوشتن خروجی</span>
              <select className="ce-select" value={text("agentTarget")} onChange={(e) => set("agentTarget", e.target.value)}>
                <option value="draft">عنوان و متن خبر</option>
                <option value="field">یک فیلد دلخواه</option>
              </select>
            </label>
          </div>
          {text("agentTarget") === "field" && (
            <label className="ce-field">
              <span className="ce-label">نام فیلد <small>مثل analysis.summary</small></span>
              <input className="ce-input" dir="ltr" value={text("agentField")} onChange={(e) => set("agentField", e.target.value)} />
            </label>
          )}
          <label className="ce-field">
            <span className="ce-label">دستور اضافه <small>اختیاری؛ از قالب‌هایی مثل {"{{vars.tone}}"} پشتیبانی می‌کند</small></span>
            <textarea className="ce-textarea" dir="auto" rows={3} value={text("instruction")} onChange={(e) => set("instruction", e.target.value)} maxLength={1000} />
          </label>
        </>
      )}

      {!nameOnly && kind === "rule" && (
        <>
          <div className="ce-grid-2">
            <label className="ce-field">
              <span className="ce-label">بررسی روی</span>
              <select className="ce-select" value={text("field")} onChange={(e) => { set("field", e.target.value); if (e.target.value === "tags") set("operator", "contains"); }}>
                <option value="any">عنوان و متن</option>
                <option value="title">فقط عنوان</option>
                <option value="excerpt">فقط متن</option>
                <option value="tags">برچسب دقیق</option>
              </select>
            </label>
            <label className="ce-field">
              <span className="ce-label">شرط</span>
              <select className="ce-select" value={text("operator")} onChange={(e) => set("operator", e.target.value)}>
                <option value="contains">شامل باشد</option>
                <option value="not_contains">شامل نباشد</option>
                {text("field") !== "tags" && <option value="starts_with">شروع شود با</option>}
                {text("field") !== "tags" && <option value="regex">عبارت منظم</option>}
              </select>
            </label>
          </div>
          <label className="ce-field">
            <span className="ce-label">مقدار</span>
            <input className="ce-input" dir="auto" value={text("value")} onChange={(e) => set("value", e.target.value)} maxLength={300} required />
          </label>
          <label className="ce-check"><input type="checkbox" checked={flag("caseSensitive")} onChange={(e) => set("caseSensitive", e.target.checked)} />حساس به حروف بزرگ و کوچک</label>
        </>
      )}

      {!nameOnly && kind === "jev" && (
        <>
          <label className="ce-field">
            <span className="ce-label">دستور تصمیم‌گیری</span>
            <textarea className="ce-textarea" dir="auto" rows={4} value={text("instruction")} onChange={(e) => set("instruction", e.target.value)} maxLength={1500} required />
          </label>
          <div className="ce-grid-2">
            <label className="ce-field">
              <span className="ce-label">آستانه عبور <small>۰ تا ۱۰۰</small></span>
              <input className="ce-input" type="number" min={0} max={100} value={text("threshold")} onChange={(e) => set("threshold", e.target.value)} />
            </label>
            <label className="ce-field">
              <span className="ce-label">عامل AI <small>اختیاری</small></span>
              <select className="ce-select" value={text("agentComponentId")} onChange={(e) => set("agentComponentId", e.target.value)}>
                <option value="">پیش‌فرض پروژه</option>
                {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
              </select>
            </label>
          </div>
        </>
      )}

      {!nameOnly && (kind === "rule" || kind === "jev") && (
        <details open={Boolean(initial?.config.passTags || initial?.config.failTags)}>
          <summary className="ce-label">برچسب‌گذاری نتیجه</summary>
          <div className="ce-grid-2">
            {["passTags", "failTags"].map((key) => (
              <label className="ce-field" key={key}>
                <span className="ce-label">{key === "passTags" ? "در صورت عبور" : "در صورت رد"}</span>
                <input className="ce-input" dir="auto" value={text(key)} onChange={(e) => set(key, e.target.value)} placeholder={key === "passTags" ? "وارکرفت، آپدیت" : "نیازمند بررسی"} maxLength={240} />
              </label>
            ))}
          </div>
          <p className="ce-hint">با ویرگول جدا کن. می‌توانی در شرط بعدی یک برچسب را بررسی کنی. برچسب‌ها در متن کانال منتشر نمی‌شوند.</p>
        </details>
      )}

      {!nameOnly && kind === "media" && (
        <>
          <label className="ce-check"><input type="checkbox" checked={flag("extractImages")} onChange={(e) => set("extractImages", e.target.checked)} />تشخیص تصویر</label>
          <label className="ce-check"><input type="checkbox" checked={flag("extractVideos")} onChange={(e) => set("extractVideos", e.target.checked)} />تشخیص ویدیو</label>
          <label className="ce-check"><input type="checkbox" checked={flag("preferDirectUrl")} onChange={(e) => set("preferDirectUrl", e.target.checked)} />ارسال مستقیم URL به تلگرام در صورت امکان</label>
          <label className="ce-check"><input type="checkbox" checked={flag("reuseTelegramFiles")} onChange={(e) => set("reuseTelegramFiles", e.target.checked)} />استفاده‌ی مجدد از فایل‌های قبلاً ارسال‌شده در تلگرام</label>
          <label className="ce-check"><input type="checkbox" checked={flag("scanArticlePage")} onChange={(e) => set("scanArticlePage", e.target.checked)} />خواندن صفحهٔ مقاله برای پیدا کردن ویدیو و توییت</label>
          <label className="ce-check"><input type="checkbox" checked={flag("failOnMissing")} onChange={(e) => set("failOnMissing", e.target.checked)} />اگر دریافت ویدیو ناموفق بود کل اجرا شکست بخورد</label>
          <label className="ce-field">
            <span className="ce-label">سقف حجم ارسال مستقیم <small>مگابایت، حداکثر ۲۰</small></span>
            <input className="ce-input" type="number" min={1} max={20} value={text("maxDirectMb")} onChange={(e) => set("maxDirectMb", e.target.value)} />
          </label>
        </>
      )}

      {!nameOnly && kind === "transform" && (
        <>
          <label className="ce-field">
            <span className="ce-label">نگاشت فیلدها <small>هر خط: field = قالب</small></span>
            <textarea className="ce-textarea" dir="ltr" rows={4} value={text("mappings")} onChange={(e) => set("mappings", e.target.value)} placeholder={"title = {{item.title | trim}}\nbody = {{item.body | truncate:1500}}"} />
          </label>
          <label className="ce-field">
            <span className="ce-label">جایگزینی با عبارت منظم <small>هر خط: field | pattern | with</small></span>
            <textarea className="ce-textarea" dir="ltr" rows={3} value={text("replacements")} onChange={(e) => set("replacements", e.target.value)} placeholder="body | \s+ |  " />
          </label>
        </>
      )}

      {!nameOnly && kind === "merge" && (
        <label className="ce-field">
          <span className="ce-label">روش ترکیب</span>
          <select className="ce-select" value={text("strategy")} onChange={(e) => set("strategy", e.target.value)}>
            <option value="merge">ادغام فیلدها (آخرین مقدار برنده)</option>
            <option value="concat_body">الحاق متن‌ها</option>
            <option value="first">فقط اولین ورودی</option>
            <option value="last">فقط آخرین ورودی</option>
          </select>
        </label>
      )}

      {!nameOnly && kind === "variable" && (
        <label className="ce-field">
          <span className="ce-label">متغیرها <small>هر خط: name = قالب</small></span>
          <textarea className="ce-textarea" dir="ltr" rows={4} value={text("assignments")} onChange={(e) => set("assignments", e.target.value)} placeholder="tone = {{vars.tone | default:formal}}" required />
        </label>
      )}

      {!nameOnly && kind === "http" && (
        <>
          <div className="ce-grid-2">
            <label className="ce-field">
              <span className="ce-label">متد</span>
              <select className="ce-select" value={text("httpMethod")} onChange={(e) => set("httpMethod", e.target.value)}>
                <option value="GET">GET</option>
                <option value="POST">POST (JSON)</option>
              </select>
            </label>
            <label className="ce-field">
              <span className="ce-label">فیلد خروجی</span>
              <input className="ce-input" dir="ltr" value={text("httpTarget")} onChange={(e) => set("httpTarget", e.target.value)} />
            </label>
          </div>
          <label className="ce-field">
            <span className="ce-label">آدرس HTTPS</span>
            <input className="ce-input" dir="ltr" value={text("httpUrl")} onChange={(e) => set("httpUrl", e.target.value)} placeholder="https://api.example.com/check?q={{item.title}}" required />
          </label>
          <label className="ce-field">
            <span className="ce-label">هدرها <small>هر خط: Name: value؛ برای کلید از {"{{secrets.name}}"}</small></span>
            <textarea className="ce-textarea" dir="ltr" rows={2} value={text("httpHeaders")} onChange={(e) => set("httpHeaders", e.target.value)} />
          </label>
          {text("httpMethod") === "POST" && (
            <label className="ce-field">
              <span className="ce-label">بدنه JSON</span>
              <textarea className="ce-textarea" dir="ltr" rows={3} value={text("httpBody")} onChange={(e) => set("httpBody", e.target.value)} />
            </label>
          )}
          <label className="ce-field">
            <span className="ce-label">مسیر مقدار در پاسخ <small>اختیاری، مثل data.items[0].name</small></span>
            <input className="ce-input" dir="ltr" value={text("httpPath")} onChange={(e) => set("httpPath", e.target.value)} />
          </label>
          <label className="ce-check"><input type="checkbox" checked={flag("failOnStatus")} onChange={(e) => set("failOnStatus", e.target.checked)} />پاسخ غیر ۲xx خطا حساب شود</label>
        </>
      )}

      <div className="ce-actions">
        <button type="submit" className="ce-btn ce-btn-primary" disabled={busy}>
          {busy && <span className="ce-spin" />}
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

export function AddStepModal({ open, parentId, data, connection, projectId, busy, onClose, onAdd, onCreate }: {
  open: boolean;
  parentId: string | null;
  data: Snapshot;
  connection: GraphConnection;
  projectId: string;
  busy: boolean;
  onClose: () => void;
  onAdd: (componentId: string, branch: Branch) => Promise<void>;
  onCreate: (kind: NodeKind, name: string, config: Cfg) => Promise<string | null>;
}) {
  const parent = connection.nodes.find((node) => node.id === parentId) || null;
  const allowed: NodeKind[] = parent ? KIND_META[parent.kind].next : ["source"];
  const [kind, setKind] = useState<NodeKind | null>(allowed.length === 1 ? allowed[0] : null);
  const [creating, setCreating] = useState(false);
  const [branch, setBranch] = useState<Branch>("pass");
  const withBranch = Boolean(parent && (parent.kind === "rule" || parent.kind === "jev"));
  const used = new Set(connection.nodes.map((node) => node.component_id));
  const candidates = kind ? data.components.filter((component) => component.kind === kind) : [];
  const agents = data.components.filter((component) => component.kind === "ai_agent");

  async function create(name: string, config: Cfg) {
    if (!kind) return;
    const id = await onCreate(kind, name, config);
    if (id) await onAdd(id, branch);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={kind ? `افزودن ${KIND_META[kind].label}` : "افزودن مرحله"}
      description={parent ? `بعد از «${parent.name}»` : "شروع جریان"}
    >
      {withBranch && (
        <div className="ov-seg-row" style={{ marginBottom: 14 }}>
          <button type="button" className={`ce-btn ce-btn-sm${branch === "pass" ? " ce-btn-primary" : ""}`} onClick={() => setBranch("pass")}>شاخه‌ی عبور</button>
          <button type="button" className={`ce-btn ce-btn-sm${branch === "fail" ? " ce-btn-primary" : ""}`} onClick={() => setBranch("fail")}>شاخه‌ی رد</button>
        </div>
      )}

      {!kind && (
        <div className="ov-kinds">
          {allowed.map((item) => (
            <button type="button" key={item} className="ov-kind" onClick={() => setKind(item)}>
              <b><Icon name={KIND_META[item].icon} size={16} />{KIND_META[item].label}</b>
              <small>{KIND_META[item].tip}</small>
            </button>
          ))}
        </div>
      )}

      {kind && !creating && (
        <>
          <p className="ce-help">{KIND_META[kind].tip}</p>
          <div className="ov-picks">
            {candidates.length === 0 && <p className="ce-help">هنوز موردی از این نوع ثبت نشده است.</p>}
            {candidates.map((component) => {
              const inUse = used.has(component.id);
              return (
                <button
                  type="button"
                  key={component.id}
                  className="ov-pick"
                  disabled={inUse || busy}
                  onClick={() => void onAdd(component.id, branch)}
                >
                  <span>
                    <i className="ov-dot" data-status={component.health.status} />
                    {component.name}
                  </span>
                  <small>{inUse ? "در این Connection هست" : `در ${component.usage.toLocaleString("fa-IR")} Connection`}</small>
                </button>
              );
            })}
          </div>
          <div className="ce-actions">
            <button type="button" className="ce-btn ce-btn-primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={14} />
              ساخت {KIND_META[kind].label} جدید
            </button>
            {allowed.length > 1 && <button type="button" className="ce-btn ce-btn-ghost" onClick={() => setKind(null)}>تغییر نوع</button>}
          </div>
        </>
      )}

      {kind && creating && (
        <>
          {kind === "ai_agent" && data.profiles.length === 0 && (
            <p className="ce-help">
              هنوز پروفایل مدلی ثبت نشده است. ابتدا از بخش{" "}
              <a href={`/projects/${encodeURIComponent(projectId)}/models`} style={{ color: "var(--brand)" }}>هوش مصنوعی</a>{" "}
              یک پروفایل بساز.
            </p>
          )}
          <ComponentForm
            kind={kind}
            profiles={data.profiles}
            agents={agents}
            busy={busy}
            submitLabel="ساخت و افزودن"
            onSubmit={(name, config) => void create(name, config)}
          />
          <div className="ce-actions" style={{ marginTop: 10 }}>
            <button type="button" className="ce-btn ce-btn-ghost" onClick={() => setCreating(false)}>بازگشت به موارد موجود</button>
          </div>
        </>
      )}
    </Modal>
  );
}
