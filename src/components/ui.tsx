"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";

export type Tone = "neutral" | "ok" | "warn" | "err" | "info";

const NAV: { path: string; label: string; icon: IconName }[] = [
  { path: "", label: "نمای کلی پروژه", icon: "grid" },
  { path: "/sources", label: "منابع خبری", icon: "rss" },
  { path: "/queue", label: "صف خبر", icon: "news" },
  { path: "/models", label: "استودیو هوش مصنوعی", icon: "cpu" },
  { path: "/control", label: "مقصدها و قوانین", icon: "send" },
  { path: "/scheduler", label: "زمان‌بندی", icon: "sliders" },
  { path: "/media", label: "کتابخانه رسانه", icon: "archive" },
  { path: "/activity", label: "فعالیت و گزارش‌ها", icon: "layers" },
  { path: "/members", label: "اعضای پروژه", icon: "users" },
  { path: "/settings", label: "تنظیمات پروژه", icon: "key" }
];

export function Shell({ title, actions, flush, busy, barHidden, children }: {
  title: string;
  actions?: ReactNode;
  flush?: boolean;
  busy?: boolean;
  barHidden?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const projectMatch = pathname.match(/^\/projects\/([^/]+)/);
  const projectId = projectMatch ? decodeURIComponent(projectMatch[1]) : "content-engine";
  const [open, setOpen] = useState(false);

  useEffect(() => { setOpen(false); }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const projectHref = (path: string) => `/projects/${encodeURIComponent(projectId)}${path}`;
  const isActive = (href: string, exact = false) => exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="ce-app" data-nav={open ? "open" : "closed"} data-bar={barHidden ? "hidden" : "shown"}>
      {busy && <div className="ce-progress" aria-hidden="true" />}

      <aside className="ce-side" aria-label="ناوبری">
        <Link href={projectHref("")} className="ce-brand">
          <span className="ce-logo">CE</span>
          <span className="ce-brand-name"><b>مدیریت محتوا</b><span>Content Engine</span></span>
        </Link>
        <nav className="ce-nav">
          <span className="ce-nav-label">فضای پروژه</span>
          {NAV.map((item) => {
            const href = projectHref(item.path);
            return (
              <Link key={item.path} href={href} aria-current={isActive(href, item.path === "") ? "page" : undefined}>
                <Icon name={item.icon} size={16} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="ce-side-foot">
          <Link href="/">
            <span>همه پروژه‌ها</span>
            <Icon name="grid" size={15} />
          </Link>
        </div>
      </aside>

      <div className="ce-nav-scrim" onClick={() => setOpen(false)} />

      <div className="ce-main">
        <header className="ce-topbar">
          <button type="button" className="ce-icon-btn ce-burger" onClick={() => setOpen(true)} aria-label="باز کردن منو">
            <Icon name="menu" size={16} />
          </button>
          <nav className="ce-crumbs" aria-label="مسیر">
            <Link href="/" className="ce-crumb-hide">همه پروژه‌ها</Link>
            <i className="ce-crumb-hide">/</i>
            <Link href={projectHref("")} className="ce-crumb-hide">نمای کلی</Link>
            <i className="ce-crumb-hide">/</i>
            <b>{title}</b>
          </nav>
          {actions && <div className="ce-topbar-actions">{actions}</div>}
        </header>
        <main className={`ce-content${flush ? " is-flush" : ""}`}>{children}</main>
      </div>
    </div>
  );
}

export function Gate() {
  return (
    <main className="ce-gate" dir="rtl">
      <div className="ce-gate-card">
        <span className="ce-gate-icon"><Icon name="lock" size={18} /></span>
        <p className="ce-kicker">Content Engine</p>
        <h1>این فضا برای مدیر خبر است.</h1>
        <p>پنل را از منوی ربات تلگرام باز کن تا هویت مدیر به‌صورت امن تأیید شود.</p>
        <Link href="/" className="ce-btn">بازگشت به پروژه‌ها</Link>
      </div>
    </main>
  );
}

export function Badge({ tone = "neutral", dot, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) {
  return (
    <span className="ce-badge" data-tone={tone}>
      {dot && <i className="ce-dot" />}
      {children}
    </span>
  );
}

export function Card({ title, description, actions, footer, flush, children }: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  footer?: ReactNode;
  flush?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="ce-card">
      {(title || actions) && (
        <header className="ce-card-head">
          <div>
            {title && <h2>{title}</h2>}
            {description && <p>{description}</p>}
          </div>
          {actions && <div className="ce-card-actions">{actions}</div>}
        </header>
      )}
      <div className={`ce-card-body${flush ? " is-flush" : ""}`}>{children}</div>
      {footer && <footer className="ce-card-foot">{footer}</footer>}
    </section>
  );
}

export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="ce-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <p>{note}</p>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="ce-field">
      <span className="ce-label">{label}{hint && <small>{hint}</small>}</span>
      {children}
    </label>
  );
}

export function Switch({ checked, onChange, disabled, label, ariaLabel }: {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  label?: ReactNode;
  ariaLabel?: string;
}) {
  return (
    <label className="ce-switch" data-disabled={disabled || undefined}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="ce-switch-track" />
      {label && <span className="ce-switch-label">{label}</span>}
    </label>
  );
}

export function Empty({ title, icon = "layers", children }: { title: string; icon?: IconName; children?: ReactNode }) {
  return (
    <div className="ce-empty">
      <span className="ce-empty-icon"><Icon name={icon} size={16} /></span>
      <b>{title}</b>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="ce-skel-list" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div className="ce-skel-row" key={index}>
          <i className="ce-skel" style={{ width: "30%" }} />
          <i className="ce-skel" style={{ width: "84%", height: 14 }} />
          <i className="ce-skel" style={{ width: "52%" }} />
        </div>
      ))}
    </div>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <div className="ce-alert" role="alert">
      <Icon name="alert" size={15} />
      <div>{children}</div>
    </div>
  );
}

export function Toast({ tone, message, onClose }: { tone: "ok" | "error"; message: string; onClose: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, tone === "error" ? 8000 : 3400);
    return () => window.clearTimeout(timer);
  }, [message, tone]);

  return (
    <div className="ce-toast" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      <Icon name={tone === "error" ? "alert" : "check"} size={15} />
      <span>{message}</span>
      <button type="button" className="ce-toast-x" onClick={onClose} aria-label="بستن"><Icon name="x" size={13} /></button>
    </div>
  );
}

export function Modal({ open, onClose, title, description, size = "md", onSubmit, footer, children }: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: "sm" | "md" | "lg";
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  const inner = (
    <>
      {children && <div className="ce-modal-body">{children}</div>}
      {footer && <footer className="ce-modal-foot">{footer}</footer>}
    </>
  );

  return (
    <div className="ce-modal-root">
      <div className="ce-scrim" onClick={onClose} />
      <div className="ce-modal" data-size={size} role="dialog" aria-modal="true" aria-label={title}>
        <header className="ce-modal-head">
          <div>
            <h3>{title}</h3>
            {description && <p>{description}</p>}
          </div>
          <button type="button" className="ce-icon-btn" onClick={onClose} aria-label="بستن"><Icon name="x" size={15} /></button>
        </header>
        {onSubmit
          ? <form className="ce-modal-form" onSubmit={onSubmit}>{inner}</form>
          : <div className="ce-modal-form">{inner}</div>}
      </div>
    </div>
  );
}

type ConfirmOptions = { title: string; description?: string; confirmLabel?: string; danger?: boolean };

export function useConfirm() {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (value: boolean) => void }) | null>(null);

  const ask = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setState({ ...options, resolve })),
    []
  );

  const finish = (value: boolean) => {
    state?.resolve(value);
    setState(null);
  };

  const dialog = (
    <Modal
      open={Boolean(state)}
      onClose={() => finish(false)}
      size="sm"
      title={state?.title || ""}
      description={state?.description}
      footer={
        <>
          <button type="button" className="ce-btn" onClick={() => finish(false)}>انصراف</button>
          <button type="button" className={`ce-btn ${state?.danger ? "ce-btn-danger-solid" : "ce-btn-primary"}`} onClick={() => finish(true)}>
            {state?.confirmLabel || "تأیید"}
          </button>
        </>
      }
    />
  );

  return { ask, dialog };
}