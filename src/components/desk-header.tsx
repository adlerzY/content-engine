import Link from "next/link";
import { Icon } from "./icons";
import type { ReactNode } from "react";

export function DeskHeader({ title, eyebrow, children, actions }: {
  title: string; eyebrow?: ReactNode; children?: ReactNode; actions?: ReactNode;
}) {
  return (
    <header className="nd-mast">
      <div className="nd-mast-copy">
        {eyebrow && <div className="nd-eyebrow">{eyebrow}</div>}
        <h1><bdi>{title}</bdi></h1>
        {children && <div className="nd-byline">{children}</div>}
      </div>
      {actions && <div className="nd-tools">{actions}</div>}
    </header>
  );
}

type Metric = { label: string; value: number; href: string; tone: string };

export function QueueSummary({ base, totals }: {
  base: string; totals: { processing: number; review: number; scheduled: number; attention: number; unassigned: number };
}) {
  const metrics: Metric[] = [
    { label: "منتظر بررسی", value: totals.review, href: "review", tone: "var(--brand)" },
    { label: "در پردازش", value: totals.processing, href: "processing", tone: "var(--info)" },
    { label: "صف انتشار", value: totals.scheduled, href: "queued", tone: "var(--nd-lilac)" },
    { label: "نیازمند پیگیری", value: totals.attention + totals.unassigned, href: "attention", tone: "var(--warn)" }
  ];
  const total = metrics.reduce((sum, item) => sum + item.value, 0);
  const parts = metrics.filter((item) => item.value > 0);
  return <nav className="nd-metrics" aria-label="صف‌های میز خبر">
    <div className="nd-volume">
      <svg viewBox="0 0 56 56" width="56" height="56" aria-hidden="true" fill="none" strokeWidth="5">
        <circle cx="28" cy="28" r="24" stroke="var(--line)"/>
        {parts.map((part, i) => {
          const start = parts.slice(0, i).reduce((sum, entry) => sum + entry.value, 0) * 100 / total;
          const partSize = part.value * 100 / total;
          const gap = parts.length === 1 ? 0 : Math.min(1.7, partSize / 4);
          return <circle key={part.href} cx="28" cy="28" r="24" transform="rotate(-90 28 28)" pathLength="100"
            stroke={part.tone} strokeDasharray={String(partSize - gap) + " 100"} strokeDashoffset={-start - gap / 2}/>;
        })}
      </svg>
      <span>کل صف‌ها<strong>{total.toLocaleString("fa-IR")}</strong></span>
    </div>
    {metrics.map((m) => <Link key={m.href} href={base + "/queue?view=" + m.href} prefetch={false} aria-label={m.label + "، " + m.value.toLocaleString("fa-IR")}>
      <span><i style={{ backgroundColor: m.tone }}/>{m.label}</span>
      <strong>{m.value.toLocaleString("fa-IR")}</strong><Icon name="forward" size={15}/>
    </Link>)}
  </nav>;
}
