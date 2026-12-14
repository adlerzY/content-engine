import { getHandler } from "@/lib/workflow/registry";
import type { FlatEdge, FlatGraph, Issue } from "@/lib/workflow/types";

export type ValidationRefs = {
  sources: Map<string, { enabled: boolean; archived: boolean }>;
  destinations: Map<string, { enabled: boolean }>;
  profiles: Map<string, { enabled: boolean }>;
  varNames: Set<string>;
  secretNames: Set<string>;
};

const ROOT_FIELDS = ["title", "body", "excerpt", "link", "imageUrl", "sourceName"];

export function hasErrors(issues: Issue[]): boolean {
  return issues.some((issue) => issue.level === "error");
}

export function validateGraph(graph: FlatGraph, refs: ValidationRefs | null): Issue[] {
  const issues: Issue[] = [];
  const push = (level: Issue["level"], code: string, message: string, nodeId?: string) => issues.push({ level, code, message, nodeId });
  const nodes = graph.nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));

  if (nodes.length === 0) {
    push("error", "empty", "Workflow هیچ مرحله‌ای ندارد.");
    return issues;
  }
  if (nodes.length > 200) push("error", "too_large", "تعداد مراحل از سقف ۲۰۰ بیشتر است.");

  const incoming = new Map<string, FlatEdge[]>();
  const outgoing = new Map<string, FlatEdge[]>();
  for (const edge of graph.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) {
      push("error", "dangling_edge", "یک اتصال به مرحله‌ای حذف‌شده اشاره می‌کند.");
      continue;
    }
    incoming.set(edge.to, [...(incoming.get(edge.to) || []), edge]);
    outgoing.set(edge.from, [...(outgoing.get(edge.from) || []), edge]);
  }

  const sources = nodes.filter((node) => node.kind === "source");
  const destinations = nodes.filter((node) => node.kind === "destination");
  const targets = new Set<string>();
  for (const node of destinations) {
    if (!node.refId) continue;
    if (targets.has(node.refId)) push("error", "repeated_target", "برای هر مقصد یک مرحلهٔ نهایی قرار بده و مسیرهای ورودی آن را پیش از ارسال ترکیب کن.", node.id);
    targets.add(node.refId);
  }
  if (sources.length === 0) push("error", "no_source", "هیچ منبعی در Workflow وجود ندارد.");
  if (destinations.length === 0) push("error", "no_destination", "هیچ مقصدی در Workflow وجود ندارد.");

  const indegree = new Map(nodes.map((node) => [node.id, (incoming.get(node.id) || []).length] as [string, number]));
  const queue = nodes.filter((node) => (indegree.get(node.id) || 0) === 0).map((node) => node.id);
  const order: string[] = [];
  while (queue.length) {
    const current = queue.shift() as string;
    order.push(current);
    for (const edge of outgoing.get(current) || []) {
      indegree.set(edge.to, (indegree.get(edge.to) || 0) - 1);
      if (indegree.get(edge.to) === 0) queue.push(edge.to);
    }
  }
  const acyclic = order.length === nodes.length;
  if (!acyclic) push("error", "cycle", "گراف شامل چرخه است.");

  const reachable = new Set<string>();
  const walk = sources.filter((node) => (incoming.get(node.id) || []).length === 0).map((node) => node.id);
  while (walk.length) {
    const current = walk.pop() as string;
    if (reachable.has(current)) continue;
    reachable.add(current);
    for (const edge of outgoing.get(current) || []) walk.push(edge.to);
  }

  const definedVars = new Set(refs?.varNames || []);
  for (const node of nodes) {
    if (node.kind === "variable" && Array.isArray(node.config.assignments)) {
      for (const entry of node.config.assignments as Array<{ name?: unknown }>) if (typeof entry.name === "string") definedVars.add(entry.name);
    }
  }

  for (const node of nodes) {
    const handler = getHandler(node.kind);
    const inEdges = incoming.get(node.id) || [];
    const outEdges = outgoing.get(node.id) || [];

    if (!handler) {
      push("error", "unknown_kind", `نوع مرحله «${node.kind}» پشتیبانی نمی‌شود.`, node.id);
      continue;
    }

    if (node.kind !== "source" && inEdges.length === 0) push("error", "no_input", `«${node.name}» ورودی ندارد.`, node.id);
    if (acyclic && !reachable.has(node.id)) push("error", "unreachable", `«${node.name}» از هیچ منبعی قابل دسترسی نیست.`, node.id);
    if (node.kind === "destination" && outEdges.length > 0) push("error", "destination_output", `«${node.name}» نباید خروجی داشته باشد.`, node.id);
    if (node.kind !== "destination" && outEdges.length === 0) push("warn", "dead_end", `«${node.name}» به جایی وصل نیست و جریان در آن متوقف می‌شود.`, node.id);

    for (const edge of outEdges) {
      if (edge.link) continue;
      if (handler.branching && edge.branch === "always") push("error", "branch_required", `خروجی «${node.name}» باید شاخه‌ی عبور یا رد داشته باشد.`, node.id);
      if (!handler.branching && edge.branch !== "always") push("error", "branch_unexpected", `«${node.name}» شاخه‌بندی ندارد.`, node.id);
    }
    if (handler.branching) {
      if (!outEdges.some((edge) => edge.branch === "pass")) push("warn", "no_pass", `شاخه‌ی عبور «${node.name}» مسیر ندارد.`, node.id);
      if (!outEdges.some((edge) => edge.branch === "fail")) push("warn", "no_fail", `شاخه‌ی رد «${node.name}» مسیر ندارد؛ خبر در این شاخه متوقف می‌شود.`, node.id);
    }

    for (const message of handler.validate ? handler.validate(node) : []) push("error", "config", `«${node.name}»: ${message}`, node.id);

    const configText = JSON.stringify(node.config);
    for (const match of configText.matchAll(/\{\{\s*vars\.([A-Za-z_][A-Za-z0-9_]*)/g)) {
      if (!definedVars.has(match[1])) push("warn", "unknown_variable", `«${node.name}»: متغیر ${match[1]} تعریف نشده است.`, node.id);
    }
    for (const match of configText.matchAll(/\{\{\s*secrets\.([A-Za-z_][A-Za-z0-9_]*)/g)) {
      if (node.kind !== "http") push("error", "secret_scope", `«${node.name}»: مقدار محرمانه فقط در مرحله HTTP قابل استفاده است.`, node.id);
      else if (refs && !refs.secretNames.has(match[1])) push("error", "unknown_secret", `«${node.name}»: مقدار محرمانه ${match[1]} تعریف نشده است.`, node.id);
    }

    if (refs) {
      if (node.kind === "source" && inEdges.length === 0) {
        const row = node.refId ? refs.sources.get(node.refId) : undefined;
        if (!node.refId || !row || row.archived) push("error", "source_ref", `«${node.name}» به منبع خبری معتبر وصل نیست.`, node.id);
        else if (!row.enabled) push("warn", "source_disabled", `منبع «${node.name}» غیرفعال است.`, node.id);
      }
      if (node.kind === "destination") {
        const row = node.refId ? refs.destinations.get(node.refId) : undefined;
        if (!row) push("error", "destination_ref", `«${node.name}» به مقصد معتبر وصل نیست.`, node.id);
        else if (!row.enabled) push("warn", "destination_disabled", `مقصد «${node.name}» غیرفعال است.`, node.id);
      }
      if (node.kind === "ai_agent" || node.kind === "jev") {
        const profileId = node.kind === "jev"
          ? (typeof node.config.agentProfileId === "string" ? node.config.agentProfileId : "")
          : node.refId || (typeof node.config.profileId === "string" ? node.config.profileId : "");
        const row = profileId ? refs.profiles.get(profileId) : undefined;
        if (profileId && !row) push("error", "profile_ref", `پروفایل AI «${node.name}» پیدا نشد.`, node.id);
        else if (row && !row.enabled) push("warn", "profile_disabled", `پروفایل AI «${node.name}» غیرفعال است.`, node.id);
      }
    }
  }

  if (acyclic) {
    const provided = new Map<string, Set<string>>();
    for (const id of order) {
      const node = byId.get(id);
      if (!node) continue;
      const handler = getHandler(node.kind);
      const parents = (incoming.get(id) || []).map((edge) => provided.get(edge.from)).filter((entry): entry is Set<string> => Boolean(entry));
      let inherited: Set<string>;
      if (parents.length === 0) inherited = new Set(ROOT_FIELDS);
      else {
        inherited = new Set(parents[0]);
        for (const other of parents.slice(1)) for (const field of [...inherited]) if (!other.has(field)) inherited.delete(field);
      }
      for (const field of handler?.requires || []) {
        if (!inherited.has(field)) push("error", "missing_field", `«${node.name}» به فیلد «${field}» نیاز دارد که مسیرهای ورودی آن را تأمین نمی‌کنند.`, node.id);
      }
      const own = new Set(inherited);
      for (const field of handler?.provides || []) own.add(field);
      provided.set(id, own);
    }
  }

  return issues.sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
}
