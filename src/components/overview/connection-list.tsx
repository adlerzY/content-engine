import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import type { OverviewConnection } from "@/lib/overview";
import "./connection-list.css";

type Props = {
  connections: OverviewConnection[];
  expanded: string;
  automaticAllowed: boolean;
  onExpand: (id: string) => void;
  onCreate?: () => void;
  sourceName: (id: string) => string;
  renderBody: (id: string) => ReactNode;
};

const fa = (n: number) => n.toLocaleString("fa-IR");

function describe(item: OverviewConnection, sourceName: Props["sourceName"]) {
  const sources = item.sourceIds.map(sourceName);
  if (!item.published) return item.description || "مراحل مسیر را بچین و نسخهٔ اول را منتشر کن.";
  return [sources.join("، ") || "ورودی از مسیر دیگر", item.destinations.join("، ") || "پایان پردازش"].join("  ←  ");
}

export function ConnectionList({ connections, automaticAllowed, expanded, onExpand, onCreate, sourceName, renderBody }: Props) {
  const empty = connections.length === 0;
  const create = onCreate && (
    <button type="button" className="ce-btn ce-btn-primary ce-btn-sm" onClick={onCreate}>
      <Icon name="plus" size={16} />افزودن کانکشن
    </button>
  );
  return (
    <section className="nd-list" aria-label="کانکشن‌های پروژه">
      {!empty && (
        <header>
          <h2>کانکشن‌ها <small>{fa(connections.length)}</small></h2>
          {create}
        </header>
      )}
      {empty && (
        <div className="nd-empty">
          <span><Icon name="layers" size={24} /></span>
          <h2>اولین مسیر خبری پروژه</h2>
          <p>{onCreate ? "از یک یا چند منبع شروع کن و برای هر مقصد یک خروجی بساز." : "هنوز کانکشنی در این پروژه ساخته نشده است."}</p>
          {create}
        </div>
      )}
      {connections.map((item) => {
        const open = expanded === item.id;
        const { active, failed24, ok24 } = item.counts;
        const status = !item.enabled ? "خاموش" : !item.published ? "پیش‌نویس" : active ? "در جریان" :
          item.lastRun?.mode === "live" && item.lastRun.status === "failed" ? "خطای اجرا" : "فعال";
        const route = describe(item, sourceName);
        return (
          <div className="nd-entry" key={item.id}>
            <button type="button" className="nd-toggle" aria-expanded={open} aria-controls={`nd-${item.id}`}
              onClick={() => onExpand(open ? "" : item.id)}>
              <span className="nd-intro">
                <strong><bdi>{item.name}</bdi></strong>
                <span title={route}>{route}</span>
              </span>
              <span className="nd-mode">{item.deliveryMode === "auto" && automaticAllowed ? "خودکار" : "تأیید دستی"}</span>
              <span className="nd-metric" title="اجراهای زنده در ۲۴ ساعت اخیر">
                {ok24 || failed24 ? <>{fa(ok24)} موفق{failed24 > 0 && <em> · {fa(failed24)} ناموفق</em>}</> : "بدون اجرا در ۲۴ ساعت"}
              </span>
              <span className="nd-status" data-status={status}>{status}</span>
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
