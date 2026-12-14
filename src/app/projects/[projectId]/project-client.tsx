"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Gate, Shell, Toast } from "@/components/ui";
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
  { title: "منابع خبری", description: "منابع دریافت خبر و زمان‌بندی آن‌ها", icon: "rss", href: "/sources", active: true },
  { title: "صف خبر", description: "بررسی و مدیریت پیش‌نویس‌ها", icon: "news", href: "/queue", active: true },
  { title: "استودیو هوش مصنوعی", description: "اتصال‌ها و پروفایل‌های پردازش", icon: "cpu", href: "/models", active: true },
    { title: "قوانین پرامپت", description: "دستورهای ترجمه و ویرایش خبر", icon: "spark", href: "/rules", active: true },
  { title: "مقصدها و قوانین", description: "مقصدها و مسیرهای انتشار", icon: "send", href: "/control", active: true },
  { title: "زمان‌بندی", description: "زمان‌بندی دریافت و انتشار", icon: "sliders", href: "/scheduler", active: true },
  { title: "کتابخانه رسانه", description: "فایل‌ها و دارایی‌های پروژه", icon: "archive", href: "/media", active: true },
  { title: "فعالیت و گزارش‌ها", description: "تاریخچه عملیات و رویدادها", icon: "archive", href: "/activity", active: true }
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
  if (loading && !project) return <main className="ws-loading" dir="rtl"><div className="ws-skeleton"><i/><i/><i/></div></main>;
  if (!project) return <main className="ws-project-missing" dir="rtl"><b>پروژه در دسترس نیست</b><p>{error || "این پروژه وجود ندارد یا دسترسی آن برای حساب تو فعال نیست."}</p><Link href="/">بازگشت به پروژه‌ها</Link></main>;

  const isManager = access?.role === "owner" || access?.role === "administrator";
  const currentStep = Math.max(0, steps.findIndex((step) => step.id === project.setup_step));

  return (
    <Shell
      title="نمای کلی پروژه"
      actions={
        <span className={`ws-status ws-status-${project.status}`}><i />{statusText(project.status)}</span>
      }
    >
      <div className="ws-project-body">
        {error && <div className="ws-error" role="alert"><Icon name="alert" size={14}/>{error}<button onClick={() => void load()}>تلاش مجدد</button></div>}
        <div className="ws-project-title-row">
          <div>
            <div className="ws-eyebrow">نمای کلی پروژه</div>
            <h1>{project.name}</h1>
            <p>{project.description || "فضای کاری مستقل برای مدیریت یک فرایند خبری."}</p>
          </div>
          <div className="ws-project-actions">
            {isManager && <Link href={`/projects/${project.id}/settings`}><Icon name="sliders" size={14}/>تنظیمات</Link>}
            <Link href={`/projects/${project.id}/members`}><Icon name="users" size={14}/>اعضای پروژه</Link>
          </div>
        </div>

        <div className="ws-project-stats">
          <div className="ws-project-stat"><small>وضعیت پروژه</small><b className="ws-stat-text">{statusText(project.status)}</b></div>
          <div className="ws-project-stat"><small>اعضای فعال</small><b>{Number(project.member_count || 0).toLocaleString("fa-IR")}</b></div>
          <div className="ws-project-stat"><small>منابع خبری</small><b>{Number(project.source_count || 0).toLocaleString("fa-IR")}</b></div>
          <div className="ws-project-stat"><small>در صف بررسی</small><b>{Number(project.pending_count || 0).toLocaleString("fa-IR")}</b></div>
        </div>

        {project.status !== "setup" ? (
          <section className="ws-project-panel">
            <div className="ws-panel-head"><div><h2>ابزارهای پروژه</h2><p>همه بخش‌ها در محدوده همین پروژه کار می‌کنند.</p></div><span className="ws-live-dot">{project.status === "active" ? "فعال" : "متوقف"}</span></div>
            <div className="ws-module-grid">
              {modules.map((item) => (
                <Link href={`/projects/${project.id}${item.href}`} className="ws-module-card" key={item.title}>
                  <span><Icon name={item.icon} size={16}/></span>
                  <div><b>{item.title}</b><small>{item.description}</small></div>
                  <Icon name="forward" size={13}/>
                </Link>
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
                const available = true;
                return (
                  <div className={`ws-setup-item${selected ? " is-current" : ""}`} key={step.id}>
                    <span>{index + 1}</span>
                    <div><b>{step.title}</b><small>{step.description}</small></div>
                    {step.id === "team" ? <Link href={`/projects/${project.id}/members`}>مدیریت اعضا</Link>
                      : step.id === "sources" ? <Link href={`/projects/${project.id}/sources`}>تنظیم منابع</Link>
                      : step.id === "destinations" ? <Link href={`/projects/${project.id}/control`}>مقصدها و قوانین</Link>
                      : step.id === "review" ? <Link href={`/projects/${project.id}/settings`}>مرور و فعال‌سازی</Link>
                      : step.id === "ai" ? <Link href={`/projects/${project.id}/models`}>تنظیم مدل‌ها</Link>
                      : selected && step.id === "identity" && isManager ? <button type="button" disabled={stepBusy} onClick={() => void saveStep("sources")}>{stepBusy ? "ذخیره…" : "شروع راه‌اندازی"}</button>
                      : !available ? <small>در مرحله بعد فعال می‌شود</small> : null}
                  </div>
                );
              })}
            </div>
            <p className="ws-setup-note">منبع و مقصد را تنظیم کن و کانکشن را منتشر کن. چت بازبینی اختیاری است. انتشار خودکار تا زمان فعال‌سازی صریح، خاموش می‌ماند.</p>
          </section>
        )}
      </div>
      {notice && <Toast tone="ok" message={notice} onClose={() => setNotice("")}/>}
    </Shell>
  );
}
