"use client";

import { useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { DeskMark } from "@/components/identity";
import { DeskHeader } from "@/components/desk-header";
import { tagsOf } from "@/lib/workflow/tags";
import { normalizeChannelGroup } from "@/lib/telegram-item";
import "./demo.css";

// Only metadata is needed for the sample. No remote media or Telegram SDK.
const album = [
  { message_id: "1", media: { kind: "image" }, link: "https://example.com/album/1",
    content: "اولین نگاه به منطقهٔ تازهٔ وارکرفت\nتصویر نقشه و ویدیوی مسیر ورودی منطقه را در این آلبوم ببینید.",
    published_at: "2026-12-14T08:00:00Z" },
  { message_id: "2", media: { kind: "video" }, link: "https://example.com/album/2",
    content: "", published_at: "2026-12-14T08:00:01Z" }
];

type Example = { id: string; name: string; title: string; tags: string[]; main: string; video?: string };

function albumExample(complete: boolean): Example {
  const item = normalizeChannelGroup("album:demo", complete ? album : album.slice(0, 1));
  return { id: "album", name: "آلبوم تلگرام", title: item.title, tags: item.tags, main: item.excerpt,
    video: "در ویدیوی کوتاه این آلبوم، مسیر ورودی منطقه را قدم‌به‌قدم ببینید." };
}

const examples: Example[] = [
  { id: "patch", name: "خبر ویدیودار", title: "پیش‌نمایش یک سیاه‌چال تازه در وارکرفت", tags: ["game.wow", "media.video"],
    main: "در پیش‌نمایش این هفتهٔ وارکرفت، مسیرهای تازه و نبرد پایانی سیاه‌چال معرفی شدند.",
    video: "در این ویدیو مسیر مخفی سیاه‌چال و اولین رویارویی با نگهبان دروازه را ببینید." },
  albumExample(false),
  { id: "urgent", name: "خبر فوری", title: "تغییر زمان بازگشایی سرورهای بازی", tags: ["game.wow", "urgency.breaking"],
    main: "زمان بازگشایی سرورها یک ساعت عقب افتاد. برنامهٔ ورود گروهتان را با زمان جدید هماهنگ کنید." },
  { id: "ad", name: "محتوای تبلیغاتی", title: "تخفیف ویژهٔ بستهٔ تبلیغاتی آخر هفته", tags: ["promotion"], main: "" }
];

type State = "skipped" | "waiting" | "review" | "approved" | "rejected";
type Output = { id: string; name: string; state: State; body: string };
const labels = { skipped: "صرف‌نظر شد", waiting: "منتظر ویدیو", review: "در انتظار تأیید", approved: "تأیید شد · در صف نمونه", rejected: "رد شد" };

function initialOutputs(example: Example): Output[] {
  const tags = tagsOf(example.tags);
  if (tags.includes("promotion") || (example.id === "album" && !tags.includes("media.video"))) return [];
  const outputs: Output[] = [{ id: "main", name: "کانال اصلی", state: "review", body: example.main }];
  if (tags.includes("media.video") && example.video) outputs.push({ id: "video", name: "کانال ویدیو", state: example.id === "album" ? "review" : "waiting", body: example.video });
  return outputs;
}

function Draft({ item, onChange }: { item: Output; onChange: (changes: Partial<Output>) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(item.body);
  return (
    <article className="demo-draft">
      <div className="demo-line">
        <h3><Icon name={item.id === "main" ? "news" : "image"} size={17}/>{item.name}</h3>
        <span className="demo-state" data-step={item.state} aria-live="polite">{labels[item.state]}</span>
      </div>
      {editing ? (
        <textarea className="ce-textarea" value={value} aria-label={`ویرایش متن ${item.name}`}
          dir="auto" rows={4} maxLength={2800} onChange={(e) => setValue(e.target.value)} />
      ) : <p dir="auto">{item.body}</p>}
      <div className="demo-controls">
        {editing ? <>
          <button className="ce-btn ce-btn-sm ce-btn-primary" disabled={!value.trim()} onClick={() => { onChange({ body: value.trim() }); setEditing(false); }}>ذخیره متن</button>
          <button className="ce-btn ce-btn-sm" onClick={() => setEditing(false)}>انصراف</button>
        </> : item.state === "review" ? <>
          <button className="ce-btn ce-btn-sm ce-btn-primary" onClick={() => onChange({ state: "approved" })}><Icon name="check" size={16}/>تأیید</button>
          <button className="ce-btn ce-btn-sm" onClick={() => { setValue(item.body); setEditing(true); }}>ویرایش</button>
          <button className="ce-btn ce-btn-sm ce-btn-ghost" onClick={() => onChange({ state: "rejected" })}>رد</button>
        </> : item.state === "waiting" ? <>
          <button className="ce-btn ce-btn-sm" onClick={() => onChange({ state: "review" })}>شبیه‌سازی دریافت ویدیو</button>
          <button className="ce-btn ce-btn-sm ce-btn-ghost" onClick={() => onChange({ state: "skipped" })}>صرف‌نظر از ویدیو</button>
        </> : <button className="ce-btn ce-btn-sm ce-btn-ghost" onClick={() => onChange({ state: item.state === "skipped" ? "waiting" : "review" })}>
          {item.state === "skipped" ? "درخواست دوبارهٔ ویدیو" : "بازگشت به بررسی"}
        </button>}
      </div>
    </article>
  );
}

export function DemoDesk() {
  const [example, setExample] = useState(examples[0]);
  const [outputs, setOutputs] = useState(() => initialOutputs(examples[0]));
  const [round, setRound] = useState(0);
  const reset = (next: Example) => {
    setExample(next);
    setOutputs(initialOutputs(next));
    setRound((v) => v + 1);
  };
  const channel = example.id === "album";
  const collecting = channel && !outputs.length;
  const waiting = collecting || outputs.some((o) => o.state === "waiting");
  const approved = outputs.filter((item) => item.state === "approved").map((item) => item.name);
  const review = outputs.filter((item) => item.state === "review");
  const ad = example.tags.includes("promotion");
  const skipped = outputs.some((item) => item.state === "skipped");
  return (
    <main className="demo-desk" dir="rtl">
      <header className="demo-nav">
        <Link href="/" className="nd-wordmark"><span className="ce-logo"><DeskMark/></span>میز خبر</Link>
        <span>محیط آزمایشی</span>
        <Link href="/" className="nd-link">بازگشت به پنل <Icon name="forward" size={15}/></Link>
      </header>
      <DeskHeader title="تحریریهٔ بلیزارد"
        actions={<>
          <button type="button" className="ce-btn" onClick={() => reset(channel ? albumExample(false) : example)}><Icon name="refresh" size={15}/>شروع دوباره</button>
        </>}>
        هیچ پیامی از این صفحه ارسال نمی‌شود.
      </DeskHeader>
      <div className="nd-tabs" role="group" aria-label="انتخاب سناریو">
        {examples.map((entry) => <button key={entry.id} aria-pressed={example.id === entry.id}
          onClick={() => { if (entry.id !== example.id) reset(entry); }}>{entry.name}</button>)}
      </div>
      <section className="demo-story" key={round}>
        <div className="demo-source">
          <div className="demo-caption"><Icon name={channel ? "send" : "rss"} size={16}/>اخبار وارکرفت · <bdi>{channel ? "Telegram" : "Wowhead RSS"}</bdi></div>
          <h2>{example.title}</h2>
          <ol className="demo-trace">
            <li><strong>دریافت</strong><p>{channel ? collecting ? "عکس و توضیح رسیده‌اند. آلبوم هنوز کامل نیست." : "عکس و ویدیو با شناسهٔ مشترک در یک خبر ادغام شدند." : "خبر از خوراک سایت دریافت شد."}</p></li>
            {!collecting && <li><strong>انتخاب خبر</strong><p>{ad ? "برچسب تبلیغ، پردازش را متوقف کرد." :
              example.id === "urgent" ? "خبر فوری است و فقط به کانال اصلی می‌رود." :
              "خبر مرتبط است. متن و ویدیو برای دو مقصد جدا آماده می‌شوند."}</p></li>}
            {!ad && !collecting && <li><strong>آماده‌سازی</strong><p>{waiting ? "متن آماده است. کانال ویدیو منتظر فایل بات دانلود است." :
              skipped ? "ویدیو کنار گذاشته شد. وضعیت متن تغییر نکرد." : outputs.length > 1 ? "ویدیو به خروجی دوم پیوست شد." : "پیش‌نویس کوتاه برای بازبینی آماده شد."}</p></li>}
          </ol>
          <details><summary>برچسب‌های ورودی</summary>
            {example.tags.map((tag) => <code key={tag} dir="ltr">#{tag}</code>)}
          </details>
        </div>
        <div className="demo-results">
          <div className="demo-caption" role="status"><Icon name="inbox" size={16}/>{collecting ? "در انتظار تکمیل آلبوم" : ad ? "بایگانی" :
            review.length ? review.length.toLocaleString("fa-IR") + " خروجی منتظر تأیید" : waiting ? "در انتظار فایل" : "بررسی تمام شد"}</div>
          {collecting ? <>
            <h3>ویدیو هنوز نرسیده است</h3>
            <p>تا رسیدن بخش دوم، برای این آلبوم پیش‌نویسی ساخته نمی‌شود.</p>
            <button className="ce-btn ce-btn-primary" onClick={() => reset(albumExample(true))}>شبیه‌سازی تکمیل آلبوم</button>
          </> : ad ? <>
            <h3>خبر تبلیغاتی کنار گذاشته شد</h3>
            <p>قانون حذف تبلیغ پیش از ترجمه اجرا شد. هیچ پیش‌نویسی ساخته نشد.</p>
          </> : <>
            {outputs.map((item) => <Draft key={item.id} item={item} onChange={(patch) =>
              setOutputs((list) => list.map((o) => o.id === item.id ? { ...o, ...patch } : o))} />)}
            {approved.length > 0 && <p className="demo-note" role="status">در صف ارسال آزمایشی · {approved.join("، ")}</p>}
          </>}
        </div>
      </section>
    </main>
  );
}
