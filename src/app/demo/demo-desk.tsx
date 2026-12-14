"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { ConnectionList } from "@/components/overview/connection-list";
import type { OverviewConnection } from "@/lib/overview";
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

type State = "waiting" | "review" | "approved" | "rejected";
type Output = { id: string; name: string; state: State; body: string };
const labels = { waiting: "منتظر ویدیو", review: "در انتظار تأیید", approved: "تأیید شد", rejected: "رد شد" };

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
        <h3><Icon name={item.id === "main" ? "news" : "image"} size={18} />{item.name}</h3>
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
          <button className="ce-btn ce-btn-sm ce-btn-primary" onClick={() => onChange({ state: "approved" })}><Icon name="check" size={15} />تأیید</button>
          <button className="ce-btn ce-btn-sm" onClick={() => { setValue(item.body); setEditing(true); }}>ویرایش</button>
          <button className="ce-btn ce-btn-sm ce-btn-danger" onClick={() => onChange({ state: "rejected" })}>رد</button>
        </> : item.state === "waiting" ? (
          <button className="ce-btn ce-btn-sm" onClick={() => onChange({ state: "review" })}><Icon name="down" size={15} />شبیه‌سازی دریافت ویدیو</button>
        ) : <button className="ce-btn ce-btn-sm" onClick={() => onChange({ state: "review" })}><Icon name="undo" size={14} />بازگشت به بررسی</button>}
      </div>
    </article>
  );
}

export function DemoDesk() {
  const [example, setExample] = useState(examples[0]);
  const [outputs, setOutputs] = useState(() => initialOutputs(examples[0]));
  const [expanded, setExpanded] = useState("warcraft");
  const [round, setRound] = useState(0);
  const reset = (next: Example) => {
    setExample(next);
    setOutputs(initialOutputs(next));
    setExpanded("warcraft");
    setRound((v) => v + 1);
  };
  const channel = example.id === "album";
  const collecting = channel && !outputs.length;
  const waiting = collecting || outputs.some((o) => o.state === "waiting");
  const connection: OverviewConnection = {
    id: "warcraft", name: "اخبار وارکرفت", description: "", enabled: true, sourceIds: [channel ? "telegram" : "wowhead"],
    published: { id: "sample", version: 1, note: "", publishedAt: null },
    deliveryMode: "manual", dirty: false, lastRun: null, sharedWith: [], destinations: ["کانال اصلی", "کانال ویدیو"],
    counts: { ok24: waiting ? 0 : 1, active: waiting ? 1 : 0, failed24: 0 }, unassigned: 0
  };
  return (
    <main className="demo-desk" dir="rtl">
      <div className="demo-line">
        <div>
          <small className="demo-caption"><Icon name="layers" size={18} />میز خبر <span>/</span> بلیزارد</small>
          <h1>نمای کلی پروژه</h1>
        </div>
        <button className="ce-btn ce-btn-sm" onClick={() => reset(channel ? albumExample(false) : example)}><Icon name="refresh" size={15} />شروع دوباره</button>
      </div>
      <p className="demo-note">دموی تعاملی با داده‌های ساختگی است. همهٔ تغییرات در همین صفحه می‌مانند و هیچ پیامی ارسال نمی‌شود.</p>
      <div className="demo-controls" role="group" aria-label="انتخاب سناریو">
        {examples.map((entry) => <button key={entry.id} className="ce-btn ce-btn-sm" aria-pressed={example.id === entry.id}
          onClick={() => reset(entry)}>{entry.name}</button>)}
      </div>
      <ConnectionList connections={[connection]} automaticAllowed={false} expanded={expanded} onExpand={setExpanded} sourceName={() => channel ? "کانال خبری" : "Wowhead"}
        renderBody={() => (
          <div className="demo-flow" key={round}>
            <div className="demo-source">
              <small><Icon name={channel ? "send" : "rss"} size={15} />{channel ? "Telegram" : "Wowhead RSS"}</small>
              <h2>{example.title}</h2>
              <div>{example.tags.map((tag) => <code key={tag} dir="ltr">#{tag}</code>)}</div>
            </div>
            {channel && (
              <div className="demo-album" role="status">
                <span><Icon name="image" size={18} />عکس و کپشن</span>
                <span className={collecting ? "pending" : ""}>
                  <Icon name={collecting ? "clock" : "check"} size={16} />{collecting ? "منتظر ویدیو" : "ویدیو دریافت شد"}
                </span>
                {collecting ? (
                  <button className="ce-btn ce-btn-sm ce-btn-primary" onClick={() => reset(albumExample(true))}>
                    شبیه‌سازی تکمیل آلبوم
                  </button>
                ) : <strong>یک خبر، دو پیش‌نویس</strong>}
              </div>
            )}
            {collecting ? null : outputs.length > 0 ? (
              <div className="demo-branches">
                {outputs.map((item) => <Draft key={item.id} item={item} onChange={(patch) =>
                  setOutputs((list) => list.map((o) => o.id === item.id ? { ...o, ...patch } : o))} />)}
              </div>
            ) : <p className="demo-filter"><Icon name="archive" size={18} />قانون حذف تبلیغ، این مورد را پیش از ترجمه بایگانی کرد. هیچ پیش‌نویسی ساخته نشد.</p>}
          </div>
        )}
      />
      <p className="demo-note" aria-live="polite">
        {collecting ? "عکس و ویدیو شناسهٔ آلبوم مشترک دارند. پس از رسیدن بخش دوم، هر دو با هم پردازش می‌شوند." :
          waiting ? "متن کانال اصلی آماده است. می‌توانی همین حالا آن را تأیید کنی و ویدیو را بعداً تحویل بگیری." :
          example.id === "urgent" ? "این خبر پس از تأیید در صف انتشار اولویت می‌گیرد." :
          outputs.length > 0 ? "ویرایش یا رد هر خروجی فقط روی همان مقصد اثر می‌گذارد." : ""}
      </p>
    </main>
  );
}
