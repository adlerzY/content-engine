"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Gate, Shell, Toast } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import "@/app/workspace/workspace.css";

type Project = { id: string; name: string; description: string; kind: string; icon: string; logo_url?: string | null; status: string; setup_step: string; source_count?: number; destination_count?: number };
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
  const [logoUrl, setLogoUrl] = useState("");
  const [reviewChatId, setReviewChatId] = useState("");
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
      setLogoUrl(result.project.logo_url || "");
      try {
        const controlResponse = await fetch(`/api/projects/${encodeURIComponent(projectId)}/control`, {
          cache: "no-store", headers: { "x-telegram-init-data": initData, "x-project-id": projectId }
        });
        const control = await controlResponse.json() as { settings?: { reviewChatId?: string } };
        setReviewChatId(control.settings?.reviewChatId || "");
      } catch { setReviewChatId(""); }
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
        method: "PATCH", headers, body: JSON.stringify({ name, description, kind, icon, logoUrl: logoUrl.trim() || null })
      });
      const result = await response.json() as { ok?: boolean; error?: string; project?: Project };
      if (!response.ok || !result.ok || !result.project) throw new Error(result.error || "ذخیره تنظیمات انجام نشد.");
      setProject(result.project);
      setNotice("تنظیمات پروژه ذخیره شد.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ذخیره تنظیمات انجام نشد.");
    } finally { setSaving(false); }
  }

  async function saveReviewChat() {
    if (saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/control`, {
        method: "POST", headers, body: JSON.stringify({ action: "set_review_chat", reviewChatId })
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error || "ذخیره چت بازبینی انجام نشد.");
      setNotice("چت بازبینی پروژه ذخیره شد.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ذخیره چت بازبینی انجام نشد.");
    } finally { setSaving(false); }
  }

  async function changeStatus(status: "active" | "paused" | "setup") {
    if (saving || !project) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/workspace/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH", headers, body: JSON.stringify({ status })
      });
      const result = await response.json() as { ok?: boolean; error?: string; project?: Project };
      if (!response.ok || !result.ok || !result.project) throw new Error(result.error || "تغییر وضعیت پروژه انجام نشد.");
      setProject((current) => current ? { ...current, ...result.project } : current);
      setNotice(status === "active" ? "پروژه فعال شد و وارد چرخه زمان‌بندی می‌شود." : status === "paused" ? "پروژه متوقف شد؛ پردازش خودکار آن انجام نمی‌شود." : "پروژه به وضعیت راه‌اندازی برگشت.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تغییر وضعیت پروژه انجام نشد.");
    } finally { setSaving(false); }
  }

  if (telegramStatus === "outside") return <Gate />;
  if (loading && !project) return <main className="ws-loading" dir="rtl"><div className="ws-skeleton"><i/><i/><i/></div></main>;

  const canEdit = ["owner", "administrator"].includes(access?.role || "");
  return (
    <Shell title="تنظیمات پروژه">
      <div className="ws-members-main">
        <div className="ws-project-title-row"><div><div className="ws-eyebrow">پروژه / تنظیمات</div><h1>تنظیمات پروژه</h1><p>هویت، نوع فرایند و تنظیمات پایه همین پروژه.</p></div></div>
        {error && <div className="ws-error" role="alert"><Icon name="alert" size={14}/>{error}<button onClick={() => void load()}>تلاش مجدد</button></div>}
        <section className="ws-project-panel">
          <div className="ws-panel-head"><div><h2>مشخصات پروژه</h2><p>این مشخصات در فهرست پروژه‌ها و سربرگ فضای داخلی استفاده می‌شوند.</p></div><span className={`ws-status ws-status-${project?.status || "setup"}`}><i/>{project?.status === "active" ? "فعال" : "در حال راه‌اندازی"}</span></div>
          {canEdit ? (
            <form className="ws-project-settings-form" onSubmit={save}>
              <label><span>نام پروژه</span><input value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={80} required/></label>
              <label><span>توضیحات</span><textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} rows={4}/></label>
              <label><span>نوع فرایند</span><select value={kind} onChange={(event) => setKind(event.target.value)}>{kinds.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>
              <label><span>آدرس لوگوی پروژه (اختیاری)</span><input value={logoUrl} onChange={(event) => setLogoUrl(event.target.value)} dir="ltr" inputMode="url" maxLength={1000} placeholder="https://example.com/logo.png"/><small>فقط آدرس عمومی HTTPS. اگر خالی باشد، آیکون انتخابی نمایش داده می‌شود.</small></label>
              {logoUrl.trim() && /^https:\/\//i.test(logoUrl.trim()) && <div className="ws-logo-preview"><span>پیش‌نمایش لوگو</span><img src={logoUrl.trim()} alt="پیش‌نمایش لوگوی پروژه" loading="lazy" onError={(event) => { event.currentTarget.style.display = "none"; }}/></div>}
              <div className="ws-icon-picker"><span>آیکون پروژه</span><div>{icons.map((value) => <button type="button" className={icon === value ? "is-active" : ""} key={value} onClick={() => setIcon(value)}><Icon name={value === "cpu" ? "cpu" : value === "workflow" ? "sliders" : value === "radio" ? "rss" : value === "gamepad-2" ? "news" : "layers"} size={16}/><small>{value}</small></button>)}</div></div>
              <div className="ws-member-form-actions"><button className="ws-primary" type="submit" disabled={saving}>{saving ? "در حال ذخیره…" : "ذخیره تنظیمات"}</button></div>
            </form>
          ) : <p className="ws-setup-note">برای ویرایش مشخصات پروژه باید نقش مدیر پروژه داشته باشی.</p>}
        </section>
        <section className="ws-project-panel">
          <div className="ws-panel-head"><div><h2>چت بازبینی و فعال‌سازی</h2><p>پیش‌نویس‌ها را می‌توانی از صف پنل بررسی کنی. برای دریافت دکمه‌های تأیید و رد در تلگرام، چت بازبینی را هم تنظیم کن.</p></div><span className={`ws-status ws-status-${project?.status || "setup"}`}><i/>{project?.status === "active" ? "فعال" : project?.status === "paused" ? "متوقف" : "در حال راه‌اندازی"}</span></div>
          {canEdit ? <div className="ws-project-settings-form">
            <label><span>شناسه چت بازبینی تلگرام</span><input dir="ltr" value={reviewChatId} onChange={(event) => setReviewChatId(event.target.value)} placeholder="-1001234567890 یا @username" maxLength={64}/></label>
            <div className="ws-member-form-actions"><button type="button" className="ws-secondary" onClick={() => void saveReviewChat()} disabled={saving}>ذخیره چت بازبینی</button></div>
            <div className="ws-setup-note">ربات باید عضو این چت باشد. برای کانال، دسترسی ادمین و مجوز ارسال پیام لازم است. پیش از فعال‌سازی، از بخش مقصدها و قوانین اتصال مقصد را بررسی کن.</div>
            <div className="ws-project-stats">
              <div className="ws-project-stat"><small>منابع فعال</small><b>{Number(project?.source_count || 0).toLocaleString("fa-IR")}</b></div>
              <div className="ws-project-stat"><small>مقصدهای فعال</small><b>{Number(project?.destination_count || 0).toLocaleString("fa-IR")}</b></div>
            </div>
            <div className="ws-member-form-actions">
              {project?.status === "active" ? <button type="button" className="ws-secondary" disabled={saving} onClick={() => void changeStatus("paused")}>توقف پروژه</button> : <button type="button" className="ws-primary" disabled={saving} onClick={() => void changeStatus("active")}>{saving ? "در حال ذخیره…" : project?.status === "paused" ? "فعال‌سازی مجدد" : "فعال‌سازی پروژه"}</button>}
            </div>
          </div> : <p className="ws-setup-note">برای فعال‌سازی یا ویرایش چت بازبینی باید مدیر پروژه باشی.</p>}
        </section>
        <section className="ws-project-panel ws-member-add-panel"><div className="ws-panel-head"><div><h2>دسترسی‌های پروژه</h2><p>مدیریت اعضای پروژه مستقل از دسترسی‌های فضای کاری است.</p></div><Link className="ws-secondary" href={`/projects/${projectId}/members`}>مدیریت اعضا</Link></div></section>
      </div>
      {notice && <Toast tone="ok" message={notice} onClose={() => setNotice("")}/>}
    </Shell>
  );
}
