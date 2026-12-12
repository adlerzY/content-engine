"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Gate, Modal, Toast } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import "./workspace.css";

type Project = {
  id: string;
  slug: string;
  name: string;
  description: string;
  kind: "news" | "gaming" | "technology" | "mixed";
  icon: string;
  logo_url?: string | null;
  status: "setup" | "active" | "paused" | "archived";
  setup_step: string;
  member_count: number;
  source_count: number;
  pending_count: number;
  role?: string;
};

type Kind = Project["kind"];

const KINDS: Array<{ value: Kind; label: string }> = [
  { value: "mixed", label: "اخبار عمومی و ترکیبی" },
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

function projectIcon(value: string) {
  if (value === "cpu") return "cpu" as const;
  if (value === "workflow") return "sliders" as const;
  if (value === "radio") return "rss" as const;
  return "news" as const;
}

function statusText(status: Project["status"]) {
  if (status === "active") return "فعال";
  if (status === "paused") return "متوقف";
  if (status === "archived") return "بایگانی";
  return "در حال راه‌اندازی";
}

export function WorkspaceProjectsClient() {
  const { initData, status: telegramStatus } = useTelegram();
  const [projects, setProjects] = useState<Project[]>([]);
  const [workspaceRole, setWorkspaceRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<Kind>("mixed");
  const [icon, setIcon] = useState("newspaper");

  const headers = useMemo(() => ({
    "content-type": "application/json",
    "x-telegram-init-data": initData
  }), [initData]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/workspace/projects", { cache: "no-store", headers });
      const result = await response.json() as { ok?: boolean; error?: string; projects?: Project[]; workspaceRole?: string | null };
      if (!response.ok || !result.ok) throw new Error(result.error || "بارگذاری فضای کاری انجام نشد.");
      setProjects(result.projects || []);
      setWorkspaceRole(result.workspaceRole || null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [headers, initData]);

  useEffect(() => { void load(); }, [load]);

  function closeModal() {
    setModalOpen(false);
    setName("");
    setDescription("");
    setKind("mixed");
    setIcon("newspaper");
  }

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/workspace/projects", {
        method: "POST",
        headers,
        body: JSON.stringify({ name, description, kind, icon })
      });
      const result = await response.json() as { ok?: boolean; error?: string; project?: Project };
      if (!response.ok || !result.ok || !result.project) throw new Error(result.error || "ساخت پروژه ناموفق بود.");
      setProjects((current) => [result.project as Project, ...current]);
      closeModal();
      setNotice("پروژه ساخته شد. برای ادامه وارد محیط پروژه شو.");
      window.location.assign(`/projects/${result.project.id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ساخت پروژه انجام نشد.");
    } finally {
      setSaving(false);
    }
  }

  if (telegramStatus === "outside") return <Gate />;

  return (
    <main className="ws-page" dir="rtl">
      <header className="ws-topbar">
        <Link href="/" className="ws-brand"><span className="ws-brand-mark">CE</span><span><b>مدیریت محتوا</b><small>فضای کاری پروژه‌ها</small></span></Link>
        <div className="ws-top-actions">
          <span className="ws-top-role">{workspaceRole === "owner" ? "مالک فضای کاری" : workspaceRole === "administrator" ? "مدیر فضای کاری" : "عضو"}</span>
          {workspaceRole && ["owner", "administrator"].includes(workspaceRole) && <Link className="ws-icon-link" href="/workspace/rules" aria-label="قوانین پرامپت"><Icon name="spark" size={16}/></Link>}
          {workspaceRole && ["owner", "administrator"].includes(workspaceRole) && <Link className="ws-icon-link" href="/workspace/settings" aria-label="تنظیمات فضای کاری"><Icon name="sliders" size={16}/></Link>}
        </div>
      </header>

      <section className="ws-main">
        <div className="ws-heading-row">
          <div>
            <div className="ws-eyebrow">فضای کاری / پروژه‌ها</div>
            <h1>پروژه‌ها</h1>
            <p>هر پروژه یک فرایند مستقل با محیط، اعضا و تنظیمات خودش است.</p>
          </div>
          {workspaceRole && ["owner", "administrator"].includes(workspaceRole) && (
            <button type="button" className="ws-primary" onClick={() => setModalOpen(true)}><Icon name="plus" size={15}/> پروژه جدید</button>
          )}
        </div>

        <div className="ws-summary-line">
          <span>{loading ? "در حال بارگذاری…" : `${projects.length.toLocaleString("fa-IR")} پروژه`}</span>
          <span className="ws-summary-separator"/>
          <span>فضای کاری</span>
        </div>

        {error && <div className="ws-error" role="alert"><Icon name="alert" size={15}/>{error}<button onClick={() => void load()}>تلاش مجدد</button></div>}

        {loading ? (
          <div className="ws-grid">
            {[0, 1, 2].map((item) => <div className="ws-skeleton" key={item}><i/><i/><i/></div>)}
          </div>
        ) : projects.length === 0 ? (
          <div className="ws-empty"><span><Icon name="layers" size={20}/></span><b>فضای کاری هنوز پروژه‌ای ندارد</b><p>برای شروع، یک فرایند مستقل بساز.</p>{workspaceRole && <button className="ws-primary" onClick={() => setModalOpen(true)}><Icon name="plus" size={15}/> ساخت اولین پروژه</button>}</div>
        ) : (
          <div className="ws-grid">
            {projects.map((project) => (
              <Link className="ws-project-card" href={`/projects/${project.id}`} key={project.id}>
                <div className="ws-card-top">
                  <span className="ws-project-mark">
                    <Icon name={projectIcon(project.icon)} size={19}/>
                    {project.logo_url && <img src={project.logo_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.style.display = "none"; }}/>}
                  </span>
                  <span className={`ws-status ws-status-${project.status}`}><i/>{statusText(project.status)}</span>
                </div>
                <div className="ws-card-copy"><h2>{project.name}</h2><p>{project.description || "بدون توضیحات"}</p></div>
                <div className="ws-card-meta">
                  <span><Icon name="users" size={13}/>{Number(project.member_count || 0).toLocaleString("fa-IR")} عضو</span>
                  <span><Icon name="rss" size={13}/>{Number(project.source_count || 0).toLocaleString("fa-IR")} منبع</span>
                  <span><Icon name="news" size={13}/>{Number(project.pending_count || 0).toLocaleString("fa-IR")} در صف</span>
                </div>
                <div className="ws-card-foot"><span>{project.role === "owner" || workspaceRole === "owner" ? "مالک" : project.role === "administrator" ? "مدیر" : "پروژه"}</span><Icon name="forward" size={15}/></div>
              </Link>
            ))}
            {workspaceRole && ["owner", "administrator"].includes(workspaceRole) && (
              <button type="button" className="ws-project-add" onClick={() => setModalOpen(true)}><span><Icon name="plus" size={18}/></span><b>ساخت پروژه جدید</b><small>یک فرایند مستقل دیگر به فضای کاری اضافه کن.</small></button>
            )}
          </div>
        )}

        <footer className="ws-footer"><span>فضای کاری مدیریت محتوا</span><span>هر پروژه مستقل از پروژه‌های دیگر مدیریت می‌شود.</span></footer>
      </section>

      <Modal
        open={modalOpen}
        onClose={closeModal}
        onSubmit={createProject}
        title="ساخت پروژه جدید"
        description="ابتدا هویت فرایند را تعریف کن. تنظیمات عملیاتی در مرحله راه‌اندازی پروژه قرار می‌گیرند."
        size="md"
        footer={<><button type="button" className="ce-btn" onClick={closeModal}>انصراف</button><button type="submit" className="ce-btn ce-btn-primary" disabled={saving}>{saving ? "در حال ساخت…" : "ساخت پروژه"}</button></>}
      >
        <div className="ws-form">
          <label><span>نام پروژه</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} minLength={2} placeholder="مثلاً Gaming News" required autoFocus/></label>
          <label><span>توضیحات</span><textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} rows={3} placeholder="این پروژه چه فرایندی را مدیریت می‌کند؟"/></label>
          <label><span>نوع فرایند</span><select value={kind} onChange={(event) => setKind(event.target.value as Kind)}>{KINDS.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
          <div className="ws-icon-picker"><span>نشان پروژه</span><div>{ICONS.map((item) => <button type="button" key={item.value} className={icon === item.value ? "is-active" : ""} onClick={() => setIcon(item.value)} aria-pressed={icon === item.value}><Icon name={projectIcon(item.value)} size={16}/><small>{item.label}</small></button>)}</div></div>
        </div>
      </Modal>
      {notice && <Toast tone="ok" message={notice} onClose={() => setNotice("")}/>}
    </main>
  );
}
