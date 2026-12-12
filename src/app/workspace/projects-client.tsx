"use client";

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
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");

  useEffect(() => {
    try {
      if (localStorage.getItem("ce:view") === "list") setView("list");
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
    return needle
      ? projects.filter((item) => `${item.name} ${item.slug} ${item.description}`.toLocaleLowerCase().includes(needle))
      : projects;
  }, [projects, search]);

  const manager = role === "owner" || role === "administrator";

  if (telegramStatus === "outside") return <Gate />;

  return (
    <Shell title="پروژه‌ها" busy={loading}>
      <div className="ce-page">
        <div className="ce-page-head">
          <div>
            <h1>پروژه‌ها</h1>
            <p>هر پروژه یک فرایند مستقل با منابع، مقصدها و اعضای خودش است.</p>
          </div>
          {manager && (
            <div className="ce-page-actions">
              <Link className="ce-btn ce-btn-primary" href="/workspace/new">
                <Icon name="plus" size={14} />
                پروژه جدید
              </Link>
            </div>
          )}
        </div>

        <div className="vc-tools">
          <label className="vc-search">
            <Icon name="search" size={17} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="جست‌وجوی پروژه…" />
          </label>
          <div className="ce-seg" role="tablist" aria-label="نمای نمایش">
            <button type="button" role="tab" aria-selected={view === "grid"} onClick={() => changeView("grid")}>شبکه</button>
            <button type="button" role="tab" aria-selected={view === "list"} onClick={() => changeView("list")}>فهرست</button>
          </div>
        </div>

        {error && <Alert>{error}</Alert>}

        <div className="vc-scroll">
          {loading && projects.length === 0 ? (
            <div className="ce-card"><Skeleton rows={3} /></div>
          ) : visible.length === 0 ? (
            <div className="vc-empty">
              <span className="ce-empty-icon"><Icon name="layers" size={20} /></span>
              <b>{search.trim() ? "پروژه‌ای پیدا نشد" : "هنوز پروژه‌ای ندارید"}</b>
              <p>{search.trim() ? "عبارت دیگری را جست‌وجو کن." : "برای شروع، اولین پروژه را بساز."}</p>
              {manager && !search.trim() && <Link className="ce-btn ce-btn-primary" href="/workspace/new">ساخت پروژه</Link>}
            </div>
          ) : (
            <div className={view === "grid" ? "vc-grid" : "vc-list"}>
              {visible.map((project) => (
                <Link className="vc-card" href={`/projects/${project.id}`} key={project.id}>
                  <div className="vc-card-top">
                    <span className="vc-mark">
                      <Icon name={projectIcon(project.icon)} size={19} />
                      {project.logo_url && <img src={project.logo_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
                    </span>
                    <span className="vc-name">
                      <b>{project.name}</b>
                      <small>{KIND_LABEL[project.kind]}</small>
                    </span>
                    <span className="vc-state" data-status={project.status}><i />{statusText(project.status)}</span>
                  </div>
                  <p className="vc-desc">{project.description || "بدون توضیحات"}</p>
                  <div className="vc-meta">
                    <span><Icon name="rss" size={13} />{fa(project.source_count)} منبع</span>
                    <span><Icon name="news" size={13} />{fa(project.pending_count)} در صف</span>
                    <span><Icon name="users" size={13} />{fa(project.member_count)} عضو</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </Shell>
  );
}