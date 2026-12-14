"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import type { NavItem } from "./frame";

const clean = (text: string) => text.toLowerCase().replace(/ك/g, "ک").replace(/ي/g, "ی").replace(/[\s\u200c]/g, "");

export default function SectionFinder({ items, close }: { items: NavItem[]; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const results = items.filter((item) => clean(item.label).includes(clean(query)));
  const current = results[index];

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index, query]);

  return (
    <dialog ref={ref} dir="rtl" aria-label="رفتن به بخش" className="nd-finder" onCancel={close}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div>
        <div className="nd-find-field">
          <Icon name="search" size={19}/>
          <input autoFocus role="combobox" aria-label="جست‌وجو در بخش‌ها" aria-expanded="true" aria-controls="nd-sections"
            aria-activedescendant={current ? "nd-option-" + index : undefined}
            placeholder="رفتن به بخش…" value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
            onKeyDown={(event) => {
              if (!results.length || event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                ref.current?.querySelector<HTMLAnchorElement>('[aria-selected="true"]')?.click();
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setIndex((index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
              }
            }}/>
          <button type="button" onClick={close} aria-label="بستن"><Icon name="x" size={18}/></button>
        </div>
        <div role="listbox" id="nd-sections" aria-label="بخش‌ها">
          {results.map((item, i) => <Link key={item.path} role="option" tabIndex={-1} aria-selected={i === index}
            id={"nd-option-" + i} href={item.path} prefetch={false} onClick={close}>
            <Icon name={item.icon} size={17}/>{item.label}
          </Link>)}
        </div>
        {!results.length && <p role="status">بخشی با این نام پیدا نشد.</p>}
      </div>
    </dialog>
  );
}
