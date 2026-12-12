"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Alert, Badge, Card, Empty, Field, Gate, Modal, Shell, Skeleton, Switch, Toast, useConfirm } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { fa } from "@/lib/format";
import { useTelegram } from "@/lib/use-telegram";

type Tier = "core" | "library" | "project";
type Rule = {
  id: string;
  scope: "global" | "project";
  tier: Tier;
  name: string;
  description: string;
  content: string;
  auto_attach: boolean;
  linked: boolean;
  link_enabled: boolean;
  priority: number;
  source_ids: string[];
};
type Source = { id: string; name: string };
type Snapshot = {
  ok?: boolean;
  error?: string;
  rules: Rule[];
  sources: Source[];
  settings: { requireAi: boolean };
  canManage: boolean;
};
type RuleForm = { id: string; name: string; description: string; content: string; priority: string; sourceIds: string[] };
type LinkForm = { id: string; name: string; priority: string; sourceIds: string[] };
type CallResult = {
  ok?: boolean;
  error?: string;
  ruleId?: string;
  prompt?: string;
  title?: string;
  summary?: string;
  provider?: string;
  model?: string;
};

const TIER_LABELS: Record<Tier, string> = { core: "اصلی", library: "کتابخانه", project: "اختصاصی" };
const TIER_TONES: Record<Tier, Tone> = { core: "info", library: "neutral", project: "warn" };
const emptyRule: RuleForm = { id: "", name: "", description: "", content: "", priority: "", sourceIds: [] };
const emptyLink: LinkForm = { id: "", name: "", priority: "", sourceIds: [] };

function toggleId(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export function PromptRulesClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const { ask, dialog } = useConfirm();
  const [data, setData] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [ruleOpen, setRuleOpen] = useState(false);
  const [rule, setRule] = useState<RuleForm>(emptyRule);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState<LinkForm>(emptyLink);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const [sampleTitle, setSampleTitle] = useState("");
  const [sampleExcerpt, setSampleExcerpt] = useState("");
  const [sampleSource, setSampleSource] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [testText, setTestText] = useState("");
  const [pendingEdit, setPendingEdit] = useState("");

  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/prompt-rules`;
  const headers = useMemo(() => ({
    "content-type": "application/json",
    "x-telegram-init-data": initData,
    "x-project-id": projectId
  }), [initData, projectId]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true);
    try {
      const response = await fetch(endpoint, { cache: "no-store", headers: { "x-telegram-init-data": initData, "x-project-id": projectId } });
      const result = await response.json() as Snapshot;
      if (!response.ok || !result.ok) throw new Error(result.error || "قوانین پرامپت بارگذاری نشد.");
      setData(result);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [endpoint, initData, projectId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!pendingEdit || !data) return;
    const target = data.rules.find((item) => item.id === pendingEdit);
    if (!target) return;
    setPendingEdit("");
    setRule({
      id: target.id,
      name: target.name,
      description: target.description,
      content: target.content,
      priority: String(target.priority),
      sourceIds: target.source_ids
    });
    setRuleOpen(true);
  }, [pendingEdit, data]);

  async function call(action: string, values: Record<string, unknown> = {}): Promise<CallResult | null> {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ action, ...values }) });
      const result = await response.json() as CallResult;
      if (!response.ok || !result.ok) throw new Error(result.error || "عملیات انجام نشد.");
      return result;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "خطای نامشخص.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  const sourceName = (id: string) => data?.sources.find((source) => source.id === id)?.name || id;

  function closeRule() {
    setRuleOpen(false);
    setRule(emptyRule);
  }

  function closeLink() {
    setLinkOpen(false);
    setLink(emptyLink);
  }

  function editRule(item: Rule) {
    setRule({ id: item.id, name: item.name, description: item.description, content: item.content, priority: String(item.priority), sourceIds: item.source_ids });
    setRuleOpen(true);
  }

  function editLink(item: Rule) {
    setLink({ id: item.id, name: item.name, priority: String(item.priority), sourceIds: item.source_ids });
    setLinkOpen(true);
  }

  async function saveRule(event: FormEvent) {
    event.preventDefault();
    const result = await call("save_rule", {
      ruleId: rule.id || undefined,
      name: rule.name,
      description: rule.description,
      content: rule.content,
      priority: rule.priority ? Number(rule.priority) : null,
      sourceIds: rule.sourceIds
    });
    if (!result) return;
    closeRule();
    setNotice("قانون اختصاصی ذخیره شد.");
    await load();
  }

  async function saveLink(event: FormEvent) {
    event.preventDefault();
    const result = await call("update_link", {
      ruleId: link.id,
      priority: link.priority ? Number(link.priority) : null,
      sourceIds: link.sourceIds
    });
    if (!result) return;
    closeLink();
    setNotice("تنظیمات قانون برای این پروژه ذخیره شد.");
    await load();
  }

  async function forkRule(item: Rule) {
    const confirmed = await ask({
      title: `نسخه‌ی اختصاصی «${item.name}» ساخته شود؟`,
      description: "یک کپی قابل ویرایش فقط برای همین پروژه ساخته می‌شود. قانون اصلی برای این پروژه خاموش یا برداشته می‌شود و پروژه‌های دیگر تغییری نمی‌کنند.",
      confirmLabel: "ساخت نسخه‌ی اختصاصی"
    });
    if (!confirmed) return;
    const result = await call("fork_rule", { ruleId: item.id });
    if (!result) return;
    if (result.ruleId) setPendingEdit(result.ruleId);
    setNotice("نسخه‌ی اختصاصی ساخته شد.");
    await load();
  }

  async function toggleRule(item: Rule, enabled: boolean) {
    if (await call("toggle", { ruleId: item.id, enabled })) await load();
  }

  async function attachRule(item: Rule) {
    if (!(await call("attach", { ruleId: item.id }))) return;
    setNotice("قانون به این پروژه اضافه شد.");
    await load();
  }

  async function detachRule(item: Rule) {
    const confirmed = await ask({
      title: `قانون «${item.name}» از این پروژه برداشته شود؟`,
      description: "خود قانون در کتابخانه می‌ماند و در پروژه‌های دیگر تغییری نمی‌کند.",
      confirmLabel: "برداشتن",
      danger: true
    });
    if (!confirmed) return;
    if (!(await call("detach", { ruleId: item.id }))) return;
    setNotice("قانون از پروژه برداشته شد.");
    await load();
  }

  async function removeRule(item: Rule) {
    const confirmed = await ask({
      title: `قانون «${item.name}» حذف شود؟`,
      description: "این قانون اختصاصی برای همیشه حذف می‌شود.",
      confirmLabel: "حذف قانون",
      danger: true
    });
    if (!confirmed) return;
    if (!(await call("delete_rule", { ruleId: item.id }))) return;
    setNotice("قانون حذف شد.");
    await load();
  }

  async function toggleRequireAi(value: boolean) {
    if (!(await call("set_require_ai", { value }))) return;
    setNotice("تنظیم محافظ انتشار ذخیره شد.");
    await load();
  }

  async function runPreview() {
    setPreviewText("");
    const result = await call("preview", { sampleTitle, sampleExcerpt, sourceId: sampleSource || undefined });
    if (result?.prompt) setPreviewText(result.prompt);
  }

  async function runTest() {
    setTestText("");
    const result = await call("test", { sampleTitle, sampleExcerpt, sourceId: sampleSource || undefined });
    if (result?.title) setTestText(`${result.provider} · ${result.model}\n\n${result.title}\n\n${result.summary}`);
  }

  if (telegramStatus === "outside") return <Gate />;

  const applied = data?.rules.filter((item) => item.tier !== "library" || item.linked) ?? [];
  const library = data?.rules.filter((item) => item.tier === "library" && !item.linked) ?? [];

  return (
    <Shell title="قوانین پرامپت" busy={loading || busy}>
      <div className="ce-page">
        <div className="ce-page-head">
          <div>
            <h1>قوانین پرامپت</h1>
            <p>دستورهایی که هنگام ساخت پیش‌نویس خبر در این پروژه به پرامپت اضافه می‌شوند.</p>
          </div>
          {data?.canManage && (
            <div className="ce-page-actions">
              <button type="button" className="ce-btn" onClick={() => setTestOpen(true)}>
                <Icon name="spark" size={14} />
                پیش‌نمایش و تست
              </button>
              <button type="button" className="ce-btn ce-btn-primary" onClick={() => setRuleOpen(true)}>
                <Icon name="plus" size={14} />
                قانون اختصاصی
              </button>
            </div>
          )}
        </div>

        {!data && error && !loading && <Alert>{error}</Alert>}
        {loading && !data && <Card flush><Skeleton rows={4} /></Card>}

        {data && (
          <>
            <Card title="قوانین اعمال‌شده" description="ترتیب اجرا: اصلی، کتابخانه‌ای، اختصاصی؛ داخل هر گروه بر اساس اولویت." flush>
              {applied.length === 0 ? (
                <Empty title="هیچ قانونی روی این پروژه اعمال نمی‌شود" icon="spark">پرامپت فقط شامل اسکلت امنیتی و قالب خروجی خواهد بود.</Empty>
              ) : (
                <div className="ce-items">
                  {applied.map((item) => (
                    <article key={item.id} className="ce-item is-stack">
                      <div className="ce-item-top">
                        <div className="ce-ident">
                          <i className="ce-dot" data-tone={item.link_enabled ? "ok" : "neutral"} />
                          <div>
                            <strong>{item.name}<Badge tone={TIER_TONES[item.tier]}>{TIER_LABELS[item.tier]}</Badge></strong>
                            {item.description && <span className="ce-sub">{item.description}</span>}
                          </div>
                        </div>
                        <Switch
                          checked={item.link_enabled}
                          disabled={busy || !data.canManage}
                          onChange={(value) => void toggleRule(item, value)}
                          ariaLabel={`فعال بودن ${item.name}`}
                        />
                      </div>
                      <div className="ce-meta">
                        <span>اولویت {fa(item.priority)}</span>
                        <span>منابع: {item.source_ids.length ? item.source_ids.map(sourceName).join("، ") : "همه"}</span>
                      </div>
                      {expanded === item.id && item.content && <pre className="ce-code" dir="auto">{item.content}</pre>}
                      <div className="ce-actions">
                        {item.content && (
                          <button type="button" className="ce-btn ce-btn-sm" onClick={() => setExpanded(expanded === item.id ? null : item.id)}>
                            {expanded === item.id ? "پنهان کردن متن" : "نمایش متن"}
                          </button>
                        )}
                        {data.canManage && item.scope === "project" && (
                          <>
                            <button type="button" className="ce-btn ce-btn-sm" onClick={() => editRule(item)}>
                              <Icon name="edit" size={13} />
                              ویرایش
                            </button>
                            <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void removeRule(item)}>
                              <Icon name="trash" size={13} />
                              حذف
                            </button>
                          </>
                        )}
                        {data.canManage && item.scope === "global" && (
                          <>
                            <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void forkRule(item)}>
                              <Icon name="edit" size={13} />
                              ساخت نسخه‌ی اختصاصی
                            </button>
                            <button type="button" className="ce-btn ce-btn-sm" onClick={() => editLink(item)}>
                              <Icon name="sliders" size={13} />
                              اولویت و منبع
                            </button>
                            {item.tier === "library" && (
                              <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={busy} onClick={() => void detachRule(item)}>
                                برداشتن از پروژه
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </Card>

            <Card title="کتابخانه‌ی قوانین" description="قوانین عمومی که هنوز به این پروژه وصل نشده‌اند." flush>
              {library.length === 0 ? (
                <Empty title="قانون کتابخانه‌ای دیگری برای اضافه‌کردن وجود ندارد" icon="layers" />
              ) : (
                <div className="ce-items">
                  {library.map((item) => (
                    <article key={item.id} className="ce-item is-stack">
                      <div className="ce-item-top">
                        <div className="ce-ident">
                          <i className="ce-dot" data-tone="neutral" />
                          <div>
                            <strong>{item.name}<Badge tone={TIER_TONES[item.tier]}>{TIER_LABELS[item.tier]}</Badge></strong>
                            {item.description && <span className="ce-sub">{item.description}</span>}
                          </div>
                        </div>
                        {data.canManage && (
                          <div className="ce-actions">
                            <button type="button" className="ce-btn ce-btn-sm" disabled={busy} onClick={() => void forkRule(item)}>
                              <Icon name="edit" size={13} />
                              نسخه‌ی اختصاصی
                            </button>
                            <button type="button" className="ce-btn ce-btn-sm ce-btn-primary" disabled={busy} onClick={() => void attachRule(item)}>
                              <Icon name="plus" size={13} />
                              افزودن به پروژه
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </Card>

            <Card title="محافظ انتشار" description="اگر AI در دسترس نباشد یا خطا بدهد، متن خام منبع منتشر یا ارسال نمی‌شود و خبر در وضعیت خطای پردازش می‌ماند و با تأخیر دوباره تلاش می‌شود.">
              <Switch
                checked={data.settings.requireAi}
                disabled={busy || !data.canManage}
                onChange={(value) => void toggleRequireAi(value)}
                label="فقط پیش‌نویس ساخته‌شده با AI پردازش شود"
              />
            </Card>
          </>
        )}
      </div>

      <Modal
        open={ruleOpen}
        onClose={closeRule}
        onSubmit={saveRule}
        size="lg"
        title={rule.id ? "ویرایش قانون اختصاصی" : "قانون اختصاصی جدید"}
        description="این قانون فقط در همین پروژه اعمال می‌شود."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={closeRule}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy}>
              {busy && <span className="ce-spin" />}
              ذخیره قانون
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="نام قانون">
            <input className="ce-input" value={rule.name} onChange={(event) => setRule({ ...rule, name: event.target.value })} maxLength={100} required />
          </Field>
          <Field label="توضیح کوتاه">
            <input className="ce-input" value={rule.description} onChange={(event) => setRule({ ...rule, description: event.target.value })} maxLength={300} />
          </Field>
          <Field label="متن دستور">
            <textarea className="ce-textarea" dir="auto" rows={8} value={rule.content} onChange={(event) => setRule({ ...rule, content: event.target.value })} maxLength={4000} required />
            <span className="ce-help">متغیرها: <bdi dir="ltr">{"{{project_name}}"}</bdi> و <bdi dir="ltr">{"{{source_name}}"}</bdi></span>
          </Field>
          <Field label="اولویت" hint="خالی = ۱۰۰؛ عدد کمتر یعنی زودتر">
            <input className="ce-input" type="number" min={1} max={1000} value={rule.priority} onChange={(event) => setRule({ ...rule, priority: event.target.value })} />
          </Field>
          {data && data.sources.length > 0 && (
            <div className="ce-field">
              <span className="ce-label">محدود به منبع <small>بدون انتخاب = همه‌ی منابع</small></span>
              <div className="ce-checklist">
                {data.sources.map((source) => (
                  <label key={source.id} className="ce-check">
                    <input type="checkbox" checked={rule.sourceIds.includes(source.id)} onChange={() => setRule({ ...rule, sourceIds: toggleId(rule.sourceIds, source.id) })} />
                    {source.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={linkOpen}
        onClose={closeLink}
        onSubmit={saveLink}
        title={`تنظیم «${link.name}»`}
        description="این تنظیم‌ها فقط برای همین پروژه اعمال می‌شوند و روی پروژه‌های دیگر اثری ندارند."
        footer={
          <>
            <button type="button" className="ce-btn" onClick={closeLink}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-primary" disabled={busy}>
              {busy && <span className="ce-spin" />}
              ذخیره
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="اولویت در این پروژه" hint="خالی = اولویت پیش‌فرض خود قانون">
            <input className="ce-input" type="number" min={1} max={1000} value={link.priority} onChange={(event) => setLink({ ...link, priority: event.target.value })} />
          </Field>
          {data && data.sources.length > 0 && (
            <div className="ce-field">
              <span className="ce-label">محدود به منبع <small>بدون انتخاب = همه‌ی منابع</small></span>
              <div className="ce-checklist">
                {data.sources.map((source) => (
                  <label key={source.id} className="ce-check">
                    <input type="checkbox" checked={link.sourceIds.includes(source.id)} onChange={() => setLink({ ...link, sourceIds: toggleId(link.sourceIds, source.id) })} />
                    {source.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={testOpen}
        onClose={() => setTestOpen(false)}
        size="lg"
        title="پیش‌نمایش و تست"
        description="پرامپت نهایی را ببین یا با یک نمونه خبر، خروجی واقعی AI را تست کن. تست از سهمیه مصرف می‌کند."
        footer={<button type="button" className="ce-btn" onClick={() => setTestOpen(false)}>بستن</button>}
      >
        <div className="ce-form">
          <Field label="عنوان نمونه">
            <input className="ce-input" dir="auto" value={sampleTitle} onChange={(event) => setSampleTitle(event.target.value)} maxLength={300} placeholder="خالی = نمونه‌ی پیش‌فرض انگلیسی" />
          </Field>
          <Field label="متن نمونه">
            <textarea className="ce-textarea" dir="auto" rows={3} value={sampleExcerpt} onChange={(event) => setSampleExcerpt(event.target.value)} maxLength={2500} />
          </Field>
          {data && data.sources.length > 0 && (
            <Field label="منبع نمونه" hint="برای قوانینی که به منبع خاصی محدود شده‌اند">
              <select className="ce-select" value={sampleSource} onChange={(event) => setSampleSource(event.target.value)}>
                <option value="">بدون منبع</option>
                {data.sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
              </select>
            </Field>
          )}
          <div className="ce-actions">
            <button type="button" className="ce-btn" disabled={busy} onClick={() => void runPreview()}>پیش‌نمایش پرامپت</button>
            <button type="button" className="ce-btn ce-btn-primary" disabled={busy} onClick={() => void runTest()}>
              <Icon name="spark" size={14} />
              تست با AI
            </button>
          </div>
          {previewText && <pre className="ce-code" dir="auto">{previewText}</pre>}
          {testText && <pre className="ce-code" dir="auto">{testText}</pre>}
        </div>
      </Modal>

      {dialog}

      {(error || notice) && data && (
        <Toast tone={error ? "error" : "ok"} message={error || notice} onClose={() => { setError(""); setNotice(""); }} />
      )}
    </Shell>
  );
}