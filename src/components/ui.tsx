"use client";

import { DeskMark } from "./identity";
import Link from "next/link";
import { useTelegram } from "@/lib/use-telegram";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons";
import { useFrame } from "@/components/frame-context";

export type Tone = "neutral" | "ok" | "warn" | "err" | "info";

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function Shell({ title, actions, busy, barHidden, children }: {
  title: string;
  actions?: ReactNode;
  flush?: boolean;
  busy?: boolean;
  barHidden?: boolean;
  children: ReactNode;
}) {
  const frame = useFrame();
  const pathname = usePathname() ?? "";
  const setMeta = frame?.setMeta;

  useIsoLayoutEffect(() => {
    setMeta?.({ path: pathname, title: title ?? "", busy: Boolean(busy), hidden: Boolean(barHidden) });
  }, [setMeta, pathname, title, busy, barHidden]);

  return (
    <>
      {actions && frame?.actionsEl ? createPortal(actions, frame.actionsEl) : null}
      {children}
    </>
  );
}

const loginMessages: Record<string, string> = {
  denied: "برای این حساب دسترسی فعالی پیدا نشد. از مدیر میز خبر بخواه عضویتت را بررسی کند.",
  mini: "ارتباط با مینی‌اپ برقرار نشد. دوباره از داخل تلگرام باز کن.",
  expired: "زمان ورود تمام شد. دوباره وارد شو.",
  cancelled: "ورود لغو شد.",
  limit: "تعداد درخواست‌های ورود زیاد است. یک دقیقه دیگر تلاش کن.",
  invalid: "تلگرام نتوانست این ورود را تأیید کند. دوباره تلاش کن.",
  unavailable: "ارتباط با سرویس ورود برقرار نشد."
};

export function Gate() {
  const { webAvailable, issue } = useTelegram();
  return (
    <main className="ce-gate" dir="rtl">
      <section className="nd-entry-panel">
        <div className="ce-gate-card">
        <div className="nd-wordmark"><span className="ce-logo"><DeskMark /></span>میز خبر</div>
        <h1>ورود به تحریریه</h1>
        {issue !== "unavailable" && issue !== "mini" && <p>{webAvailable
          ? "با همان حساب تلگرامی وارد شو که برای پروژه دعوت شده‌ای."
          : "برای دسترسی به پروژه‌ها مینی‌اپ را از منوی ربات تلگرام باز کن. ورود وب در این نشانی فعال نیست."}</p>}
        {issue && Object.hasOwn(loginMessages, issue) && <div role="alert" className="ce-note-err">{loginMessages[issue]}</div>}
        {webAvailable && (
          <form method="post" action="/api/auth/login" className="ce-btn-block">
            <button type="submit" className="ce-btn ce-btn-primary ce-btn-block"><Icon name="send" size={18} />ورود با تلگرام</button>
          </form>
        )}
        {(issue === "unavailable" || issue === "mini") && <button className="ce-btn" onClick={() => location.reload()}>تلاش مجدد</button>}
        <Link href="/demo" prefetch={false} className="ce-btn ce-btn-block">دیدن دموی میز خبر <Icon name="forward" size={16}/></Link>
        </div>
      </section>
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
      <span className="ce-empty-icon"><Icon name={icon} size={18} /></span>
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

export function PageSkeleton() {
  return (
    <div className="ce-page" aria-busy="true">
      <i className="ce-skel ce-skel-title" />
      <div className="ce-card"><Skeleton rows={4} /></div>
    </div>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <div className="ce-alert" role="alert">
      <Icon name="alert" size={16} />
      <div>{children}</div>
    </div>
  );
}

export function Toast({ tone, message, onClose, action }: {
  tone: "ok" | "error";
  message: string;
  onClose: () => void;
  action?: { label: string; onClick: () => void };
}) {
  const closeRef = useRef(onClose);
  const hasAction = Boolean(action);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const timer = window.setTimeout(() => closeRef.current(), tone === "error" ? 8000 : hasAction ? 6500 : 3400);
    return () => window.clearTimeout(timer);
  }, [message, tone, hasAction]);

  return (
    <div className="ce-toast" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      <Icon name={tone === "error" ? "alert" : "check"} size={17} />
      <span>{message}</span>
      {action && (
        <button type="button" className="ce-toast-act" onClick={() => { onClose(); action.onClick(); }}>
          {action.label}
        </button>
      )}
      <button type="button" className="ce-toast-x" onClick={onClose} aria-label="بستن"><Icon name="x" size={14} /></button>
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
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeRef.current(); };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTarget = dialogRef.current?.querySelector<HTMLElement>("input, select, textarea") ?? dialogRef.current;
    focusTarget?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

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
      <div className="ce-modal" ref={dialogRef} tabIndex={-1} data-size={size} role="dialog" aria-modal="true" aria-label={title}>
        <header className="ce-modal-head">
          <div>
            <h3>{title}</h3>
            {description && <p>{description}</p>}
          </div>
          <button type="button" className="ce-icon-btn" onClick={onClose} aria-label="بستن"><Icon name="x" size={16} /></button>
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
