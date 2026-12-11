"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Gate, Toast } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import "@/app/workspace/workspace.css";

type Project = { id: string; name: string; description: string; kind: string; icon: string; status: string; setup_step: string };
type RoleInfo = { role: string };

const kinds = [
  { id: "mixed", label: "اخبار ترکیبی" },
  { id: "gaming", label: "اخبار بازی" },
  { id: "technology", label: "اخبار تکنولوژی" },
  { id: "news", label: "فرایند خبری دیگر" }
];
const icons = ["newspaper", "gamepad-2", "cpu", "radio", "globe", "workflow"] as const;

export function ProjectSettingsClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const [project, setProject] = useState<Project | null>(null);
  const [access, setAccess] = useState<RoleInfo | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState("mixed");
  const [icon, setIcon] = useState<string>("newspaper");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const headers = useMemo(() => ({ "content-type": "application/json", "x-telegram-init-data": initData }), [initData]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/workspace/projects/${encodeURIComponent(projectId)}`, { cache: "no-store", headers });
      const result = await response.json() as { ok?: boolean; error?: string; project?: Project; access?: RoleInfo };
      if (!response.ok || !result.ok || !result.project) throw new Error(result.error || "تنظیمات پروژه بارگذاری نشد.");
      setProject(result.project);
      setAccess(result.access || null);
      setName(result.project.name);
      setDescription(result.project.description || "");
      setKind(result.project.kind);
      setIcon(result.project.icon);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally { setLoading(false); }
  }, [headers, initData, projectId]);

  useEffect(() => { void load(); }, [load]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/workspace/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH", headers, body: JSON.stringify({ name, description, kind, icon })
      });
      const result = await response.json() as { ok?: boolean; error?: string; project?: Project };
      if (!response.ok || !result.ok || !result.project) throw new Error(result.error || "ذخیره تنظیمات انجام نشد.");
      setProject(result.project);
      setNotice("تنظیمات پروژه ذخیره شد.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ذخیره تنظیمات انجام نشد.");
    } finally { setSaving(false); }
  }

  if (telegramStatus === "outside") return <Gate />;
  if (loading) return <main className="ws-loading" dir="rtl"><div className="ws-skeleton"><i/><i/><i/></div></main>;

  const canEdit = ["owner", "administrator"].includes(access?.role || "");
  return (
    <main className="ws-members-page" dir="rtl">
      <header className="ws-simple-topbar"><Link href={`/projects/${projectId}`}><Icon name="forward" size={14}/> بازگشت به پروژه</Link><span>PROJECT SETTINGS</span></header>
      <div className="ws-members-main">
        <div className="ws-project-title-row"><div><div className="ws-eyebrow">PROJECT / CONFIGURATION</div><h1>تنظیمات پروژه</h1><p>هویت، نوع فرایند و تنظیمات پایه همین پروژه.</p></div></div>
        {error && <div className="ws-error" role="alert"><Icon name="alert" size={14}/>{error}<button onClick={() => void load()}>تلاش مجدد</button></div>}
        <section className="ws-project-panel">
          <div className="ws-panel-head"><div><h2>مشخصات پروژه</h2><p>این مشخصات در Workspace و سربرگ فضای داخلی پروژه استفاده می‌شوند.</p></div><span className={`ws-status ws-status-${project?.status || "setup"}`}><i/>{project?.status === "active" ? "فعال" : "در حال راه‌اندازی"}</span></div>
          {canEdit ? (
            <form className="ws-project-settings-form" onSubmit={save}>
              <label><span>نام پروژه</span><input value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={80} required/></label>
              <label><span>توضیحات</span><textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} rows={4}/></label>
              <label><span>نوع فرایند</span><select value={kind} onChange={(event) => setKind(event.target.value)}>{kinds.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>
              <div className="ws-icon-picker"><span>آیکون پروژه</span><div>{icons.map((value) => <button type="button" className={icon === value ? "is-active" : ""} key={value} onClick={() => setIcon(value)}><Icon name={value === "cpu" ? "cpu" : value === "workflow" ? "sliders" : value === "radio" ? "rss" : value === "gamepad-2" ? "news" : "layers"} size={16}/><small>{value}</small></button>)}</div></div>
              <div className="ws-member-form-actions"><button className="ws-primary" type="submit" disabled={saving}>{saving ? "در حال ذخیره…" : "ذخیره تنظیمات"}</button></div>
            </form>
          ) : <p className="ws-setup-note">برای ویرایش مشخصات پروژه باید نقش مدیر پروژه داشته باشی.</p>}
        </section>
        <section className="ws-project-panel ws-member-add-panel"><div className="ws-panel-head"><div><h2>دسترسی‌های پروژه</h2><p>مدیریت اعضای پروژه مستقل از دسترسی‌های کل Workspace است.</p></div><Link className="ws-secondary" href={`/projects/${projectId}/members`}>مدیریت اعضا</Link></div></section>
      </div>
      {notice && <Toast tone="ok" message={notice} onClose={() => setNotice("")}/>}
    </main>
  );
}
