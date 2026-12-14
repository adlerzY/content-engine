"use client";

import { DeskMark } from "./identity";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { Gate } from "@/components/ui";
import { FrameContext } from "@/components/frame-context";
import type { FrameMeta } from "@/components/frame-context";
import { apiFetch, useResource } from "@/lib/client-api";
import { LOGOUT_SIGNAL, useTelegram } from "@/lib/use-telegram";
import "@/styles/vercel.css";

const SectionFinder = dynamic(() => import("./section-finder"), { ssr: false });

export type NavItem = { path: string; label: string; icon: IconName; exact?: boolean };
type NavGroup = { label: string; items: NavItem[] };
type FrameConfig = {
  base: string;
  groups: NavGroup[];
  tabs: NavItem[];
  brand: { name: string; sub: string };
  footer?: { href: string; label: string; icon: IconName };
  rel: (pathname: string) => string;
  flush?: (rel: string) => boolean;
};
type ProjectInfo = { project?: { name: string; status: string } };

const ACCENTS: Record<string, { label: string; brand: string; ink: string; soft: string }> = {
  mint: { label: "نعنایی", brand: "#93d9c2", ink: "#0c2b26", soft: "rgba(147,217,194,.10)" },
  amber: { label: "کهربایی", brand: "#f2b84b", ink: "#20160a", soft: "rgba(242, 184, 75, 0.13)" },
  emerald: { label: "زمردی", brand: "#4cd3a1", ink: "#06231a", soft: "rgba(76, 211, 161, 0.13)" },
  sky: { label: "آسمانی", brand: "#6fa8ff", ink: "#071a33", soft: "rgba(111, 168, 255, 0.13)" },
  violet: { label: "بنفش", brand: "#a78bfa", ink: "#1b1033", soft: "rgba(167, 139, 250, 0.13)" },
  rose: { label: "گلی", brand: "#fb7185", ink: "#330a12", soft: "rgba(251, 113, 133, 0.13)" }
};

const EMPTY_META: FrameMeta = { path: "", title: "", busy: false, hidden: false };

const PROJECT_GROUPS: NavGroup[] = [
  { label: "", items: [{ path: "", label: "نمای کلی", icon: "grid", exact: true }] },
  {
    label: "کار روزانه",
    items: [
      { path: "/queue", label: "میز خبر", icon: "inbox" },
      { path: "/sources", label: "منابع خبری", icon: "rss" },
      { path: "/media-jobs", label: "کارهای رسانه", icon: "clock" }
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

const PROJECT_TABS: NavItem[] = [
  { path: "/queue", label: "میز خبر", icon: "inbox" },
  { path: "/sources", label: "منابع", icon: "rss" },
  { path: "/control", label: "مقصدها", icon: "send" },
  { path: "/models", label: "هوش مصنوعی", icon: "cpu" }
];

const WORKSPACE_GROUPS: NavGroup[] = [
  {
    label: "",
    items: [
      { path: "/", label: "پروژه‌ها", icon: "layers", exact: true },
      { path: "/workspace/new", label: "پروژه جدید", icon: "plus" }
    ]
  },
  {
    label: "تنظیمات همگانی",
    items: [
      { path: "/workspace/rules", label: "قوانین پرامپت", icon: "spark" },
      { path: "/workspace/settings", label: "دسترسی‌ها", icon: "users" }
    ]
  }
];

function projectRel(pathname: string): string {
  const stripped = pathname.replace(/^\/projects\/[^/]+/, "").replace(/^\/desk/, "").replace(/\/+$/, "");
  return pathname.startsWith("/desk") && stripped === "" ? "/queue" : stripped;
}

function workspaceRel(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

function isActive(rel: string, item: NavItem): boolean {
  return item.exact ? rel === item.path : rel === item.path || rel.startsWith(`${item.path}/`);
}

function statusText(status?: string): string {
  if (status === "active") return "فعال";
  if (status === "paused") return "متوقف";
  if (status === "archived") return "بایگانی";
  return status ? "در حال راه‌اندازی" : "";
}

function AppFrame({ cfg, children }: { cfg: FrameConfig; children: ReactNode }) {
  const { status, initData } = useTelegram();
  const [finding, setFinding] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  async function signOut() {
    setLeaving(true);
    setLogoutFailed(false);
    try {
      const result = await fetch("/api/auth/logout", { method: "POST", headers: { "x-telegram-init-data": initData } });
      if (!result.ok && result.status !== 403) throw new Error();
      if (result.ok) {
        try { localStorage.setItem(LOGOUT_SIGNAL, String(Date.now())); } catch { /* storage unavailable */ }
      }
      window.location.replace("/");
    } catch {
      setLeaving(false);
      setLogoutFailed(true);
    }
  }
  const pathname = usePathname() ?? "";
  const [meta, setMetaState] = useState<FrameMeta>(EMPTY_META);
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [accent, setAccent] = useState("mint");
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

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ce:nav");
      setCollapsed(saved === null ? window.innerWidth < 1180 : saved === "1");
      const savedAccent = localStorage.getItem("ce:accent");
      if (savedAccent && ACCENTS[savedAccent]) setAccent(savedAccent);
    } catch {
      setCollapsed(window.innerWidth < 1180);
    }
  }, []);

  useEffect(() => {
    const preset = ACCENTS[accent] || ACCENTS.mint;
    const style = document.documentElement.style;
    style.setProperty("--brand", preset.brand);
    style.setProperty("--brand-ink", preset.ink);
    style.setProperty("--brand-soft", preset.soft);
  }, [accent]);

  useEffect(() => {
    setMenuOpen(false);
    setFinding(false);
    contentRef.current?.scrollTo({ top: 0 });
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  useEffect(() => {
    if (status === "outside" || status === "connecting") return;
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.code !== "KeyK" || event.altKey || event.shiftKey) return;
      if (document.querySelector('.ce-modal-root') || menuOpen) return;
      event.preventDefault();
      setFinding((open) => !open);
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [status, menuOpen]);

  function toggleMenu() {
    if (window.matchMedia("(max-width: 859px)").matches) {
      setMenuOpen((value) => !value);
      return;
    }
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem("ce:nav", next ? "1" : "0"); } catch { /* storage unavailable */ }
  }

  function pickAccent(key: string) {
    setAccent(key);
    try { localStorage.setItem("ce:accent", key); } catch { /* storage unavailable */ }
  }

  if (status === "outside") return <Gate />;
  if (status === "connecting") return <main className="ce-gate" role="status">بررسی دسترسی…</main>;

  const rel = cfg.rel(pathname);
  const allItems = cfg.groups.flatMap((group) => group.items);
  const flush = cfg.flush ? cfg.flush(rel) : false;
  const current = meta.path === pathname ? meta : null;
  const hidden = current?.hidden ?? false;
  const busy = current?.busy ?? false;
  const title = current?.title || allItems.find((item) => isActive(rel, item))?.label || "";

  return (
    <FrameContext.Provider value={api}>
      <div
        className="ce-app"
        data-menu={menuOpen ? "open" : "closed"}
        data-collapsed={collapsed ? "true" : "false"}
        data-hidden={hidden ? "true" : undefined}
        dir="rtl"
      >
        {busy && <div className="ce-progress" aria-hidden="true" />}

        <aside className="ce-side" aria-label="ناوبری">
          <Link prefetch={false} href={cfg.footer?.href || "/"} className="ce-proj" title={cfg.brand.name}>
            <span className="ce-logo"><DeskMark /></span>
            <span className="ce-proj-text">
              <b>{cfg.brand.name}</b>
              <small>{cfg.brand.sub}</small>
            </span>
          </Link>
          <nav className="ce-nav">
            {cfg.groups.map((group, index) => (
              <div className="ce-nav-group" key={group.label || index}>
                {group.label && <span className="ce-nav-label">{group.label}</span>}
                {group.items.map((item) => (
                  <Link
                    key={item.path || "root"}
                    href={`${cfg.base}${item.path}`}
                    prefetch={false}
                    title={item.label}
                    aria-current={isActive(rel, item) ? "page" : undefined}
                  >
                    <Icon name={item.icon} size={19} />
                    <span>{item.label}</span>
                  </Link>
                ))}
              </div>
            ))}
          </nav>
          <details className="nd-theme">
            <summary><span/>رنگ محیط</summary>
          <div className="ce-swatches" role="group" aria-label="رنگ تم">
            {Object.entries(ACCENTS).map(([key, preset]) => (
              <button
                key={key}
                type="button"
                className="ce-swatch"
                style={{ background: preset.brand }}
                aria-label={preset.label}
                aria-pressed={accent === key}
                onClick={() => pickAccent(key)}
              />
            ))}
          </div>
          </details>
          {cfg.footer && (
            <div className="ce-side-foot">
              <Link prefetch={false} href={cfg.footer.href} title={cfg.footer.label}>
                <Icon name={cfg.footer.icon} size={19} />
                <span>{cfg.footer.label}</span>
              </Link>
            </div>
          )}
        </aside>
        <div className="ce-nav-scrim" onClick={() => setMenuOpen(false)} />

        <header className="ce-topbar">
          <button type="button" className="ce-icon-btn ce-menu-btn" onClick={toggleMenu} aria-label="منو" aria-expanded={menuOpen || !collapsed}>
            <Icon name="menu" size={18} />
          </button>
          <div className="ce-top-title">
            <Link prefetch={false} href={cfg.base || "/"} className="ce-crumb">{cfg.brand.name}</Link>
            <i>/</i>
            <b>{title}</b>
          </div>
          <div className="ce-topbar-actions" ref={setActionsEl} />
          <button type="button" className="nd-find-trigger" aria-label="رفتن به بخش" title="رفتن به بخش (Ctrl+K)"
            aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={() => setFinding(true)}>
            <Icon name="search" size={16}/><span>رفتن به بخش</span><kbd dir="ltr">Ctrl K</kbd>
          </button>
          {cfg.base && <Link prefetch={false} className="ce-icon-btn nd-home" href="/" title="همهٔ پروژه‌ها" aria-label="همهٔ پروژه‌ها"><Icon name="layers" size={18}/></Link>}
          {initData.startsWith("web.") && (
            <button type="button" className="ce-btn ce-btn-sm nd-sign-out" onClick={signOut} disabled={leaving} title="خروج از حساب">
              <Icon name="power" size={15} />{logoutFailed ? "تلاش مجدد برای خروج" : "خروج"}
            </button>
          )}
        </header>

        {finding && <SectionFinder close={() => setFinding(false)} items={[
          ...allItems.map((item) => ({ ...item, path: cfg.base + item.path })),
          ...(cfg.footer ? [{ path: cfg.footer.href, label: cfg.footer.label, icon: cfg.footer.icon }] : [])
        ]}/>}
        <main ref={contentRef} className="ce-content" data-flush={flush ? "true" : undefined}>
          {children}
        </main>

        <nav className="ce-tabbar" aria-label="میان‌بر">
          {cfg.tabs.map((item) => (
            <Link prefetch={false} key={item.path || "root"} href={`${cfg.base}${item.path}`} aria-current={isActive(rel, item) ? "page" : undefined}>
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

export function ProjectFrame({ projectId, children }: { projectId: string; children: ReactNode }) {
  const { initData } = useTelegram();
  const project = useResource<ProjectInfo>(
    initData ? `project:${projectId}` : null,
    () => apiFetch<ProjectInfo>(`/api/workspace/projects/${encodeURIComponent(projectId)}`, { initData }),
    60_000
  );
  const name = project.data?.project?.name || "";
  const state = project.data?.project?.status;
  const base = `/projects/${encodeURIComponent(projectId)}`;

  const cfg = useMemo<FrameConfig>(() => ({
    base,
    groups: PROJECT_GROUPS,
    tabs: PROJECT_TABS,
    brand: { name: name || "پروژه", sub: statusText(state) || "پروژه" },
    footer: { href: "/", label: "همه پروژه‌ها", icon: "layers" },
    rel: projectRel,
    flush: (rel) => rel === "/queue"
  }), [base, name, state]);

  return <AppFrame cfg={cfg}>{children}</AppFrame>;
}

const WORKSPACE_CFG: FrameConfig = {
  base: "",
  groups: WORKSPACE_GROUPS,
  tabs: WORKSPACE_GROUPS.flatMap((group) => group.items),
  brand: { name: "میز خبر", sub: "فضای کاری" },
  rel: workspaceRel
};

export function WorkspaceFrame({ children }: { children: ReactNode }) {
  return <AppFrame cfg={WORKSPACE_CFG}>{children}</AppFrame>;
}
