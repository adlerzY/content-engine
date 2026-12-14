"use client";

import { DeskHeader } from "@/components/desk-header";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { Alert, Gate, Shell, Skeleton } from "@/components/ui";
import { apiFetch } from "@/lib/client-api";
import { useTelegram } from "@/lib/use-telegram";

type Project = {
  id: string;
  slug: string;
  name: string;
  description: string;
  kind: "news" | "gaming" | "technology" | "mixed";
  icon: string;
  logo_url?: string | null;
  status: "setup" | "active" | "paused" | "archived";
  member_count: number;
  source_count: number;
  pending_count: number;
};

const KIND_LABEL: Record<Project["kind"], string> = {
  mixed: "اخبار ترکیبی",
  gaming: "اخبار بازی",
  technology: "اخبار تکنولوژی",
  news: "فرایند خبری"
};

function projectIcon(value: string): IconName {
  if (value === "cpu") return "cpu";
  if (value === "workflow") return "sliders";
  if (value === "radio") return "rss";
  if (value === "gamepad-2") return "news";
  return "layers";
}

function statusText(status: Project["status"]) {
  if (status === "active") return "فعال";
  if (status === "paused") return "متوقف";
  if (status === "archived") return "بایگانی";
  return "در حال راه‌اندازی";
}

const fa = (value: number) => Number(value || 0).toLocaleString("fa-IR");

export function WorkspaceProjectsClient() {
  const { initData, status: telegramStatus } = useTelegram();
  const [projects, setProjects] = useState<Project[]>([]);
  const [role, setRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"grid" | "list">("list");

  useEffect(() => {
    try {
      if (localStorage.getItem("ce:view") === "grid") setView("grid");
    } catch { /* storage unavailable */ }
  }, []);

  const load = useCallback(async () => {
    if (!initData) return;
    setLoading(true);
    try {
      const result = await apiFetch<{ projects: Project[]; workspaceRole: string | null }>("/api/workspace/projects", { initData });
      setProjects(result.projects || []);
      setRole(result.workspaceRole || null);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
    }
  }, [initData]);

  useEffect(() => { void load(); }, [load]);

  function changeView(next: "grid" | "list") {
    setView(next);
    try { localStorage.setItem("ce:view", next); } catch { /* storage unavailable */ }
  }

  const visible = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    const group = projects.filter((item) => filter === "all" || (filter === "pending" ? item.pending_count > 0 : item.status === filter));
    return needle
      ? group.filter((item) => `${item.name} ${item.slug} ${item.description}`.toLocaleLowerCase().includes(needle))
      : group;
  }, [projects, search, filter]);
  const { active, pending, sources, withNews, paused } = useMemo(() => {
    const totals = { active: 0, pending: 0, sources: 0, withNews: 0, paused: 0 };
    for (const project of projects) {
      if (project.status === "active") totals.active++;
      if (project.status === "paused") totals.paused++;
      if (project.pending_count > 0) totals.withNews++;
      totals.pending += Number(project.pending_count);
      totals.sources += Number(project.source_count);
    }
    return totals;
  }, [projects]);

  const manager = role === "owner" || role === "administrator";

  if (telegramStatus === "outside") return <Gate />;

  return (
    <Shell title="پروژه‌ها" busy={loading}>
      <div className="ce-page nd-workspace">
        <DeskHeader title="پروژه‌های تحریریه"
          actions={<>
            {manager && <Link className="ce-btn ce-btn-primary" href="/workspace/new"><Icon name="plus" size={17}/>پروژهٔ جدید</Link>}
            <button type="button" className="ce-icon-btn" onClick={() => void load()} disabled={loading} aria-label="تازه‌سازی" title="تازه‌سازی"><Icon name="refresh" size={16}/></button>
          </>}>
          {projects.length > 0 ? <><span>{fa(active)} پروژهٔ فعال</span><span>{fa(sources)} منبع</span><span>{fa(pending)} خبر در صف</span></> :
            loading ? "دریافت پروژه‌ها…" : error ? "دریافت پروژه‌ها ناموفق بود" : "هنوز پروژه‌ای ثبت نشده است."}
        </DeskHeader>
        {projects.length > 0 && <div className="nd-project-tools">
          <div className="nd-tabs" role="group" aria-label="فیلتر پروژه">
            {[["all", "همه", projects.length], ["active", "فعال", active], ["pending", "دارای خبر", withNews], ["paused","متوقف", paused]].map(([key,label,count]) =>
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(String(key))}>{label}<small>{fa(Number(count))}</small></button>)}
          </div>
          <label className="vc-search">
            <Icon name="search" size={17} />
            <input type="search" aria-label="جست‌وجوی پروژه" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="جست‌وجوی پروژه…" />
          </label>
          <div className="ce-seg" role="group" aria-label="نمای پروژه‌ها">
            <button type="button" aria-pressed={view === "grid"} aria-label="شبکه" title="شبکه" onClick={() => changeView("grid")}><Icon name="grid" size={17}/></button>
            <button type="button" aria-pressed={view === "list"} aria-label="فهرست" title="فهرست" onClick={() => changeView("list")}><Icon name="menu" size={17}/></button>
          </div>
        </div>}

        {error && <Alert>{error}</Alert>}

        <div className="vc-scroll">
          {loading && projects.length === 0 ? (
            <div className="ce-card"><Skeleton rows={3} /></div>
          ) : error && !projects.length ? null : visible.length === 0 ? (
            <div className="vc-empty">
              <span className="ce-empty-icon"><Icon name="layers" size={20} /></span>
              <b>{(search.trim() || filter !== "all") ? "پروژه‌ای پیدا نشد" : "هنوز پروژه‌ای ندارید"}</b>
              <p>{(search.trim() || filter !== "all") ? "عبارت یا فیلتر دیگری را امتحان کن." : "برای شروع، اولین پروژه را بساز."}</p>
              {projects.length > 0 && <button className="ce-btn" onClick={() => { setSearch(""); setFilter("all"); }}>نمایش همه</button>}
              {manager && !projects.length && <Link className="ce-btn ce-btn-primary" href="/workspace/new">ساخت پروژه</Link>}
            </div>
          ) : (
            <div className={view === "grid" ? "vc-grid" : "vc-list"}>
              {visible.map((project) => (
                <article className="vc-card" key={project.id} data-kind={project.kind}>
                  <div className="vc-card-top">
                    <span className="vc-mark">
                      <Icon name={projectIcon(project.icon)} size={19} />
                      {project.logo_url && <img src={project.logo_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
                    </span>
                    <span className="vc-name">
                      <b><Link href={`/projects/${project.id}`} prefetch={false}><bdi>{project.name}</bdi></Link></b>
                      <small>{KIND_LABEL[project.kind]}</small>
                    </span>
                    <span className="vc-state" data-status={project.status}><i />{statusText(project.status)}</span>
                  </div>
                  <p className="vc-desc">{project.description || project.slug}</p>
                  <div className="vc-meta">
                    <span><Icon name="rss" size={13} />{fa(project.source_count)} منبع</span>
                    <Link className="nd-queue-link" aria-label={`میز خبر ${project.name}، ${fa(project.pending_count)} در صف`} href={`/projects/${project.id}/queue`} prefetch={false}><Icon name="inbox" size={15}/>{project.pending_count ? fa(project.pending_count) + " در صف" : "میز خبر"}</Link>
                    <span><Icon name="users" size={13} />{fa(project.member_count)} عضو</span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </Shell>
  );
}
