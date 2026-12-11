"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Gate, Toast } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";
import "@/app/workspace/workspace.css";

type Project = {
  id: string;
  slug: string;
  name: string;
  description: string;
  kind: string;
  icon: string;
  status: "setup" | "active" | "paused" | "archived";
  setup_step: string;
  created_by: string | null;
  member_count: number;
  source_count: number;
  destination_count: number;
  pending_count: number;
};

type Access = { id: number; projectId: string; role: string; displayName: string; workspaceRole: string | null };

const modules = [
  { title: "Overview", description: "وضعیت کلی فرایند و عملیات اخیر", icon: "grid", href: "", active: true },
  { title: "Sources", description: "منابع دریافت خبر و زمان‌بندی آن‌ها", icon: "rss", href: "/desk/sources", active: true },
  { title: "News Queue", description: "بررسی و مدیریت پیش‌نویس‌ها", icon: "news", href: "/desk", active: true },
  { title: "AI Studio", description: "اتصال‌ها و پروفایل‌های پردازش", icon: "cpu", href: "/desk/models", active: true },
  { title: "Destinations & Rules", description: "مقصدها و مسیرهای انتشار", icon: "send", href: "/desk/control", active: true },
  { title: "Scheduler", description: "زمان‌بندی دریافت و انتشار", icon: "sliders", href: "", active: false },
  { title: "Media Library", description: "فایل‌ها و دارایی‌های پروژه", icon: "archive", href: "", active: false },
  { title: "Activity & Logs", description: "تاریخچه عملیات و رویدادها", icon: "archive", href: "", active: false }
] as const;

const steps = [
  { id: "identity", title: "هویت پروژه", description: "نام، توضیحات و نوع فرایند" },
  { id: "sources", title: "منابع خبری", description: "افزودن و تنظیم منابع مستقل" },
  { id: "ai", title: "پردازش هوشمند", description: "انتخاب مدل‌ها و وظایف AI" },
  { id: "destinations", title: "مقصدها و قوانین", description: "اتصال کانال‌ها و مسیر انتشار" },
  { id: "team", title: "اعضا و دسترسی‌ها", description: "دعوت همکاران پروژه" },
  { id: "review", title: "مرور تنظیمات", description: "آماده‌سازی برای فعال‌سازی" }
] as const;

function projectIcon(value: string) {
  if (value === "cpu") return "cpu" as const;
  if (value === "workflow") return "sliders" as const;
  if (value === "gamepad-2") return "news" as const;
  if (value === "radio") return "rss" as const;
  return "layers" as const;
}

function statusText(status: Project["status"]) {
  if (status === "active") return "فعال";
  if (status === "paused") return "متوقف";
  if (status === "archived") return "بایگانی";
  return "در حال راه‌اندازی";
}

export function ProjectClient({ projectId }: { projectId: string }) {
  const { initData, status: telegramStatus } = useTelegram();
  const [project, setProject] = useState<Project | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [stepBusy, setStepBusy] = useState(false);

  const headers = useMemo(() => ({ "x-telegram-init-data": initData }), [initData]);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/workspace/projects/${encodeURIComponent(projectId)}`, { cache: "no-store", headers });
      const result = await response.json() as { ok?: boolean; error?: string; project?: Project; access?: Access };
      if (!response.ok || !result.ok || !result.project) throw new Error(result.error || "پروژه بارگذاری نشد.");
      setProject(result.project);
      setAccess(result.access || null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [headers, initData, projectId]);

  useEffect(() => { void load(); }, [load]);

  async function saveStep(step: string) {
    if (!project || !initData || stepBusy) return;
    setStepBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/workspace/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ setupStep: step })
      });
      const result = await response.json() as { ok?: boolean; error?: string; project?: Project };
      if (!response.ok || !result.ok || !result.project) throw new Error(result.error || "ذخیره مرحله ناموفق بود.");
      setProject((current) => current ? { ...current, ...result.project } : current);
      setNotice("مرحله راه‌اندازی ذخیره شد.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ذخیره مرحله ناموفق بود.");
    } finally {
      setStepBusy(false);
    }
  }

  if (telegramStatus === "outside") return <Gate />;
  if (loading) return <main className="ws-loading" dir="rtl"><div className="ws-skeleton"><i/><i/><i/></div></main>;
  if (!project) return <main className="ws-project-missing" dir="rtl"><b>پروژه در دسترس نیست</b><p>{error || "این پروژه وجود ندارد یا دسترسی آن برای حساب تو فعال نیست."}</p><Link href="/">بازگشت به Projects</Link></main>;

  const defaultProject = project.id === "content-engine";
  const isManager = access?.role === "owner" || access?.role === "administrator";
  const currentStep = Math.max(0, steps.findIndex((step) => step.id === project.setup_step));

  return (
    <main className="ws-project-page" dir="rtl">
      <aside className="ws-project-side">
        <div className="ws-project-side-head">
          <span className="ws-brand-mark"><Icon name={projectIcon(project.icon)} size={16}/></span>
          <span className="ws-project-name"><b>{project.name}</b><small>PROJECT WORKSPACE</small></span>
        </div>
        <nav className="ws-project-nav">
          <small>PROJECT</small>
          <Link href={`/projects/${project.id}`} aria-current="page"><Icon name="grid" size={15}/>Overview</Link>
          {defaultProject ? modules.filter((item) => item.title !== "Overview").map((item) => (
            item.active ? <Link href={item.href} key={item.title}><Icon name={item.icon} size={15}/>{item.title}</Link> : <button type="button" key={item.title} disabled><Icon name={item.icon} size={15}/>{item.title}<span>بعداً</span></button>
          )) : (
            <>
              <button type="button" disabled><Icon name="rss" size={15}/>Sources<span>Setup</span></button>
              <button type="button" disabled><Icon name="news" size={15}/>News Queue<span>Setup</span></button>
              <button type="button" disabled><Icon name="cpu" size={15}/>AI Studio<span>Setup</span></button>
              <button type="button" disabled><Icon name="send" size={15}/>Destinations<span>Setup</span></button>
              <button type="button" disabled><Icon name="sliders" size={15}/>Scheduler<span>Setup</span></button>
            </>
          )}
          <small>PROJECT MANAGEMENT</small>
          <Link href={`/projects/${project.id}/members`}><Icon name="users" size={15}/>Members</Link>
          {isManager && <Link href={`/projects/${project.id}/settings`}><Icon name="sliders" size={15}/>Project Settings</Link>}
        </nav>
        <div className="ws-project-side-foot">
          <Link href="/"><Icon name="grid" size={14}/>تمام پروژه‌ها</Link>
          {access?.workspaceRole && ["owner", "administrator"].includes(access.workspaceRole) && <Link href="/workspace/settings"><Icon name="sliders" size={14}/>Workspace Settings</Link>}
        </div>
      </aside>

      <section className="ws-project-main">
        <header className="ws-project-topbar">
          <div className="ws-project-crumb"><Link href="/">Projects</Link><span>/</span><b>{project.name}</b><span>/</span><span>Overview</span></div>
          <div className="ws-project-top-actions"><span className={`ws-status ws-status-${project.status}`}><i/>{statusText(project.status)}</span>{isManager && <Link href={`/projects/${project.id}/members`}><Icon name="users" size={14}/>اعضای پروژه</Link>}</div>
        </header>

        <div className="ws-project-body">
          {error && <div className="ws-error" role="alert"><Icon name="alert" size={14}/>{error}<button onClick={() => void load()}>تلاش مجدد</button></div>}
          <div className="ws-project-title-row">
            <div><div className="ws-eyebrow">PROJECT OVERVIEW</div><h1>{project.name}</h1><p>{project.description || "فضای کاری مستقل برای مدیریت یک فرایند."}</p></div>
            <div className="ws-project-actions">{isManager && <Link href={`/projects/${project.id}/settings`}><Icon name="sliders" size={14}/>Settings</Link>}<Link href={`/projects/${project.id}/members`}><Icon name="users" size={14}/>Members</Link><Link href="/"><Icon name="forward" size={14}/>Projects</Link></div>
          </div>

          <div className="ws-project-stats">
            <div className="ws-project-stat"><small>وضعیت پروژه</small><b className="ws-stat-text">{statusText(project.status)}</b></div>
            <div className="ws-project-stat"><small>اعضای فعال</small><b>{Number(project.member_count || 0).toLocaleString("fa-IR")}</b></div>
            <div className="ws-project-stat"><small>منابع خبری</small><b>{Number(project.source_count || 0).toLocaleString("fa-IR")}</b></div>
            <div className="ws-project-stat"><small>در صف بررسی</small><b>{Number(project.pending_count || 0).toLocaleString("fa-IR")}</b></div>
          </div>

          {defaultProject ? (
            <section className="ws-project-panel">
              <div className="ws-panel-head"><div><h2>فضای کاری پروژه</h2><p>این پروژه، فرایند خبری فعلی را در خود نگه می‌دارد. منابع، مدل‌ها، مقصدها و صف فعلی در همین فضای کاری در دسترس‌اند.</p></div><span className="ws-live-dot">LIVE</span></div>
              <div className="ws-module-grid">
                {modules.filter((item) => item.title !== "Overview").map((item) => (
                  item.active ? <Link href={item.href} className="ws-module-card" key={item.title}><span><Icon name={item.icon} size={16}/></span><div><b>{item.title}</b><small>{item.description}</small></div><Icon name="forward" size={13}/></Link> : <div className="ws-module-card is-disabled" key={item.title}><span><Icon name={item.icon} size={16}/></span><div><b>{item.title}</b><small>{item.description}</small></div><small>به‌زودی</small></div>
                ))}
              </div>
            </section>
          ) : (
            <section className="ws-project-panel">
              <div className="ws-panel-head"><div><h2>راه‌اندازی پروژه</h2><p>مراحل راه‌اندازی این فرایند به‌صورت مستقل ذخیره می‌شوند. تا زمان تکمیل اتصال‌های اختصاصی، عملیات اجرایی این پروژه فعال نمی‌شود.</p></div><span className="ws-setup-counter">{currentStep + 1} / {steps.length}</span></div>
              <div className="ws-setup-progress"><i style={{ width: `${((currentStep + 1) / steps.length) * 100}%` }}/></div>
              <div className="ws-setup-list">
                {steps.map((step, index) => {
                  const selected = index === currentStep;
                  const completed = false;
                  const available = step.id === "identity" || step.id === "team";
                  return (
                    <div className={`ws-setup-item${selected ? " is-current" : ""}${completed ? " is-done" : ""}${!available ? " is-locked" : ""}`} key={step.id}>
                      <span>{completed ? <Icon name="check" size={13}/> : index + 1}</span>
                      <div><b>{step.title}</b><small>{step.description}</small></div>
                      {step.id === "team" ? <Link href={`/projects/${project.id}/members`}>مدیریت اعضا</Link> : selected && step.id === "identity" && isManager ? <button type="button" disabled={stepBusy} onClick={() => void saveStep("sources")}>{stepBusy ? "ذخیره…" : "شروع راه‌اندازی"}</button> : !available ? <small>پس از جداسازی عملیاتی پروژه</small> : completed ? <Icon name="check" size={14}/> : null}
                    </div>
                  );
                })}
              </div>
              <p className="ws-setup-note">ساخت پروژه و مدیریت اعضا فعال است. اتصال جداگانه منابع، صف، پروفایل‌های AI، مقصدها و Scheduler باید در مرحله بعد به تمام APIها و Jobها متصل شود؛ تا آن زمان این پروژه صرفاً در حالت Setup می‌ماند تا اطلاعات پروژه فعلی با آن مخلوط نشود.</p>
            </section>
          )}
        </div>
      </section>
      {notice && <Toast tone="ok" message={notice} onClose={() => setNotice("")}/>}
    </main>
  );
}
