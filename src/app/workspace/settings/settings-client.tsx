"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Gate, Modal, Toast, useConfirm } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import "@/app/workspace/workspace.css";

type Role = "owner" | "administrator" | "editor" | "approver" | "operator" | "viewer";
type Admin = { telegram_user_id: string; display_name: string; role: Role; enabled: boolean; added_by: string | null; created_at: string };
const roleNames: Record<Role, string> = { owner: "مالک", administrator: "مدیر فضای کاری", editor: "ویراستار", approver: "تأییدکننده", operator: "اپراتور", viewer: "بیننده" };
const roleOptions: Role[] = ["administrator", "editor", "approver", "operator", "viewer"];

export function WorkspaceSettingsClient() {
  const { initData, status: telegramStatus } = useTelegram();
  const { ask, dialog } = useConfirm();
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [ownerId, setOwnerId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState(false);
  const [userId, setUserId] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("administrator");
  const [enabled, setEnabled] = useState(true);
  const headers = useMemo(() => ({ "content-type": "application/json", "x-telegram-init-data": initData }), [initData]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/workspace/settings", { cache: "no-store", headers });
      const result = await response.json() as { ok?: boolean; error?: string; admins?: Admin[]; ownerId?: number };
      if (!response.ok || !result.ok) throw new Error(result.error || "تنظیمات فضای کاری بارگذاری نشد.");
      setAdmins(result.admins || []);
      setOwnerId(String(result.ownerId || ""));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally { setLoading(false); }
  }, [headers, initData]);

  useEffect(() => { void load(); }, [load]);

  function closeModal() { setModal(false); setUserId(""); setName(""); setRole("administrator"); setEnabled(true); }

  async function saveAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch("/api/workspace/settings", { method: "POST", headers, body: JSON.stringify({ telegramUserId: Number(userId), displayName: name, role, enabled }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "ذخیره مدیر انجام نشد.");
      closeModal();
      setNotice("دسترسی فضای کاری ذخیره شد.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ذخیره مدیر انجام نشد.");
    } finally { setBusy(false); }
  }

  async function editAdmin(item: Admin) {
    setUserId(item.telegram_user_id); setName(item.display_name); setRole(item.role); setEnabled(item.enabled); setModal(true);
  }

  async function removeAdmin(item: Admin) {
    const confirmed = await ask({ title: "حذف دسترسی فضای کاری؟", description: `دسترسی ${item.display_name || item.telegram_user_id} در سطح فضای کاری برداشته شود؟`, confirmLabel: "حذف دسترسی", danger: true });
    if (!confirmed) return;
    setBusy(true);
    try {
      const response = await fetch("/api/workspace/settings", { method: "DELETE", headers, body: JSON.stringify({ telegramUserId: Number(item.telegram_user_id) }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "حذف دسترسی انجام نشد.");
      setNotice("دسترسی فضای کاری حذف شد.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "حذف دسترسی انجام نشد.");
    } finally { setBusy(false); }
  }

  if (telegramStatus === "outside") return <Gate />;
  return (
    <main className="ws-members-page" dir="rtl">
      <header className="ws-simple-topbar"><Link href="/"><Icon name="forward" size={14}/> بازگشت به پروژه‌ها</Link><span>تنظیمات فضای کاری</span></header>
      <div className="ws-members-main">
        <div className="ws-project-title-row"><div><div className="ws-eyebrow">فضای کاری / دسترسی‌ها</div><h1>تنظیمات فضای کاری</h1><p>مدیریت مرکزی مدیران و دسترسی ساخت پروژه‌ها؛ مستقل از اعضای هر پروژه.</p></div><div className="ws-project-actions"><Link href="/workspace/rules" className="ws-secondary">قوانین پرامپت</Link><Link href="/" className="ws-secondary">همه پروژه‌ها</Link></div></div>
        {error && <div className="ws-error" role="alert"><Icon name="alert" size={14}/>{error}<button onClick={() => void load()}>تلاش مجدد</button></div>}
        <section className="ws-project-panel">
          <div className="ws-panel-head"><div><h2>مدیران فضای کاری</h2><p>این افراد می‌توانند پروژه بسازند و تنظیمات مرکزی فضای کاری را مدیریت کنند.</p></div><button className="ws-primary" type="button" onClick={() => setModal(true)}><Icon name="plus" size={14}/>افزودن مدیر</button></div>
          {loading ? <div className="ws-skeleton"><i/><i/><i/></div> : <div className="ws-member-table">
            <div className="ws-member-row"><div className="ws-member-ident"><span><Icon name="key" size={15}/></span><div><b>مالک اصلی</b><small>{ownerId}</small></div></div><span className="ws-member-role">مالک</span><span className="ws-member-state is-on">غیرقابل حذف</span><span className="ws-owner-tag">مالک اصلی</span></div>
            {admins.map((item) => <div className="ws-member-row" key={item.telegram_user_id}><div className="ws-member-ident"><span><Icon name="users" size={15}/></span><div><b>{item.display_name || "بدون نام"}</b><small>{item.telegram_user_id}</small></div></div><span className="ws-member-role">{roleNames[item.role]}</span><span className={`ws-member-state${item.enabled ? " is-on" : ""}`}>{item.enabled ? "فعال" : "غیرفعال"}</span><div className="ws-member-actions"><button type="button" disabled={busy} onClick={() => void editAdmin(item)}>ویرایش</button><button type="button" className="is-danger" disabled={busy} onClick={() => void removeAdmin(item)}>حذف</button></div></div>)}
          </div>}
        </section>
        <p className="ws-setup-note">اعضای هر پروژه از بخش «اعضای پروژه» مدیریت می‌شوند. نقش‌های این بخش فقط در سطح فضای کاری معتبر هستند و جایگزین مجوزهای پروژه نمی‌شوند.</p>
      </div>
      <Modal open={modal} onClose={closeModal} onSubmit={saveAdmin} title="مدیر فضای کاری" description="شناسه عددی تلگرام برای اعطای دسترسی مرکزی." footer={<><button type="button" className="ws-secondary" onClick={closeModal}>انصراف</button><button type="submit" className="ws-primary" disabled={busy}>{busy ? "در حال ذخیره…" : "ذخیره دسترسی"}</button></>}>
        <div className="ws-form"><label><span>شناسه کاربری تلگرام</span><input value={userId} onChange={(event) => setUserId(event.target.value)} inputMode="numeric" dir="ltr" required disabled={admins.some((item) => item.telegram_user_id === userId)}/></label><label><span>نام نمایشی</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={80}/></label><label><span>نقش فضای کاری</span><select value={role} onChange={(event) => setRole(event.target.value as Role)}>{roleOptions.map((item) => <option value={item} key={item}>{roleNames[item]}</option>)}</select></label><label className="ws-member-enabled"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)}/> دسترسی فعال باشد</label></div>
      </Modal>
      {dialog}
      {notice && <Toast tone="ok" message={notice} onClose={() => setNotice("")}/>}
    </main>
  );
}
