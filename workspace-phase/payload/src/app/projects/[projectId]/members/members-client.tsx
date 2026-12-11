"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Gate, Modal, Toast, useConfirm } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import "@/app/workspace/workspace.css";

type ProjectMember = { telegram_user_id: string; display_name: string; role: string; enabled: boolean; invited_by: string | null; created_at: string };
type ProjectSnapshot = { id: string; name: string; status: string };

const roles = [
  { id: "administrator", name: "مدیر پروژه", detail: "مدیریت تنظیمات و اعضای پروژه" },
  { id: "editor", name: "ویراستار", detail: "ویرایش و آماده‌سازی محتوا" },
  { id: "approver", name: "تأییدکننده", detail: "بازبینی و تأیید انتشار" },
  { id: "operator", name: "اپراتور", detail: "مدیریت منابع و مقصدها" },
  { id: "viewer", name: "بیننده", detail: "فقط مشاهده اطلاعات" }
] as const;

export function MembersClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const { ask, dialog } = useConfirm();
  const [project, setProject] = useState<ProjectSnapshot | null>(null);
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [userId, setUserId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<string>("editor");
  const [enabled, setEnabled] = useState(true);
  const [editing, setEditing] = useState<ProjectMember | null>(null);

  const headers = useMemo(() => ({ "content-type": "application/json", "x-telegram-init-data": initData }), [initData]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true);
    setError("");
    try {
      const [projectResponse, membersResponse] = await Promise.all([
        fetch(`/api/workspace/projects/${encodeURIComponent(projectId)}`, { cache: "no-store", headers }),
        fetch(`/api/workspace/projects/${encodeURIComponent(projectId)}/members`, { cache: "no-store", headers })
      ]);
      const [projectData, memberData] = await Promise.all([projectResponse.json(), membersResponse.json()]) as [
        { ok?: boolean; error?: string; project?: ProjectSnapshot; access?: { role: string } },
        { ok?: boolean; error?: string; members?: ProjectMember[] }
      ];
      if (!projectResponse.ok || !projectData.ok || !projectData.project) throw new Error(projectData.error || "دریافت پروژه ناموفق بود.");
      if (!membersResponse.ok || !memberData.ok) throw new Error(memberData.error || "دریافت اعضا ناموفق بود.");
      setProject(projectData.project);
      setMembers(memberData.members || []);
      setCanManage(["owner", "administrator"].includes(projectData.access?.role || ""));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [headers, initData, projectId]);

  useEffect(() => { void load(); }, [load]);

  function resetForm() {
    setEditing(null);
    setUserId("");
    setDisplayName("");
    setRole("editor");
    setEnabled(true);
  }

  function startEdit(member: ProjectMember) {
    setEditing(member);
    setUserId(member.telegram_user_id);
    setDisplayName(member.display_name);
    setRole(member.role);
    setEnabled(member.enabled);
  }

  async function saveMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/workspace/projects/${encodeURIComponent(projectId)}/members`, {
        method: "POST",
        headers,
        body: JSON.stringify({ telegramUserId: Number(userId), displayName, role, enabled })
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "ذخیره عضو انجام نشد.");
      resetForm();
      setNotice("دسترسی عضو پروژه ذخیره شد.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ذخیره عضو انجام نشد.");
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(member: ProjectMember) {
    const confirmed = await ask({ title: "حذف دسترسی عضو؟", description: `دسترسی ${member.display_name || member.telegram_user_id} از این پروژه برداشته شود؟`, confirmLabel: "حذف دسترسی", danger: true });
    if (!confirmed) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/workspace/projects/${encodeURIComponent(projectId)}/members`, { method: "DELETE", headers, body: JSON.stringify({ telegramUserId: Number(member.telegram_user_id) }) });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "حذف دسترسی انجام نشد.");
      setNotice("دسترسی عضو برداشته شد.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "حذف دسترسی انجام نشد.");
    } finally {
      setBusy(false);
    }
  }

  if (telegramStatus === "outside") return <Gate />;
  if (loading) return <main className="ws-loading" dir="rtl"><div className="ws-skeleton"><i/><i/><i/></div></main>;

  return (
    <main className="ws-members-page" dir="rtl">
      <header className="ws-simple-topbar"><Link href={`/projects/${projectId}`}><Icon name="forward" size={14}/> بازگشت به پروژه</Link><span>PROJECT / MEMBERS</span></header>
      <div className="ws-members-main">
        <div className="ws-project-title-row">
          <div><div className="ws-eyebrow">PROJECT ACCESS</div><h1>اعضا و دسترسی‌ها</h1><p>{project?.name || "پروژه"} · دسترسی‌ها فقط برای همین پروژه اعمال می‌شوند.</p></div>
        </div>
        {error && <div className="ws-error" role="alert"><Icon name="alert" size={14}/>{error}<button onClick={() => void load()}>تلاش مجدد</button></div>}
        <section className="ws-project-panel">
          <div className="ws-panel-head"><div><h2>اعضای پروژه</h2><p>برای دعوت، شناسه عددی تلگرام کاربر را وارد کن. کاربر باید ربات را یک‌بار Start کرده باشد.</p></div><span className="ws-setup-counter">{members.length.toLocaleString("fa-IR")} عضو</span></div>
          {members.length === 0 ? <div className="ws-empty"><b>عضوی ثبت نشده است</b></div> : <div className="ws-member-table">
            {members.map((member) => (
              <div className="ws-member-row" key={member.telegram_user_id}>
                <div className="ws-member-ident"><span><Icon name="users" size={15}/></span><div><b>{member.display_name || "بدون نام"}</b><small>{member.telegram_user_id}</small></div></div>
                <span className="ws-member-role">{roles.find((item) => item.id === member.role)?.name || member.role}</span>
                <span className={`ws-member-state${member.enabled ? " is-on" : ""}`}>{member.enabled ? "فعال" : "غیرفعال"}</span>
                {canManage && member.role !== "owner" && <div className="ws-member-actions"><button type="button" onClick={() => startEdit(member)}>ویرایش</button><button type="button" className="is-danger" disabled={busy} onClick={() => void removeMember(member)}>حذف</button></div>}
                {member.role === "owner" && <span className="ws-owner-tag">Project Owner</span>}
              </div>
            ))}
          </div>}
        </section>

        {canManage && (
          <section className="ws-project-panel ws-member-add-panel">
            <div className="ws-panel-head"><div><h2>{editing ? "ویرایش دسترسی" : "افزودن عضو"}</h2><p>نقش هر عضو در این پروژه مستقل از دسترسی او در پروژه‌های دیگر است.</p></div></div>
            <form className="ws-member-form" onSubmit={saveMember}>
              <label><span>Telegram User ID</span><input value={userId} onChange={(event) => setUserId(event.target.value)} inputMode="numeric" dir="ltr" required disabled={Boolean(editing)} placeholder="123456789"/></label>
              <label><span>نام نمایشی</span><input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={80} placeholder="نام عضو"/></label>
              <label><span>نقش</span><select value={role} onChange={(event) => setRole(event.target.value)}>{roles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label className="ws-member-enabled"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)}/> دسترسی فعال باشد</label>
              <div className="ws-member-form-actions"><button className="ws-primary" type="submit" disabled={busy}>{busy ? "در حال ذخیره…" : editing ? "ذخیره تغییرات" : "افزودن عضو"}</button>{editing && <button className="ws-secondary" type="button" onClick={resetForm}>انصراف</button>}</div>
            </form>
          </section>
        )}
        {!canManage && <p className="ws-setup-note">برای تغییر اعضا باید نقش مدیر پروژه داشته باشی.</p>}
      </div>
      {dialog}
      {notice && <Toast tone="ok" message={notice} onClose={() => setNotice("")}/>}
    </main>
  );
}
