"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";
import { Gate, Shell, Toast } from "@/components/ui";
import { apiFetch } from "@/lib/client-api";
import { useTelegram } from "@/lib/use-telegram";

type SourceRow = { telegram?: boolean; id: string; name: string; url: string; interval: string };
type DestRow = { id: string; name: string; chatId: string };
type MemberRow = { id: string; userId: string; name: string; role: string };
type StepState = { label: string; state: "wait" | "run" | "ok" | "err"; error?: string };

const KINDS = [
  { value: "mixed", label: "اخبار ترکیبی" },
  { value: "gaming", label: "اخبار بازی" },
  { value: "technology", label: "اخبار تکنولوژی" },
  { value: "news", label: "فرایند خبری دیگر" }
];

const ICONS = [
  { value: "newspaper", label: "اخبار" },
  { value: "gamepad-2", label: "بازی" },
  { value: "cpu", label: "تکنولوژی" },
  { value: "radio", label: "رسانه" },
  { value: "globe", label: "عمومی" },
  { value: "workflow", label: "اتوماسیون" }
];

const PROVIDERS = [
  { id: "gemini", label: "Google Gemini", model: "gemini-3.1-flash-lite" },
  { id: "openai", label: "OpenAI", model: "gpt-4o-mini" },
  { id: "anthropic", label: "Anthropic Claude", model: "claude-sonnet-5-5" },
  { id: "openai_compatible", label: "OpenAI-Compatible", model: "" }
];

const ROLES = [
  { id: "administrator", label: "مدیر پروژه" },
  { id: "editor", label: "ویراستار" },
  { id: "approver", label: "تأییدکننده" },
  { id: "operator", label: "اپراتور" },
  { id: "viewer", label: "بیننده" }
];

const fa = (value: number) => value.toLocaleString("fa-IR");
const newId = () => crypto.randomUUID();

function Section({ n, title, hint, summary, optional, open, onToggle, children }: {
  n: number;
  title: string;
  hint: string;
  summary?: string;
  optional?: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="np-sec" data-open={open ? "true" : undefined}>
      <button type="button" className="np-sec-head" onClick={onToggle} aria-expanded={open}>
        <span className="np-num">{fa(n)}</span>
        <span className="np-sec-title"><b>{title}</b><small>{hint}</small></span>
        {summary && <span className="np-sum">{summary}</span>}
        {optional && !summary && <span className="np-opt">اختیاری</span>}
        <Icon name="down" size={16} />
      </button>
      <div className="np-body">
        <div className="np-inner">
          <div className="np-pad">{children}</div>
        </div>
      </div>
    </section>
  );
}

export function NewProjectClient() {
  const router = useRouter();
  const { initData, status: telegramStatus } = useTelegram();
  const [open, setOpen] = useState<Record<string, boolean>>({ identity: true });
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState("mixed");
  const [icon, setIcon] = useState("newspaper");
  const [logo, setLogo] = useState("");
  const [showLogo, setShowLogo] = useState(false);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [aiProvider, setAiProvider] = useState("gemini");
  const [aiKey, setAiKey] = useState("");
  const [aiModel, setAiModel] = useState("gemini-3.1-flash-lite");
  const [aiBase, setAiBase] = useState("");
  const [dests, setDests] = useState<DestRow[]>([]);
  const [review, setReview] = useState("");
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [activate, setActivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<StepState[]>([]);
  const [createdId, setCreatedId] = useState("");
  const [toast, setToast] = useState("");

  const toggle = (key: string) => setOpen((current) => ({ ...current, [key]: !current[key] }));
  const patchList = <T extends { id: string }>(setter: (fn: (list: T[]) => T[]) => void, id: string, patch: Partial<T>) =>
    setter((list) => list.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const dropFrom = <T extends { id: string }>(setter: (fn: (list: T[]) => T[]) => void, id: string) =>
    setter((list) => list.filter((row) => row.id !== id));

  const validSources = sources.filter((row) => row.name.trim() && row.url.trim());
  const validDests = dests.filter((row) => row.name.trim() && row.chatId.trim());
  const validMembers = members.filter((row) => row.userId.trim());
  const useAi = Boolean(aiKey.trim() && aiModel.trim());
  const canSubmit = name.trim().length >= 2 && !busy;

  async function create() {
    if (!canSubmit) return;
    setBusy(true);
    setCreatedId("");
    let projectId = "";
    const call = <T,>(url: string, method: "POST" | "PATCH", body: unknown) =>
      apiFetch<T>(url, { method, initData, projectId, body });

    const plan: Array<{ label: string; run: () => Promise<void> }> = [
      {
        label: "ساخت پروژه",
        run: async () => {
          const result = await call<{ project: { id: string } }>("/api/workspace/projects", "POST", {
            name: name.trim(), description: description.trim(), kind, icon
          });
          projectId = result.project.id;
        }
      }
    ];

    if (logo.trim()) {
      plan.push({
        label: "ثبت لوگو",
        run: async () => { await call(`/api/workspace/projects/${projectId}`, "PATCH", { logoUrl: logo.trim() }); }
      });
    }
    validSources.forEach((row) => plan.push({
      label: `منبع «${row.name.trim()}»`,
      run: async () => {
        await call("/api/desk/sources", "POST", {
          kind: row.telegram ? "telegram" : "rss", name: row.name.trim(), feedUrl: row.url.trim(), pollIntervalMinutes: Number(row.interval) || 10, retentionDays: null
        });
      }
    }));
    if (useAi) {
      plan.push({
        label: "اتصال و پروفایل هوش مصنوعی",
        run: async () => {
          const provider = PROVIDERS.find((item) => item.id === aiProvider);
          const connection = await call<{ connectionId: string }>("/api/desk/models", "POST", {
            action: "save_connection",
            name: provider?.label || "AI",
            provider: aiProvider,
            apiKey: aiKey.trim(),
            baseUrl: aiProvider === "openai_compatible" ? aiBase.trim() : null,
            enabled: true,
            dailyRequestLimit: null,
            dailyTokenLimit: null
          });
          await call("/api/desk/models", "POST", {
            action: "save_profile",
            name: "پروفایل پیش‌فرض",
            connectionId: connection.connectionId,
            modelId: aiModel.trim(),
            temperature: 0.2,
            maxOutputTokens: 700,
            timeoutSeconds: 7,
            priority: 100,
            enabled: true
          });
        }
      });
    }
    validDests.forEach((row, index) => plan.push({
      label: `مقصد «${row.name.trim()}»`,
      run: async () => {
        await call(`/api/projects/${projectId}/control`, "POST", {
          action: "save_destination",
          name: row.name.trim(),
          chatId: row.chatId.trim(),
          enabled: true,
          isDefault: index === 0,
          hourlyLimit: null,
          dailyLimit: null,
          minGapMinutes: 0,
          windowStartHour: 0,
          windowEndHour: 24,
          timezone: "Asia/Tehran",
          allowedDays: [0, 1, 2, 3, 4, 5, 6]
        });
      }
    }));
    if (review.trim()) {
      plan.push({
        label: "چت بازبینی",
        run: async () => { await call(`/api/projects/${projectId}/control`, "POST", { action: "set_review_chat", reviewChatId: review.trim() }); }
      });
    }
    validMembers.forEach((row) => plan.push({
      label: `عضو ${row.userId.trim()}`,
      run: async () => {
        await call(`/api/workspace/projects/${projectId}/members`, "POST", {
          telegramUserId: Number(row.userId), displayName: row.name.trim(), role: row.role, enabled: true
        });
      }
    }));
    if (activate) {
      plan.push({
        label: "فعال‌سازی پروژه",
        run: async () => { await call(`/api/workspace/projects/${projectId}`, "PATCH", { status: "active" }); }
      });
    }

    setSteps(plan.map((item) => ({ label: item.label, state: "wait" })));
    const patch = (index: number, value: Partial<StepState>) =>
      setSteps((current) => current.map((item, position) => (position === index ? { ...item, ...value } : item)));

    let failed = 0;
    for (let index = 0; index < plan.length; index += 1) {
      patch(index, { state: "run" });
      try {
        await plan[index].run();
        patch(index, { state: "ok" });
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : "خطای نامشخص.";
        patch(index, { state: "err", error: message });
        failed += 1;
        if (index === 0) {
          setToast(message);
          setBusy(false);
          return;
        }
      }
    }

    setBusy(false);
    if (failed === 0) router.push(`/projects/${projectId}`);
    else setCreatedId(projectId);
  }

  if (telegramStatus === "outside") return <Gate />;

  return (
    <Shell title="پروژه جدید" busy={busy}>
      <div className="np">
        <div className="np-title">
          <h1>ساخت پروژه جدید</h1>
          <p>فقط نام پروژه لازم است. بقیه‌ی بخش‌ها را هر زمان خواستی همین‌جا یا بعداً از داخل پروژه تنظیم کن.</p>
        </div>

        <Section n={1} title="هویت پروژه" hint="نام، توضیح، نوع فرایند و نشان" open={Boolean(open.identity)} onToggle={() => toggle("identity")} summary={name.trim() || undefined}>
          <label className="ce-field">
            <span className="ce-label">نام پروژه</span>
            <input className="ce-input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="مثلاً Gaming News" />
          </label>
          <label className="ce-field">
            <span className="ce-label">توضیحات <small>اختیاری</small></span>
            <textarea className="ce-textarea" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} />
          </label>
          <label className="ce-field">
            <span className="ce-label">نوع فرایند</span>
            <select className="ce-select" value={kind} onChange={(event) => setKind(event.target.value)}>
              {KINDS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <div className="ce-field">
            <span className="ce-label">نشان</span>
            <div className="np-picks">
              {ICONS.map((item) => (
                <button type="button" key={item.value} className="np-pick" aria-pressed={icon === item.value} onClick={() => setIcon(item.value)}>{item.label}</button>
              ))}
            </div>
          </div>
          {showLogo ? (
            <label className="ce-field">
              <span className="ce-label">آدرس لوگو <small>HTTPS</small></span>
              <input className="ce-input" dir="ltr" value={logo} onChange={(event) => setLogo(event.target.value)} placeholder="https://example.com/logo.png" />
            </label>
          ) : (
            <div><button type="button" className="ce-btn ce-btn-sm" onClick={() => setShowLogo(true)}><Icon name="image" size={14} />افزودن لوگو</button></div>
          )}
        </Section>

        <Section n={2} title="منابع خبری" hint="فید RSS یا Atom و کانال تلگرام با بات مدیر" optional open={Boolean(open.sources)} onToggle={() => toggle("sources")} summary={validSources.length ? `${fa(validSources.length)} منبع` : undefined}>
          {sources.map((row) => (
            <div className="np-row" data-kind="source" key={row.id}>
              <input className="ce-input" placeholder="نام منبع" value={row.name} onChange={(event) => patchList(setSources, row.id, { name: event.target.value })} />
              <input className="ce-input" dir="ltr" placeholder={row.telegram ? "@channel / -1001234567890" : "https://example.com/feed.xml"} value={row.url} onChange={(event) => patchList(setSources, row.id, { url: event.target.value })} />
              {row.telegram ? <span className="ce-sub">تلگرام</span> : <input className="ce-input" type="number" min={1} max={10080} aria-label="فاصله بررسی (دقیقه)" value={row.interval} onChange={(event) => patchList(setSources, row.id, { interval: event.target.value })} />}
              <button type="button" className="ce-icon-btn" aria-label="حذف" onClick={() => dropFrom(setSources, row.id)}><Icon name="trash" size={15} /></button>
            </div>
          ))}
          <div className="ce-actions">
            {[false, true].map((telegram) => <button key={String(telegram)} type="button" className="ce-btn ce-btn-sm"
              onClick={() => setSources((list) => [...list, { id: newId(), telegram, name: "", url: "", interval: "10" }])}>
              <Icon name="plus" size={14} />{telegram ? "کانال تلگرام" : "فید RSS / Atom"}
            </button>)}
          </div>
          {sources.some((row) => row.telegram) && <p className="ce-help">خودت و بات میز خبر باید در کانال دسترسی مدیریت داشته باشید. پس از ساخت، کانکشن مربوط به منبع را منتشر کن.</p>}
        </Section>

        <Section n={3} title="هوش مصنوعی" hint="یک اتصال و پروفایل پیش‌فرض برای ساخت پیش‌نویس" optional open={Boolean(open.ai)} onToggle={() => toggle("ai")} summary={useAi ? "تنظیم شد" : undefined}>
          <label className="ce-field">
            <span className="ce-label">ارائه‌دهنده</span>
            <select
              className="ce-select"
              value={aiProvider}
              onChange={(event) => {
                setAiProvider(event.target.value);
                setAiModel(PROVIDERS.find((item) => item.id === event.target.value)?.model || "");
              }}
            >
              {PROVIDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          {aiProvider === "openai_compatible" && (
            <label className="ce-field">
              <span className="ce-label">Base URL</span>
              <input className="ce-input" dir="ltr" value={aiBase} onChange={(event) => setAiBase(event.target.value)} placeholder="https://api.example.com/v1" />
            </label>
          )}
          <label className="ce-field">
            <span className="ce-label">API Key</span>
            <input className="ce-input" dir="ltr" type="password" autoComplete="new-password" value={aiKey} onChange={(event) => setAiKey(event.target.value)} />
          </label>
          <label className="ce-field">
            <span className="ce-label">Model ID</span>
            <input className="ce-input" dir="ltr" value={aiModel} onChange={(event) => setAiModel(event.target.value)} />
          </label>
        </Section>

        <Section n={4} title="مقصدهای انتشار" hint="کانال یا چت تلگرام؛ اولین مقصد پیش‌فرض می‌شود" optional open={Boolean(open.dests)} onToggle={() => toggle("dests")} summary={validDests.length ? `${fa(validDests.length)} مقصد` : undefined}>
          {dests.map((row) => (
            <div className="np-row" data-kind="dest" key={row.id}>
              <input className="ce-input" placeholder="نام مقصد" value={row.name} onChange={(event) => patchList(setDests, row.id, { name: event.target.value })} />
              <input className="ce-input" dir="ltr" placeholder="@channel یا شناسه عددی" value={row.chatId} onChange={(event) => patchList(setDests, row.id, { chatId: event.target.value })} />
              <button type="button" className="ce-icon-btn" aria-label="حذف" onClick={() => dropFrom(setDests, row.id)}><Icon name="trash" size={15} /></button>
            </div>
          ))}
          <div><button type="button" className="ce-btn ce-btn-sm" onClick={() => setDests((list) => [...list, { id: newId(), name: "", chatId: "" }])}><Icon name="plus" size={14} />افزودن مقصد</button></div>
        </Section>

        <Section n={5} title="چت بازبینی" hint="پیش‌نویس‌ها برای تأیید به این چت می‌روند" optional open={Boolean(open.review)} onToggle={() => toggle("review")} summary={review.trim() ? "تنظیم شد" : undefined}>
          <label className="ce-field">
            <span className="ce-label">شناسه چت <small>ربات باید عضو باشد</small></span>
            <input className="ce-input" dir="ltr" value={review} onChange={(event) => setReview(event.target.value)} placeholder="-1001234567890 یا @username" />
          </label>
        </Section>

        <Section n={6} title="اعضا و دسترسی‌ها" hint="همکاران این پروژه با شناسه‌ی عددی تلگرام" optional open={Boolean(open.members)} onToggle={() => toggle("members")} summary={validMembers.length ? `${fa(validMembers.length)} عضو` : undefined}>
          {members.map((row) => (
            <div className="np-row" data-kind="member" key={row.id}>
              <input className="ce-input" dir="ltr" inputMode="numeric" placeholder="شناسه عددی" value={row.userId} onChange={(event) => patchList(setMembers, row.id, { userId: event.target.value })} />
              <input className="ce-input" placeholder="نام نمایشی" value={row.name} onChange={(event) => patchList(setMembers, row.id, { name: event.target.value })} />
              <select className="ce-select" value={row.role} onChange={(event) => patchList(setMembers, row.id, { role: event.target.value })}>
                {ROLES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
              <button type="button" className="ce-icon-btn" aria-label="حذف" onClick={() => dropFrom(setMembers, row.id)}><Icon name="trash" size={15} /></button>
            </div>
          ))}
          <div><button type="button" className="ce-btn ce-btn-sm" onClick={() => setMembers((list) => [...list, { id: newId(), userId: "", name: "", role: "editor" }])}><Icon name="plus" size={14} />افزودن عضو</button></div>
        </Section>

        {steps.length > 0 && (
          <div className="np-steps" aria-live="polite">
            {steps.map((step, index) => (
              <div className="np-step" data-state={step.state} key={`${step.label}-${index}`}>
                <i />
                <span>{step.label}</span>
                {step.error && <small>{step.error}</small>}
              </div>
            ))}
          </div>
        )}

        <div className="np-bar">
          <label className="ce-check np-activate">
            <input type="checkbox" checked={activate} onChange={(event) => setActivate(event.target.checked)} disabled={busy} />
            پس از ساخت فعال شود
          </label>
          <div className="ce-actions">
            {createdId && <button type="button" className="ce-btn" onClick={() => router.push(`/projects/${createdId}`)}>ورود به پروژه</button>}
            <button type="button" className="ce-btn ce-btn-primary ce-btn-lg" disabled={!canSubmit || Boolean(createdId)} onClick={() => void create()}>
              {busy && <span className="ce-spin" />}
              ساخت پروژه
            </button>
          </div>
        </div>
      </div>
      {toast && <Toast tone="error" message={toast} onClose={() => setToast("")} />}
    </Shell>
  );
}
