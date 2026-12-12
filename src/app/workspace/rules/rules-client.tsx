"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Gate, Modal, Toast, useConfirm } from "@/components/ui";
import { fa } from "@/lib/format";
import { useTelegram } from "@/lib/use-telegram";
import "@/app/workspace/workspace.css";

type GlobalRule = {
  id: string;
  name: string;
  description: string;
  content: string;
  auto_attach: boolean;
  enabled: boolean;
  sort_order: number;
  linked_count: number;
  disabled_count: number;
};

type RuleForm = {
  id: string;
  name: string;
  description: string;
  content: string;
  autoAttach: boolean;
  enabled: boolean;
  sortOrder: string;
};

const emptyForm: RuleForm = { id: "", name: "", description: "", content: "", autoAttach: false, enabled: true, sortOrder: "100" };
const subStyle = { direction: "rtl" as const, textAlign: "right" as const, fontFamily: "inherit" };

export function WorkspaceRulesClient() {
  const { initData, status: telegramStatus } = useTelegram();
  const { ask, dialog } = useConfirm();
  const [rules, setRules] = useState<GlobalRule[]>([]);
  const [projectCount, setProjectCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<RuleForm>(emptyForm);

  const headers = useMemo(() => ({ "content-type": "application/json", "x-telegram-init-data": initData }), [initData]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/workspace/prompt-rules", { cache: "no-store", headers });
      const result = await response.json() as { ok?: boolean; error?: string; rules?: GlobalRule[]; projectCount?: number };
      if (!response.ok || !result.ok) throw new Error(result.error || "قوانین پرامپت بارگذاری نشد.");
      setRules(result.rules || []);
      setProjectCount(Number(result.projectCount || 0));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [headers, initData]);

  useEffect(() => { void load(); }, [load]);

  function closeModal() {
    setOpen(false);
    setForm(emptyForm);
  }

  function edit(item: GlobalRule) {
    setForm({
      id: item.id,
      name: item.name,
      description: item.description,
      content: item.content,
      autoAttach: item.auto_attach,
      enabled: item.enabled,
      sortOrder: String(item.sort_order)
    });
    setOpen(true);
  }

  async function post(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/workspace/prompt-rules", { method: "POST", headers, body: JSON.stringify(body) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "عملیات انجام نشد.");
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "عملیات انجام نشد.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await post({
      action: "save",
      ruleId: form.id || undefined,
      name: form.name,
      description: form.description,
      content: form.content,
      autoAttach: form.autoAttach,
      enabled: form.enabled,
      sortOrder: Number(form.sortOrder)
    });
    if (!saved) return;
    closeModal();
    setNotice("قانون ذخیره شد.");
    await load();
  }

  async function remove(item: GlobalRule) {
    const confirmed = await ask({
      title: `قانون «${item.name}» حذف شود؟`,
      description: "این قانون از همه‌ی پروژه‌ها برداشته می‌شود. این کار قابل بازگشت نیست.",
      confirmLabel: "حذف قانون",
      danger: true
    });
    if (!confirmed) return;
    if (!(await post({ action: "delete", ruleId: item.id }))) return;
    setNotice("قانون حذف شد.");
    await load();
  }

  async function toggleEnabled(item: GlobalRule) {
    const saved = await post({
      action: "save",
      ruleId: item.id,
      name: item.name,
      description: item.description,
      content: item.content,
      autoAttach: item.auto_attach,
      enabled: !item.enabled,
      sortOrder: item.sort_order
    });
    if (saved) await load();
  }

  if (telegramStatus === "outside") return <Gate />;

  return (
    <main className="ws-members-page" dir="rtl">
      <header className="ws-simple-topbar"><Link href="/"><Icon name="forward" size={14}/> بازگشت به پروژه‌ها</Link><span>قوانین پرامپت</span></header>
      <div className="ws-members-main">
        <div className="ws-project-title-row">
          <div>
            <div className="ws-eyebrow">فضای کاری / قوانین پرامپت</div>
            <h1>قوانین پرامپت عمومی</h1>
            <p>دستورهای آماده‌ای که هنگام ساخت پیش‌نویس خبر به پرامپت اضافه می‌شوند.</p>
          </div>
          <div className="ws-project-actions">
            <button type="button" className="ws-primary" onClick={() => setOpen(true)}><Icon name="plus" size={14}/>قانون جدید</button>
            <Link href="/workspace/settings" className="ws-secondary">تنظیمات فضای کاری</Link>
          </div>
        </div>
        {error && <div className="ws-error" role="alert"><Icon name="alert" size={14}/>{error}<button onClick={() => void load()}>تلاش مجدد</button></div>}
        <section className="ws-project-panel">
          <div className="ws-panel-head">
            <div>
              <h2>قوانین ثبت‌شده</h2>
              <p>قانون اصلی خودکار روی همه‌ی پروژه‌ها، حتی پروژه‌های جدید، اعمال می‌شود و هر پروژه می‌تواند آن را برای خودش خاموش کند. قانون کتابخانه‌ای فقط روی پروژه‌هایی اعمال می‌شود که آن را به خودشان وصل کنند.</p>
            </div>
            <span className="ws-setup-counter">{fa(rules.length)} قانون</span>
          </div>
          {loading ? <div className="ws-skeleton"><i/><i/><i/></div> : rules.length === 0 ? <div className="ws-empty"><b>هنوز قانونی ثبت نشده است</b></div> : (
            <div className="ws-member-table">
              {rules.map((item) => (
                <div className="ws-member-row" key={item.id}>
                  <div className="ws-member-ident">
                    <span><Icon name="spark" size={15}/></span>
                    <div>
                      <b>{item.name}</b>
                      <small style={subStyle}>{item.description || "بدون توضیح"}</small>
                    </div>
                  </div>
                  <span className="ws-member-role">
                    {item.auto_attach
                      ? `اصلی · همه‌ی پروژه‌ها${item.disabled_count ? ` (${fa(item.disabled_count)} خاموش)` : ""}`
                      : `کتابخانه · ${fa(item.linked_count)} از ${fa(projectCount)} پروژه`}
                  </span>
                  <span className={`ws-member-state${item.enabled ? " is-on" : ""}`}>{item.enabled ? "فعال" : "غیرفعال"}</span>
                  <div className="ws-member-actions">
                    <button type="button" disabled={busy} onClick={() => edit(item)}>ویرایش</button>
                    <button type="button" disabled={busy} onClick={() => void toggleEnabled(item)}>{item.enabled ? "غیرفعال" : "فعال"}</button>
                    <button type="button" className="is-danger" disabled={busy} onClick={() => void remove(item)}>حذف</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        <p className="ws-setup-note">ساختار امنیتی پرامپت و قالب JSON خروجی در کد ثابت است و از اینجا قابل تغییر نیست. همه‌ی سیاست‌های ویرایشی مثل ترجمه، لحن و کلمات ترجمه‌نشدنی از همین قوانین می‌آیند. داخل متن قانون می‌توانی از {"{{project_name}}"} و {"{{source_name}}"} استفاده کنی.</p>
      </div>

      <Modal
        open={open}
        onClose={closeModal}
        onSubmit={save}
        title={form.id ? "ویرایش قانون" : "قانون جدید"}
        description="متن قانون به پرامپت نهایی اضافه می‌شود. بهتر است دستورها به انگلیسی و دقیق نوشته شوند."
        size="lg"
        footer={<><button type="button" className="ws-secondary" onClick={closeModal}>انصراف</button><button type="submit" className="ws-primary" disabled={busy}>{busy ? "در حال ذخیره…" : "ذخیره قانون"}</button></>}
      >
        <div className="ws-form">
          <label><span>نام قانون</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={100} required/></label>
          <label><span>توضیح کوتاه</span><input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={300}/></label>
          <label><span>متن دستور</span><textarea dir="auto" rows={10} value={form.content} onChange={(event) => setForm({ ...form, content: event.target.value })} maxLength={4000} required/></label>
          <label><span>اولویت (عدد کمتر یعنی زودتر)</span><input type="number" min={1} max={1000} value={form.sortOrder} onChange={(event) => setForm({ ...form, sortOrder: event.target.value })} required/></label>
          <label className="ws-member-enabled"><input type="checkbox" checked={form.autoAttach} onChange={(event) => setForm({ ...form, autoAttach: event.target.checked })}/> قانون اصلی: خودکار روی همه‌ی پروژه‌ها اعمال شود</label>
          <label className="ws-member-enabled"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })}/> قانون فعال باشد</label>
        </div>
      </Modal>
      {dialog}
      {notice && <Toast tone="ok" message={notice} onClose={() => setNotice("")}/>}
    </main>
  );
}