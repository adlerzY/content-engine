import type { IconName } from "@/components/icons";

export type NodeKind = "source" | "media" | "ai_agent" | "rule" | "jev" | "destination";
export type HealthStatus = "ok" | "error" | "warn" | "unknown" | "incomplete";
export type Health = { status: HealthStatus; detail: string };
export type Branch = "always" | "pass" | "fail";
export type RouteType = "domain" | "url_pattern" | "media_type";
export type Cfg = Record<string, unknown>;
export type MediaRoute = { id: string; type: RouteType; pattern: string; botId: string; mode: "downloader" | "direct" };
export type BotRole = "publisher" | "downloader";

export type GraphComponent = {
  id: string;
  kind: NodeKind;
  name: string;
  ref_id: string | null;
  config: Cfg;
  health: Health;
  usage: number;
};

export type GraphNode = {
  id: string;
  connection_id: string;
  component_id: string;
  kind: NodeKind;
  name: string;
  config: Cfg;
  position: number;
  health: Health;
  issues: string[];
};

export type GraphEdge = { id: string; connection_id: string; from_node: string; to_node: string; branch: Branch };
export type GraphLink = { id: string; from_connection_id: string; from_node_id: string; to_connection_id: string };

export type GraphConnection = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  nodes: GraphNode[];
  edges: GraphEdge[];
  issues: string[];
  status: HealthStatus;
};

export type GraphBot = {
  id: string;
  name: string;
  role: BotRole;
  transport: string;
  username: string;
  config: Cfg;
  enabled: boolean;
  health: Health;
  usage: number;
  system: boolean;
};

export type AiProfile = { id: string; name: string; model_id: string; enabled: boolean };

export type Snapshot = {
  ok: boolean;
  project: { id: string; name: string; status: string } | null;
  connections: GraphConnection[];
  components: GraphComponent[];
  links: GraphLink[];
  bots: GraphBot[];
  profiles: AiProfile[];
  permissions: string[];
};

export const KINDS: NodeKind[] = ["source", "media", "ai_agent", "rule", "jev", "destination"];

export const KIND_META: Record<NodeKind, { label: string; icon: IconName; tip: string; after: string; next: NodeKind[] }> = {
  source: {
    label: "منبع",
    icon: "rss",
    tip: "نقطه‌ی شروع جریان؛ RSS یا هر منبعی که خبر را وارد می‌کند.",
    after: "ادامه‌ی جریان را بساز؛ رسانه، AI، Rule یا مستقیم مقصد.",
    next: ["media", "ai_agent", "rule", "jev", "destination"]
  },
  media: {
    label: "رسانه",
    icon: "image",
    tip: "تصویر و ویدیو را از منبع تشخیص می‌دهد و مسیر ارسال مستقیم یا دانلود را تعیین می‌کند.",
    after: "پس از رسانه معمولاً AI یا مقصد می‌آید.",
    next: ["media", "ai_agent", "rule", "jev", "destination"]
  },
  ai_agent: {
    label: "عامل AI",
    icon: "cpu",
    tip: "متن خبر را با پروفایل مدل انتخابی بازنویسی یا خلاصه می‌کند.",
    after: "خروجی AI را فیلتر کن یا مستقیم منتشر کن.",
    next: ["media", "ai_agent", "rule", "jev", "destination"]
  },
  rule: {
    label: "Rule",
    icon: "sliders",
    tip: "شرط قطعی؛ خبر را بر اساس عنوان یا متن به شاخه‌ی عبور یا رد می‌فرستد.",
    after: "هر شاخه‌ی عبور یا رد می‌تواند مسیر جداگانه داشته باشد.",
    next: ["media", "ai_agent", "rule", "jev", "destination"]
  },
  jev: {
    label: "Jev",
    icon: "spark",
    tip: "ابزار تصمیم‌گیری هوشمند؛ با یک دستور متنی تصمیم می‌گیرد خبر ادامه پیدا کند یا نه.",
    after: "شاخه‌ی عبور و رد را جداگانه ادامه بده.",
    next: ["media", "ai_agent", "rule", "jev", "destination"]
  },
  destination: {
    label: "مقصد",
    icon: "send",
    tip: "جایی که خبر در نهایت منتشر می‌شود؛ کانال یا چت تلگرام.",
    after: "",
    next: []
  }
};

export const STATUS_LABEL: Record<HealthStatus, string> = {
  ok: "سالم",
  error: "خطا",
  warn: "هشدار",
  unknown: "بررسی‌نشده",
  incomplete: "ناقص"
};

export function depthsOf(ids: string[], pairs: Array<[string, string]>): Map<string, number> {
  const depth = new Map<string, number>(ids.map((id) => [id, 0] as [string, number]));
  const indegree = new Map<string, number>(ids.map((id) => [id, 0] as [string, number]));
  const adjacency = new Map<string, string[]>();
  for (const [from, to] of pairs) {
    if (!depth.has(from) || !depth.has(to)) continue;
    adjacency.set(from, [...(adjacency.get(from) || []), to]);
    indegree.set(to, (indegree.get(to) || 0) + 1);
  }
  const queue = ids.filter((id) => (indegree.get(id) || 0) === 0);
  while (queue.length) {
    const current = queue.shift() as string;
    for (const next of adjacency.get(current) || []) {
      depth.set(next, Math.max(depth.get(next) || 0, (depth.get(current) || 0) + 1));
      indegree.set(next, (indegree.get(next) || 0) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  return depth;
}

export function placeColumns(
  items: Array<{ key: string; depth: number; parents: string[] }>,
  rowHeight: number
): Map<string, number> {
  const positions = new Map<string, number>();
  const maxDepth = items.reduce((max, item) => Math.max(max, item.depth), 0);
  for (let level = 0; level <= maxDepth; level += 1) {
    const column = items
      .filter((item) => item.depth === level)
      .map((item, index) => {
        const known = item.parents
          .map((parent) => positions.get(parent))
          .filter((value): value is number => typeof value === "number");
        const desired = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : index * rowHeight;
        return { key: item.key, desired, index };
      })
      .sort((a, b) => a.desired - b.desired || a.index - b.index);
    let last = -Infinity;
    for (const entry of column) {
      const value = Math.max(entry.desired, last + rowHeight);
      positions.set(entry.key, value);
      last = value;
    }
  }
  return positions;
}

export const NODE_W = 232;
export const NODE_H = 86;
export const GHOST = 58;
export const COL_W = 312;
export const ROW_H = 136;
export const PAD = 56;

export type Placed = {
  key: string;
  node: GraphNode | null;
  parent: string | null;
  ghost: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  tip: string;
  required: boolean;
  hasChild: boolean;
};

export type PlacedEdge = { id: string; from: string; to: string; branch: Branch; ghost: boolean };
export type Layout = { placed: Placed[]; edges: PlacedEdge[]; width: number; height: number };

export function layoutConnection(connection: GraphConnection): Layout {
  const nodes = [...connection.nodes].sort((a, b) => a.position - b.position);
  const pairs = connection.edges.map((edge) => [edge.from_node, edge.to_node] as [string, string]);
  const depth = depthsOf(nodes.map((node) => node.id), pairs);
  const withChild = new Set(connection.edges.map((edge) => edge.from_node));
  const hasDestination = nodes.some((node) => node.kind === "destination");
  const hasSource = nodes.some((node) => node.kind === "source");

  type Item = {
    key: string;
    depth: number;
    parents: string[];
    node: GraphNode | null;
    parent: string | null;
    tip: string;
    required: boolean;
  };

  const items: Item[] = nodes.map((node) => ({
    key: node.id,
    depth: depth.get(node.id) || 0,
    parents: connection.edges.filter((edge) => edge.to_node === node.id).map((edge) => edge.from_node),
    node,
    parent: null,
    tip: "",
    required: false
  }));

  if (!hasSource) {
    items.push({
      key: "ghost:root",
      depth: 0,
      parents: [],
      node: null,
      parent: null,
      tip: nodes.length
        ? "هیچ منبعی در این Connection نیست؛ برای شروع جریان حداقل یک منبع لازم است."
        : "از اینجا شروع کن: یک منبع اضافه کن تا جریان خبر ساخته شود.",
      required: true
    });
  }

  for (const node of nodes) {
    if (withChild.has(node.id) || node.kind === "destination") continue;
    items.push({
      key: `ghost:${node.id}`,
      depth: (depth.get(node.id) || 0) + 1,
      parents: [node.id],
      node: null,
      parent: node.id,
      tip: hasDestination ? KIND_META[node.kind].after : "مقصد ضروری هنوز اضافه نشده؛ بدون آن هیچ خبری منتشر نمی‌شود.",
      required: !hasDestination
    });
  }

  const ys = placeColumns(items.map(({ key, depth: level, parents }) => ({ key, depth: level, parents })), ROW_H);
  const maxDepth = items.reduce((max, item) => Math.max(max, item.depth), 0);
  const width = maxDepth * COL_W + NODE_W + PAD * 2;
  const minY = Math.min(...items.map((item) => ys.get(item.key) || 0));
  const offset = PAD + NODE_H / 2 - minY;
  let maxY = 0;

  const placed: Placed[] = items.map((item) => {
    const ghost = !item.node;
    const w = ghost ? GHOST : NODE_W;
    const h = ghost ? GHOST : NODE_H;
    const y = (ys.get(item.key) || 0) + offset;
    maxY = Math.max(maxY, y + h / 2);
    return {
      key: item.key,
      node: item.node,
      parent: item.parent,
      ghost,
      x: width - PAD - item.depth * COL_W - w,
      y,
      w,
      h,
      tip: item.tip,
      required: item.required,
      hasChild: item.node ? withChild.has(item.node.id) : false
    };
  });

  const edges: PlacedEdge[] = [
    ...connection.edges.map((edge) => ({ id: edge.id, from: edge.from_node, to: edge.to_node, branch: edge.branch, ghost: false })),
    ...items
      .filter((item) => item.parent)
      .map((item) => ({ id: `ghost-edge:${item.key}`, from: item.parent as string, to: item.key, branch: "always" as Branch, ghost: true }))
  ];

  return { placed, edges, width, height: maxY + PAD + 48 };
}