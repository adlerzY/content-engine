"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { Modal } from "@/components/ui";
import type { Snapshot } from "@/lib/graph-types";

export type QuickValues = {
  name: string;
  sourceComponentIds: string[];
  destinationComponentIds: string[];
  agentComponentId: string;
  deliveryMode: "manual" | "auto";
};

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export function QuickConnect({ data, projectBase, busy, onClose, onSubmit }: {
  data: Snapshot;
  projectBase: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (values: QuickValues) => Promise<boolean>;
}) {
  const sources = data.components.filter((item) => item.kind === "source");
  const destinations = data.components.filter((item) => item.kind === "destination");
  const agents = data.components.filter((item) => item.kind === "ai_agent");
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [agent, setAgent] = useState(agents[0]?.id || "");
  const [mode, setMode] = useState<"manual" | "auto">("manual");
  const ready = picked.length > 0 && targets.length > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    const fallback = sources.find((item) => item.id === picked[0])?.name || "Connection جدید";
    const done = await onSubmit({
      name: name.trim() || fallback,
      sourceComponentIds: picked,
      destinationComponentIds: targets,
      agentComponentId: agent,
      deliveryMode: mode
    });
    if (done) onClose();
  }

  return (
    <Modal
      open
      onClose={onClose}
      onSubmit={submit}
      size="lg"
      title="ساخت سریع Connection"
      description="منبع‌ها و مقصدها را انتخاب کن؛ همه منبع‌ها به همه مقصدها (در صورت انتخاب، از طریق AI) وصل می‌شوند و Connection منتشر می‌شود."
      footer={
        <>
          <button type="button" className="ce-btn" onClick={onClose}>انصراف</button>
          <button type="submit" className="ce-btn ce-btn-primary" disabled={!ready || busy}>
            {busy && <span className="ce-spin" />}
            ساخت و انتشار
          </button>
        </>
      }
    >
      <div className="ce-form">
        <label className="ce-field">
          <span className="ce-label">نام <small>خالی = نام اولین منبع</small></span>
          <input className="ce-input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
        </label>

        <div className="ce-field">
          <span className="ce-label">منبع‌ها</span>
          {sources.length === 0 ? (
            <p className="ce-help">هنوز منبعی نیست. <Link href={`${projectBase}/sources`} style={{ color: "var(--brand)" }}>افزودن منبع</Link></p>
          ) : (
            <div className="qc-list">
              {sources.map((item) => (
                <label className="ce-check" key={item.id}>
                  <input type="checkbox" checked={picked.includes(item.id)} onChange={() => setPicked(toggle(picked, item.id))} />
                  {item.name}
                </label>
              ))}
            </div>
          )}
        </div>

        <label className="ce-field">
          <span className="ce-label">عامل AI <small>اختیاری</small></span>
          <select className="ce-select" value={agent} onChange={(event) => setAgent(event.target.value)}>
            <option value="">بدون AI</option>
            {agents.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>

        <div className="ce-field">
          <span className="ce-label">مقصدها</span>
          {destinations.length === 0 ? (
            <p className="ce-help">هنوز مقصدی نیست. <Link href={`${projectBase}/control`} style={{ color: "var(--brand)" }}>افزودن مقصد</Link></p>
          ) : (
            <div className="qc-list">
              {destinations.map((item) => (
                <label className="ce-check" key={item.id}>
                  <input type="checkbox" checked={targets.includes(item.id)} onChange={() => setTargets(toggle(targets, item.id))} />
                  {item.name}
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="ce-field">
          <span className="ce-label">حالت تحویل</span>
          <div className="ce-seg" role="tablist" aria-label="حالت تحویل">
            <button type="button" role="tab" aria-selected={mode === "manual"} onClick={() => setMode("manual")}>دستی (با تأیید)</button>
            <button type="button" role="tab" aria-selected={mode === "auto"} onClick={() => setMode("auto")}>خودکار</button>
          </div>
          <span className="ce-help">حالت دستی برای هر مقصد یک پیش‌نویس می‌سازد. حالت خودکار به اجازهٔ انتشار در تنظیمات پروژه و خاموش بودن توقف اضطراری نیاز دارد.</span>
        </div>
      </div>
    </Modal>
  );
}
