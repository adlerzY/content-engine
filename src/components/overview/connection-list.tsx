import { useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import type { OverviewConnection } from "@/lib/overview";
import "./connection-list.css";

type Props = {
  connections: OverviewConnection[];
  expanded: string;
  automaticAllowed: boolean;
  projectActive?: boolean;
  onExpand: (id: string) => void;
  onCreate?: () => void;
  sourceName: (id: string) => string;
  renderBody: (id: string) => ReactNode;
};

const fa = (n: number) => n.toLocaleString("fa-IR");

const filters = ["همه", "نیازمند پیگیری", "فعال", "پیش‌نویس", "خاموش"] as const;
type Filter = typeof filters[number];
const normalize = (value: string) => value.toLowerCase().replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/[\s\u200c]+/g, " ").trim();

function actionHint(item: OverviewConnection) {
  if (!item.published || !item.enabled) return "";
  const run = item.lastRun?.mode === "live" ? item.lastRun : null;
  if (run?.status === "failed") return "اجرای ناموفق";
  if (run?.status === "paused") return "اجرای متوقف";
  if (item.unassigned) return fa(item.unassigned) + " خبر بدون مسیر";
  if (run?.status === "waiting") return "در انتظار ادامه";
  if (item.counts.failed24 > 0) return fa(item.counts.failed24) + " ناموفق یا لغوشده در ۲۴ ساعت";
  return "";
}

function matches(item: OverviewConnection, filter: Filter) {
  switch (filter) {
    case "فعال": return !!item.published && item.enabled;
    case "نیازمند پیگیری": return !!actionHint(item);
    case "پیش‌نویس": return !item.published;
    case "خاموش": return !!item.published && !item.enabled;
    default: return true;
  }
}

export function ConnectionList({ connections, automaticAllowed, projectActive = true, expanded, onExpand, onCreate, sourceName, renderBody }: Props) {
  const [filter, setFilter] = useState<Filter>("همه");
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const empty = connections.length === 0;
  const query = normalize(search);
  const visible = connections.filter((item) => matches(item, filter) && (!query ||
    normalize([item.name, item.description, ...item.sourceIds.map(sourceName), ...item.destinations].join(" ")).includes(query)));
  const showTools = connections.length > 1 || searching || filter !== "همه";
  const clear = () => { setSearching(false); setSearch(""); };
  const create = onCreate && (
    <button type="button" className="ce-btn ce-btn-sm" onClick={onCreate}>
      <Icon name="plus" size={16} />افزودن کانکشن
    </button>
  );
  return (
    <section className="nd-list" aria-label="کانکشن‌های پروژه">
      {!empty && (
        <header>
          <h2>کانکشن‌ها <small>{fa(connections.length)}</small></h2>
          {showTools && <button className="ce-icon-btn" type="button" aria-expanded={searching} aria-label={searching ? "بستن جست‌وجو" : "جست‌وجوی کانکشن"}
            onClick={() => searching ? clear() : setSearching(true)}><Icon name={searching ? "x" : "search"} size={17}/></button>}
          {create}
        </header>
      )}
      {empty && (
        <div className="nd-empty">
          <h2>اولین مسیر خبری پروژه</h2>
          <p>{onCreate ? "از یک یا چند منبع شروع کن و برای هر مقصد یک خروجی بساز." : "هنوز کانکشنی در این پروژه ساخته نشده است."}</p>
          {create}
        </div>
      )}
      {!empty && showTools && <div className="nd-filterbar">
        {searching && <input className="ce-input" type="search" autoFocus aria-label="جست‌وجوی کانکشن" placeholder="نام، توضیحات، منبع یا مقصد…"
          value={search} onKeyDown={(e) => { if (e.key === "Escape") clear(); }} onChange={(e) => { setSearch(e.target.value); if (expanded) onExpand(""); }}/>}
        <div className="nd-tabs" role="group" aria-label="وضعیت کانکشن">
          {filters.map((key) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key); if (expanded) onExpand(""); }}>{key}</button>)}
        </div>
      </div>}
      {!empty && !visible.length && <div className="nd-empty">
        <p role="status">کانکشنی با این مشخصات پیدا نشد.</p>
        <button className="ce-btn" type="button" onClick={() => { clear(); setFilter("همه"); }}>نمایش همه</button>
      </div>}
      {visible.length > 0 && <div className="nd-column-head" aria-hidden="true"><span className="nd-route-label">مسیر خبر</span><span>روش تحویل</span><span>وضعیت</span></div>}
      {visible.map((item) => {
        const open = expanded === item.id;
        const { active } = item.counts;
        const hint = actionHint(item);
        const status = !item.published ? "پیش‌نویس" : !item.enabled ? "خاموش" : !projectActive ? "پروژه غیرفعال" :
          hint || (active ? fa(active) + " اجرای جاری" : "فعال");
        const from = item.sourceIds.map(sourceName).join("، ") || "ورودی از مسیر دیگر";
        const to = item.destinations.join("، ") || "پایان پردازش";
        const route = item.published ? [from, to].join(" ← ") : item.description || "مراحل مسیر را بچین و نسخهٔ اول را منتشر کن.";
        return (
          <div className="nd-entry" key={item.id}>
            <button type="button" className="nd-toggle" aria-expanded={open} aria-controls={`nd-${item.id}`}
              onClick={() => onExpand(open ? "" : item.id)}>
              <span className="nd-route-icon" aria-hidden="true">
                <Icon name={!item.published ? "edit" : item.destinations.length > 1 || item.sourceIds.length > 1 ? "layers" : "rss"} size={17}/>
              </span>
              <span className="nd-intro">
                <strong><bdi>{item.name}</bdi></strong>
                <span title={route}>{item.published ? <>
                  <bdi>{from}</bdi> ← <bdi>{to}</bdi>
                </> : route}</span>
              </span>
              <span className="nd-mode">{!item.published ? "منتشر نشده" : item.deliveryMode === "auto" && automaticAllowed ? "خودکار مشروط" : "تأیید دستی"}</span>
              <span className="nd-status" data-state={!projectActive || !item.enabled || !item.published ? "idle" : hint ? "attention" : active ? "running" : "ready"}>{status}</span>
              <Icon name="down" size={16} />
            </button>
            <div className="nd-body" id={`nd-${item.id}`} hidden={!open}>
              {open && item.published && item.description && <p>{item.description}</p>}
              {open && renderBody(item.id)}
            </div>
          </div>
        );
      })}
    </section>
  );
}
