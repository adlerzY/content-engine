"use client";

import { useEffect, useMemo, useRef } from "react";
import { Icon } from "@/components/icons";
import type { Tone } from "@/components/ui";
import {
  KIND_META,
  depthsOf,
  layoutConnection,
  placeColumns,
  type GraphConnection,
  type HealthStatus,
  type Snapshot
} from "@/lib/graph-types";

export const TONE: Record<HealthStatus, Tone> = {
  ok: "ok",
  error: "err",
  warn: "warn",
  incomplete: "warn",
  unknown: "neutral"
};

const BRANCH_LABEL = { pass: "عبور", fail: "رد", always: "" } as const;

function Markers() {
  return (
    <defs>
      {(["ok", "err", "ghost"] as const).map((tone) => (
        <marker key={tone} id={`ov-arrow-${tone}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto">
          <path d="M0,1 L10,5 L0,9 z" className={`ov-arrow-${tone}`} />
        </marker>
      ))}
    </defs>
  );
}

export function GraphCanvas({ connection, selectedId, zoom, canEdit, onSelect, onAdd }: {
  connection: GraphConnection;
  selectedId: string;
  zoom: number;
  canEdit: boolean;
  onSelect: (id: string) => void;
  onAdd: (parentId: string | null) => void;
}) {
  const layout = useMemo(() => layoutConnection(connection), [connection]);
  const scroller = useRef<HTMLDivElement>(null);
  const byKey = useMemo(() => new Map(layout.placed.map((item) => [item.key, item])), [layout]);
  const statusOf = useMemo(() => new Map(connection.nodes.map((node) => [node.id, node.health.status])), [connection]);

  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollLeft = element.scrollWidth;
  }, [connection.id, layout.width, zoom]);

  return (
    <div className="ov-canvas" ref={scroller}>
      <div style={{ width: layout.width * zoom, height: layout.height * zoom }}>
        <div className="ov-plane" style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})` }}>
          <svg className="ov-edges" width={layout.width} height={layout.height}>
            <Markers />
            {layout.edges.map((edge) => {
              const from = byKey.get(edge.from);
              const to = byKey.get(edge.to);
              if (!from || !to) return null;
              const x1 = from.x;
              const y1 = from.y;
              const x2 = to.x + to.w;
              const y2 = to.y;
              const dx = Math.max(48, (x1 - x2) / 2);
              const bad = statusOf.get(edge.from) === "error" || statusOf.get(edge.to) === "error";
              const tone = edge.ghost ? "ghost" : bad ? "err" : "ok";
              const label = BRANCH_LABEL[edge.branch];
              return (
                <g key={edge.id}>
                  <path
                    d={`M ${x1} ${y1} C ${x1 - dx} ${y1}, ${x2 + dx} ${y2}, ${x2} ${y2}`}
                    className={`ov-edge ov-edge-${tone}`}
                    markerEnd={`url(#ov-arrow-${tone})`}
                  />
                  {label && !edge.ghost && (
                    <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 8} textAnchor="middle" className="ov-edge-label">{label}</text>
                  )}
                </g>
              );
            })}
          </svg>

          {layout.placed.map((item) => {
            if (item.ghost) {
              return (
                <div
                  key={item.key}
                  className="ov-ghost"
                  data-required={item.required ? "true" : undefined}
                  style={{ left: item.x, top: item.y - item.h / 2, width: item.w, height: item.h }}
                >
                  <button type="button" className="ov-ghost-btn" disabled={!canEdit} onClick={() => onAdd(item.parent)} aria-label="افزودن مرحله">
                    <Icon name="plus" size={20} />
                  </button>
                  <p className="ov-tip">{item.tip}</p>
                </div>
              );
            }
            const node = item.node;
            if (!node) return null;
            const meta = KIND_META[node.kind];
            const canExtend = canEdit && meta.next.length > 0 && item.hasChild;
            return (
              <div key={item.key}>
                <button
                  type="button"
                  className="ov-node"
                  data-status={node.health.status}
                  data-selected={selectedId === node.id ? "true" : undefined}
                  style={{ left: item.x, top: item.y - item.h / 2, width: item.w, height: item.h }}
                  onClick={() => onSelect(node.id)}
                  title={node.health.detail}
                >
                  <span className="ov-node-icon"><Icon name={meta.icon} size={18} /></span>
                  <span className="ov-node-text"><b>{node.name}</b><small>{meta.label}</small></span>
                  <i className="ov-dot" data-status={node.health.status} />
                  <span className="ov-node-sub">{node.health.detail || (node.health.status === "ok" ? "سالم" : "")}</span>
                </button>
                {canExtend && (
                  <button
                    type="button"
                    className="ov-port"
                    style={{ left: item.x - 12, top: item.y - 12 }}
                    onClick={() => onAdd(node.id)}
                    aria-label="افزودن شاخه"
                  >
                    <Icon name="plus" size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ConnectionMap({ data, selectedId, onSelect }: {
  data: Snapshot;
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const W = 224;
  const H = 76;
  const COL = 300;
  const ROW = 120;
  const PAD = 56;

  const layout = useMemo(() => {
    const ids = data.connections.map((connection) => connection.id);
    const pairs = data.links.map((link) => [link.from_connection_id, link.to_connection_id] as [string, string]);
    const depth = depthsOf(ids, pairs);
    const items = ids.map((id) => ({
      key: id,
      depth: depth.get(id) || 0,
      parents: pairs.filter((pair) => pair[1] === id).map((pair) => pair[0])
    }));
    const ys = placeColumns(items, ROW);
    const maxDepth = items.reduce((max, item) => Math.max(max, item.depth), 0);
    const minY = items.length ? Math.min(...items.map((item) => ys.get(item.key) || 0)) : 0;
    const maxY = items.length ? Math.max(...items.map((item) => ys.get(item.key) || 0)) : 0;
    const width = maxDepth * COL + W + PAD * 2;
    const offset = PAD + H / 2 - minY;
    const boxes = new Map(items.map((item) => [item.key, {
      x: width - PAD - item.depth * COL - W,
      y: (ys.get(item.key) || 0) + offset
    }]));
    return { boxes, width, height: maxY - minY + H + PAD * 2 };
  }, [data.connections, data.links]);

  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollLeft = element.scrollWidth;
  }, [layout.width]);

  return (
    <div className="ov-canvas" ref={scroller}>
      <div className="ov-plane" style={{ width: layout.width, height: layout.height }}>
        <svg className="ov-edges" width={layout.width} height={layout.height}>
          <Markers />
          {data.links.map((link) => {
            const from = layout.boxes.get(link.from_connection_id);
            const to = layout.boxes.get(link.to_connection_id);
            if (!from || !to) return null;
            const x1 = from.x;
            const x2 = to.x + W;
            const dx = Math.max(48, (x1 - x2) / 2);
            return (
              <path
                key={link.id}
                d={`M ${x1} ${from.y} C ${x1 - dx} ${from.y}, ${x2 + dx} ${to.y}, ${x2} ${to.y}`}
                className="ov-edge ov-edge-ok"
                markerEnd="url(#ov-arrow-ok)"
              />
            );
          })}
        </svg>
        {data.connections.map((connection) => {
          const box = layout.boxes.get(connection.id);
          if (!box) return null;
          return (
            <button
              key={connection.id}
              type="button"
              className="ov-node"
              data-status={connection.status}
              data-selected={selectedId === connection.id ? "true" : undefined}
              style={{ left: box.x, top: box.y - H / 2, width: W, height: H }}
              onClick={() => onSelect(connection.id)}
            >
              <span className="ov-node-icon"><Icon name="layers" size={18} /></span>
              <span className="ov-node-text"><b>{connection.name}</b><small>{connection.nodes.length.toLocaleString("fa-IR")} مرحله</small></span>
              <i className="ov-dot" data-status={connection.status} />
              <span className="ov-node-sub">{connection.issues[0] || (connection.enabled ? "فعال" : "غیرفعال")}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}