"use client";

import Link from "next/link";
import { Icon } from "@/components/icons";
import type { Snapshot } from "@/lib/graph-types";
import type { OverviewSnapshot } from "@/lib/overview";

const fa = (value: number) => value.toLocaleString("fa-IR");

export function ConnectionGuide({ data, live, projectBase, canEdit, onQuick }: {
  data: Snapshot;
  live: OverviewSnapshot;
  projectBase: string;
  canEdit: boolean;
  onQuick: () => void;
}) {
  const sources = data.components.filter((item) => item.kind === "source").length;
  const destinations = data.components.filter((item) => item.kind === "destination").length;
  const steps = [
    { title: "منبع خبری", text: "یک فید RSS یا Atom اضافه کن یا یک کانال تلگرام را با بات مدیر متصل کن.", done: sources > 0, href: `${projectBase}/sources`, label: "افزودن منبع" },
    { title: "مقصد انتشار", text: "یک کانال یا چت تلگرام اضافه کن و ربات را در آن ادمین کن؛ بعد «بررسی اتصال» بزن.", done: destinations > 0, href: `${projectBase}/control`, label: "افزودن مقصد" },
    { title: "هوش مصنوعی (اختیاری)", text: "برای بازنویسی خبر یک اتصال و پروفایل مدل بساز.", done: data.profiles.length > 0, href: `${projectBase}/models`, label: "تنظیم مدل" },
    { title: "چت بازبینی اختیاری", text: "پیش‌نویس در صف پنل قابل بررسی است. اگر چت تنظیم کنی دکمه‌های تأیید و رد را در تلگرام هم داری.", done: Boolean(live.reviewChat), href: `${projectBase}/control`, label: "تنظیم چت بازبینی" },
    { title: "ساخت Connection", text: "مسیر کار را بساز: منبع ← (رسانه / AI / Rule) ← مقصد. با «ساخت سریع» چند منبع و چند مقصد را یک‌جا وصل کن.", done: data.connections.length > 0 },
    { title: "بررسی، تست و انتشار", text: "«بررسی اتصال» سلامت همه مراحل را می‌سنجد، «تست» بدون انتشار اجرا می‌کند و «انتشار و نسخه‌ها» آن را زنده می‌کند.", done: live.connections.some((item) => item.published) }
  ];

  return (
    <section className="cg">
      <div>
        <h2>راهنمای ساخت Connection</h2>
        <p>هر منبع یک بار دریافت می‌شود و می‌تواند در چند کانکشن با مقصدهای متفاوت جریان پیدا کند. هر مقصد متن و تأیید جداگانه دارد. برای چند مسیر از یک منبع به همان مقصد، شاخه‌ها را قبل از مقصد در یک کانکشن ترکیب کن.</p>
      </div>
      <ol className="cg-steps">
        {steps.map((step, index) => (
          <li className="cg-step" data-done={step.done ? "true" : "false"} key={step.title}>
            <b><span className="cg-num">{step.done ? <Icon name="check" size={12} /> : fa(index + 1)}</span>{step.title}</b>
            <small>{step.text}</small>
            {!step.done && step.href && <Link className="ce-btn ce-btn-sm" href={step.href}>{step.label}</Link>}
          </li>
        ))}
      </ol>
      <div className="cg-legend">
        <span><i className="ov-dot" data-status="ok" />سالم</span>
        <span><i className="ov-dot" data-status="warn" />هشدار یا ناقص</span>
        <span><i className="ov-dot" data-status="error" />قطع یا خطا</span>
        <span><i className="ov-dot" data-status="unknown" />بررسی‌نشده</span>
      </div>
      {canEdit && (
        <div>
          <button type="button" className="ce-btn ce-btn-primary" onClick={onQuick}>
            <Icon name="spark" size={14} />
            ساخت سریع Connection
          </button>
        </div>
      )}
    </section>
  );
}
