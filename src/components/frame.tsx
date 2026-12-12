"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { Gate } from "@/components/ui";
import { FrameContext } from "@/components/frame-context";
import type { FrameMeta } from "@/components/frame-context";
import { apiFetch, useResource } from "@/lib/client-api";
import { useTelegram } from "@/lib/use-telegram";

type NavItem = { path: string; label: string; icon: IconName };
type ProjectInfo = { project?: { name: string; status: string } };

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  { label: "", items: [{ path: "", label: "نمای کلی", icon: "grid" }] },
  {
    label: "کار روزانه",
    items: [
      { path: "/queue", label: "میز خبر", icon: "inbox" },
      { path: "/sources", label: "منابع خبری", icon: "rss" }
    ]
  },
  {
    label: "پیکربندی",
    items: [
      { path: "/models", label: "هوش مصنوعی", icon: "cpu" },
            { path: "/rules", label: "قوانین پرامپت", icon: "spark" },
      { path: "/control", label: "مقصدها و قوانین", icon: "send" },
      { path: "/scheduler", label: "زمان‌بندی", icon: "clock" },
      { path: "/media", label: "رسانه", icon: "image" }
    ]
  },
  {
    label: "مدیریت",
    items: [
      { path: "/activity", label: "گزارش‌ها", icon: "layers" },
      { path: "/members", label: "اعضا", icon: "users" },
      { path: "/settings", label: "تنظیمات پروژه", icon: "key" }
    ]
  }
];

const TAB_ITEMS: NavItem[] = [
  { path: "/queue", label: "میز خبر", icon: "inbox" },
  { path: "/sources", label: "منابع", icon: "rss" },
  { path: "/control", label: "مقصدها", icon: "send" },
  { path: "/models", label: "هوش مصنوعی", icon: "cpu" }
];

const ALL_ITEMS = NAV_GROUPS.flatMap((group) => group.items);
const EMPTY_META: FrameMeta = { path: "", title: "", busy: false, hidden: false };

/** `/projects/x/queue` and legacy `/desk/queue` both resolve to `/queue`. */
function relativePath(pathname: string): string {
  const stripped = pathname.replace(/^\/projects\/[^/]+/, "").replace(/^\/desk/, "").replace(/\/+$/, "");
  return pathname.startsWith("/desk") && stripped === "" ? "/queue" : stripped;
}

function isActive(rel: string, path: string): boolean {
  return path === "" ? rel === "" : rel === path || rel.startsWith(`${path}/`);
}

function statusText(status?: string): string {
  if (status === "active") return "فعال";
  if (status === "paused") return "متوقف";
  if (status === "archived") return "بایگانی";
  return status ? "در حال راه‌اندازی" : "";
}

export function ProjectFrame({ projectId, children }: { projectId: string; children: ReactNode }) {
  const { initData, status } = useTelegram();
  const pathname = usePathname() ?? "";
  const [meta, setMetaState] = useState<FrameMeta>(EMPTY_META);
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const contentRef = useRef<HTMLElement>(null);

  const setMeta = useCallback((next: FrameMeta) => {
    setMetaState((previous) =>
      previous.path === next.path && previous.title === next.title &&
      previous.busy === next.busy && previous.hidden === next.hidden
        ? previous
        : next
    );
  }, []);
  const api = useMemo(() => ({ setMeta, actionsEl }), [setMeta, actionsEl]);

  const project = useResource<ProjectInfo>(
    initData ? `project:${projectId}` : null,
    () => apiFetch<ProjectInfo>(`/api/workspace/projects/${encodeURIComponent(projectId)}`, { initData }),
    60_000
  );

  useEffect(() => {
    setMenuOpen(false);
    contentRef.current?.scrollTo({ top: 0 });
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  if (status === "outside") return <Gate />;

  const rel = relativePath(pathname);
  const flush = rel === "/queue";
  const current = meta.path === pathname ? meta : null;
  const hidden = current?.hidden ?? false;
  const busy = current?.busy ?? false;
  const title = current?.title || ALL_ITEMS.find((item) => isActive(rel, item.path))?.label || "";
  const base = `/projects/${encodeURIComponent(projectId)}`;
  const name = project.data?.project?.name || "";
  const mark = Array.from(name.trim())[0]?.toUpperCase() || "CE";

  return (
    <FrameContext.Provider value={api}>
      <div className="ce-app" data-menu={menuOpen ? "open" : "closed"} data-hidden={hidden ? "true" : undefined} dir="rtl">
        {busy && <div className="ce-progress" aria-hidden="true" />}

        <aside className="ce-side" aria-label="ناوبری">
          <Link href="/" className="ce-proj" title="همه پروژه‌ها">
            <span className="ce-logo">{mark}</span>
            <span className="ce-proj-text">
              <b>{name || "پروژه"}</b>
              <small>{statusText(project.data?.project?.status) || "همه پروژه‌ها"}</small>
            </span>
          </Link>
          <nav className="ce-nav">
            {NAV_GROUPS.map((group, index) => (
              <div className="ce-nav-group" key={group.label || index}>
                {group.label && <span className="ce-nav-label">{group.label}</span>}
                {group.items.map((item) => (
                  <Link
                    key={item.path}
                    href={`${base}${item.path}`}
                    title={item.label}
                    aria-current={isActive(rel, item.path) ? "page" : undefined}
                  >
                    <Icon name={item.icon} size={19} />
                    <span>{item.label}</span>
                  </Link>
                ))}
              </div>
            ))}
          </nav>
          <div className="ce-side-foot">
            <Link href="/" title="همه پروژه‌ها">
              <Icon name="layers" size={19} />
              <span>همه پروژه‌ها</span>
            </Link>
          </div>
        </aside>
        <div className="ce-nav-scrim" onClick={() => setMenuOpen(false)} />

        <header className="ce-topbar">
          <div className="ce-top-title">
            {name && <><span className="ce-crumb">{name}</span><i>/</i></>}
            <b>{title}</b>
          </div>
          <div className="ce-topbar-actions" ref={setActionsEl} />
        </header>

        <main ref={contentRef} className="ce-content" data-flush={flush ? "true" : undefined}>
          {children}
        </main>

        <nav className="ce-tabbar" aria-label="میان‌بر">
          {TAB_ITEMS.map((item) => (
            <Link key={item.path} href={`${base}${item.path}`} aria-current={isActive(rel, item.path) ? "page" : undefined}>
              <Icon name={item.icon} size={22} />
              <span>{item.label}</span>
            </Link>
          ))}
          <button type="button" onClick={() => setMenuOpen(true)} aria-label="منوی کامل">
            <Icon name="menu" size={22} />
            <span>منو</span>
          </button>
        </nav>
      </div>
    </FrameContext.Provider>
  );
}