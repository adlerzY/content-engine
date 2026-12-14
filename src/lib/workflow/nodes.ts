import { tagged, tagsOf } from "./tags";
import { db } from "@/lib/db";
import { runAgent } from "@/lib/ai";
import { extractMediaUrls, planMedia, runDownloader, type Classified } from "@/lib/media";
import { extractArticleMedia } from "@/lib/media-extract";
import { cachedFile, createJobs, jobsFor, loadTelegramBots, pump, sweep, type JobSeed, type TgBot } from "@/lib/tg-downloader";
import { loadDownloaderSpec } from "@/lib/graph-store";
import { safeHttp } from "@/lib/safe-http";
import type { MediaRoute } from "@/lib/graph-types";
import { compare, evaluateConditions, getPath, renderValue, setPath, templateErrors, text, type Condition } from "@/lib/workflow/template";
import { clampInt, isRecord } from "@/lib/workflow/util";
import type { Cfg, Item, NodeHandler } from "@/lib/workflow/types";

const FIELD = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_]+){0,3}$/;
const LIMITS: Record<string, number> = { title: 500, body: 6000, excerpt: 6000, link: 2000, imageUrl: 2000, sourceName: 200 };

type Mapping = { field: string; value: string };
type Replacement = { field: string; pattern: string; with: string };
type Assignment = { name: string; value: string };
type MediaEntry = Record<string, unknown>;

function failure(message: string, retryable = false): Error {
  const error = new Error(message) as Error & { retryable?: boolean };
  error.retryable = retryable;
  return error;
}

function waiting(waitMs: number): Error {
  const error = new Error("در انتظار پاسخ بات دانلودر.") as Error & { waitMs?: number; retryable?: boolean };
  error.waitMs = waitMs;
  error.retryable = false;
  return error;
}

function platformsOf(config: unknown): string[] {
  const value = isRecord(config) ? config.platforms : null;
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function listOf<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

export function normalizeItem(item: Item): Item {
  const out: Item = { ...item };
  for (const [key, limit] of Object.entries(LIMITS)) {
    if (out[key] !== undefined && out[key] !== null) out[key] = text(out[key]).slice(0, limit);
  }
  if (out.media !== undefined && !Array.isArray(out.media)) out.media = [];
  if (Array.isArray(out.media)) out.media = out.media.slice(0, 8);
  if (JSON.stringify(out).length > 80_000) throw failure("حجم داده خروجی این مرحله بیش از حد مجاز است.");
  return out;
}

function dedupeMedia(items: MediaEntry[]): MediaEntry[] {
  const seen = new Set<string>();
  const result: MediaEntry[] = [];
  for (const entry of items) {
    const key = text(entry.fileId) || text(entry.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
  }
  return result.slice(0, 8);
}

export function mergeItems(items: Item[]): Item {
  const out: Item = {};
  for (const item of items) {
    for (const [key, value] of Object.entries(item)) {
      if (key === "tags") {
        out.tags = tagsOf(out.tags, value);
      } else if (key === "media" && Array.isArray(value)) {
        out.media = dedupeMedia([...(Array.isArray(out.media) ? out.media as MediaEntry[] : []), ...(value as MediaEntry[])]);
      } else if (key === "vars" && isRecord(value)) {
        out.vars = { ...(isRecord(out.vars) ? out.vars : {}), ...value };
      } else {
        out[key] = value;
      }
    }
  }
  return out;
}

function routesOf(cfg: Cfg): MediaRoute[] {
  return listOf<unknown>(cfg.routes).map((entry) => (isRecord(entry) ? entry : {})).map((entry) => ({
    id: text(entry.id),
    type: (["domain", "url_pattern", "media_type"].includes(text(entry.type)) ? text(entry.type) : "domain") as MediaRoute["type"],
    pattern: text(entry.pattern),
    botId: text(entry.botId),
    mode: (entry.mode === "direct" ? "direct" : "downloader") as MediaRoute["mode"]
  }));
}

function ruleSubject(item: Item, field: string): string {
  if (field === "title") return text(item.title);
  if (field === "excerpt") return text(item.excerpt);
  if (field === "body") return text(item.body);
  return `${text(item.title)}\n${text(item.excerpt)}\n${text(item.body)}`;
}

function parseVerdict(title: string, summary: string): { pass: boolean; score: number; reason: string } {
  const verdict = /^\s*pass/i.test(title);
  const match = /^\s*(\d{1,3})\s*[:\-]?\s*([\s\S]*)$/.exec(summary);
  const score = match ? Math.min(100, Number(match[1])) : verdict ? 100 : 0;
  return { pass: verdict, score, reason: (match ? match[2] : summary).trim().slice(0, 300) };
}

const source: NodeHandler = {
  kind: "source",
  requires: [],
  provides: ["title", "body", "excerpt", "link", "imageUrl", "sourceName"],
  defaultTimeoutSeconds: 5,
  async execute(ctx) {
    const hasUpstream = ctx.inputs.length > 0;
    const articleSource = ctx.article?.sourceId || null;
    if (!hasUpstream && articleSource && ctx.node.refId && ctx.node.refId !== articleSource) {
      return { output: ctx.input, skip: true };
    }
    return { output: ctx.input };
  }
};

const media: NodeHandler = {
  kind: "media",
  requires: ["title"],
  provides: ["media"],
  defaultTimeoutSeconds: 25,
  async execute(ctx) {
    const cfg = ctx.config;
    const item = ctx.input;
    if (ctx.mock) return { output: item, meta: { mock: true } };
    const withMedia = (entries: MediaEntry[]) => ({
      ...item, media: entries,
      tags: tagsOf(item.tags, entries.map((entry) => entry.kind === "video" ? "media.video" : "media.image"))
    });
    const existing = Array.isArray(item.media) ? item.media as MediaEntry[] : [];
    const maxMb = clampInt(cfg.maxDirectMb, 1, 20, 20);
    let jobs = ctx.dryRun ? [] : await jobsFor(ctx.runId, ctx.node.id);
    let tier = "";
    let scope = "";
    let pageError = "";

    if (jobs.length === 0) {
      const lead = text(item.imageUrl) || null;
      const link = text(item.link);
      const wantImages = cfg.extractImages !== false;
      const wantVideos = cfg.extractVideos !== false;
      let found: Classified[] = [];

      if (cfg.scanArticlePage !== false && link && !tagsOf(item.tags).includes("source.telegram")) {
        try {
          const report = await extractArticleMedia({
            link,
            lead,
            timeoutMs: Math.max(2_500, Math.min(8_000, ctx.deadline - Date.now() - 7_000))
          });
          found = report.items;
          tier = report.tier;
          scope = report.scope;
        } catch (error) {
          pageError = error instanceof Error ? error.message : "خواندن صفحه مقاله ناموفق بود.";
        }
      }
      if (found.length === 0) {
        found = extractMediaUrls({ imageUrl: lead, excerpt: text(item.excerpt) || text(item.body), link: null });
      }
      found = found
        .filter((entry) => (entry.kind === "image" && wantImages) || (entry.kind === "video" && wantVideos))
        .slice(0, 8);

      if (found.length === 0) {
        return { output: withMedia(existing), meta: { found: 0, tier, scope, pageError } };
      }

      const botRows = await db()`
        SELECT id, name, enabled, config FROM graph_bots WHERE project_id = ${ctx.projectId} AND role = 'downloader'
      ` as unknown as Array<{ id: string; name: string; enabled: boolean; config: unknown }>;
      const bots = new Map(botRows.map((row) => [
        row.id,
        { id: row.id, name: row.name, enabled: Boolean(row.enabled), platforms: platformsOf(row.config) }
      ] as [string, { id: string; name: string; enabled: boolean; platforms: string[] }]));
      const plan = await planMedia(found, routesOf(cfg), bots, { preferDirect: cfg.preferDirectUrl !== false, maxMb });
      if (ctx.dryRun) {
        const direct = plan.filter((entry) => entry.method === "direct");
        return { output: withMedia(dedupeMedia([...existing, ...direct])), meta: { preview: true, found: found.length, tier, scope, pageError } };
      }
      const telegramBots = new Map((await loadTelegramBots(ctx.projectId)).map((bot) => [bot.id, bot] as [string, TgBot]));
      const seeds: JobSeed[] = [];

      for (const [index, entry] of plan.entries()) {
        const kind: "image" | "video" = entry.kind === "image" ? "image" : "video";
        const common = { order: index, url: entry.url, kind, platform: entry.platform };

        if (entry.method === "direct") {
          seeds.push({ ...common, method: "direct" });
          continue;
        }
        if (entry.method !== "downloader") {
          seeds.push({ ...common, method: "skip", reason: entry.reason });
          continue;
        }

        const telegram = telegramBots.get(entry.botId);
        if (telegram) {
          const cached = cfg.reuseTelegramFiles === false ? null : await cachedFile(ctx.projectId, entry.url);
          if (cached) {
            seeds.push({ ...common, method: "cache", fileId: cached.fileId, fileKind: cached.fileKind });
          } else {
            seeds.push({ ...common, method: "downloader", botId: telegram.id, chatRef: telegram.chatRef, waitSeconds: telegram.waitSeconds });
          }
          continue;
        }

        const result = await runDownloader(await loadDownloaderSpec(ctx.projectId, entry.botId), entry.url, maxMb);
        if (result.ok) seeds.push({ ...common, url: result.fileUrl, kind: "video", method: "direct" });
        else seeds.push({ ...common, method: "skip", reason: result.reason });
      }

      await createJobs(ctx.projectId, ctx.runId, ctx.node.id, ctx.article?.id ?? null, seeds);
      await pump(ctx.projectId);
      jobs = await jobsFor(ctx.runId, ctx.node.id);
    }

    if (jobs.some((job) => job.status === "queued" || job.status === "sent")) {
      await sweep(ctx.projectId);
      jobs = await jobsFor(ctx.runId, ctx.node.id);
      if (jobs.some((job) => job.status === "queued" || job.status === "sent")) throw waiting(30_000);
    }

    const collected: MediaEntry[] = [];
    const skipped: MediaEntry[] = [];
    for (const job of jobs) {
      if (job.status === "done") {
        collected.push(job.file_id
          ? { kind: job.kind, url: job.source_url, fileId: job.file_id, fileKind: job.file_kind || "video", method: job.method, botId: "system", platform: job.platform }
          : { kind: job.kind, url: job.source_url, method: "direct", platform: job.platform });
      } else {
        skipped.push({ url: job.source_url, status: job.status, reason: job.error || job.last_text || "" });
      }
    }

    if (cfg.failOnMissing === true && skipped.some((entry) => entry.status === "failed" || entry.status === "timeout")) {
      throw failure("دریافت حداقل یکی از ویدیوها ناموفق بود.", false);
    }

    const merged = dedupeMedia([...existing, ...collected]);
    const firstImage = merged.find((entry) => entry.kind === "image" && text(entry.url) && !entry.fileId);
    return {
      output: { ...withMedia(merged), imageUrl: firstImage ? text(firstImage.url) : item.imageUrl },
      meta: { found: jobs.length, collected: collected.length, skipped, tier, scope, pageError }
    };
  }
};
const aiAgent: NodeHandler = {
  kind: "ai_agent",
  requires: ["title", "body"],
  provides: ["title", "body"],
  defaultTimeoutSeconds: 12,
  validate(node) {
    const errors: string[] = [];
    if (node.config.target === "field" && !FIELD.test(text(node.config.field))) errors.push("نام فیلد خروجی عامل AI معتبر نیست.");
    errors.push(...templateErrors(text(node.config.instruction)));
    return errors;
  },
  async execute(ctx) {
    const item = ctx.input;
    if (ctx.mock) return { output: item, meta: { mock: true } };
    const cfg = ctx.config;
    const profileId = ctx.node.refId || text(cfg.profileId) || null;
    const custom = cfg.task === "custom";
    const result = await runAgent({
      projectId: ctx.projectId,
      profileId,
      title: text(item.title),
      excerpt: text(item.body) || text(item.excerpt),
      link: text(item.link),
      instruction: ctx.render(text(cfg.instruction)),
      sourceId: ctx.article?.sourceId ?? null,
      useRules: !custom
    });
    const output: Item = { ...item };
    if (cfg.target === "field" && FIELD.test(text(cfg.field))) {
      setPath(output, text(cfg.field), result.summary);
    } else {
      output.title = result.title;
      output.body = result.summary;
    }
    return {
      output: normalizeItem(output),
      meta: { provider: result.provider, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens }
    };
  }
};

const rule: NodeHandler = {
  kind: "rule",
  branching: true,
  requires: ["title"],
  provides: [],
  defaultTimeoutSeconds: 5,
  validate(node) {
    const cfg = node.config;
    if (Array.isArray(cfg.conditions) && cfg.conditions.length) return [];
    const errors: string[] = [];
    if (!text(cfg.value).trim()) errors.push("مقدار شرط Rule خالی است.");
    if (cfg.operator === "regex") {
      try { new RegExp(text(cfg.value), "i"); } catch { errors.push("عبارت منظم معتبر نیست."); }
    }
    errors.push(...templateErrors(text(cfg.value)));
    return errors;
  },
  async execute(ctx) {
    const cfg = ctx.config;
    let pass: boolean;
    if (Array.isArray(cfg.conditions) && cfg.conditions.length) {
      pass = evaluateConditions(cfg.conditions as Condition[], cfg.combinator === "or" ? "or" : "and", ctx.scope);
    } else {
      const operator = ["contains", "not_contains", "starts_with", "regex"].includes(text(cfg.operator)) ? text(cfg.operator) : "contains";
      const value = ctx.render(text(cfg.value));
      if (cfg.field === "tags") {
        const normalize = (v: string) => cfg.caseSensitive === true ? v : v.toLowerCase();
        const needle = normalize(tagsOf(value)[0] || "");
        const found = tagsOf(ctx.input.tags).some((tag) => normalize(tag) === needle);
        pass = operator === "not_contains" ? !found : found;
      } else {
        pass = compare(ruleSubject(ctx.input, text(cfg.field) || "any"), operator, value, cfg.caseSensitive === true);
      }
    }
    return { output: tagged(ctx.input, cfg, pass), branch: pass ? "pass" : "fail", meta: { pass } };
  }
};

const jev: NodeHandler = {
  kind: "jev",
  branching: true,
  requires: ["title"],
  provides: [],
  defaultTimeoutSeconds: 12,
  validate(node) {
    const errors: string[] = [];
    if (!text(node.config.instruction).trim()) errors.push("دستور Jev خالی است.");
    if (text(node.config.agentComponentId) && !text(node.config.agentProfileId)) errors.push("پروفایل عامل تصمیم‌گیری در دسترس نیست.");
    errors.push(...templateErrors(text(node.config.instruction)));
    return errors;
  },
  async execute(ctx) {
    const cfg = ctx.config;
    const threshold = clampInt(cfg.threshold, 0, 100, 60);
    if (ctx.mock) {
      return { output: { ...tagged(ctx.input, cfg, true), decision: { score: 100, reason: "mock", pass: true } }, branch: "pass", meta: { mock: true } };
    }
    const directive = [
      "You are a strict editorial gatekeeper.",
      "Do not rewrite, translate or summarize the news.",
      `Decision criterion: ${ctx.render(text(cfg.instruction))}`,
      "Return title_fa as exactly PASS or FAIL.",
      "Return summary_fa in the form '<score from 0 to 100>: <one short reason>'."
    ].join("\n");
    const profileId = text(cfg.agentProfileId) || null;
    if (text(cfg.agentComponentId) && !profileId) throw failure("پروفایل عامل تصمیم‌گیری در نسخهٔ مسیر موجود نیست. عامل را بررسی کن و مسیر را دوباره منتشر کن.");
    const result = await runAgent({
      projectId: ctx.projectId,
      profileId,
      title: text(ctx.input.title),
      excerpt: text(ctx.input.body) || text(ctx.input.excerpt),
      link: text(ctx.input.link),
      instruction: directive,
      sourceId: ctx.article?.sourceId ?? null,
      useRules: false
    });
    const verdict = parseVerdict(result.title, result.summary);
    const pass = verdict.pass && verdict.score >= threshold;
    return {
      output: { ...tagged(ctx.input, cfg, pass), decision: { score: verdict.score, reason: verdict.reason, pass } },
      branch: pass ? "pass" : "fail",
      meta: { score: verdict.score, reason: verdict.reason, provider: result.provider, model: result.model }
    };
  }
};

const transform: NodeHandler = {
  kind: "transform",
  requires: ["title"],
  provides: [],
  defaultTimeoutSeconds: 5,
  validate(node) {
    const errors: string[] = [];
    const mappings = listOf<Mapping>(node.config.mappings);
    const replacements = listOf<Replacement>(node.config.replacements);
    if (mappings.length === 0 && replacements.length === 0) errors.push("هیچ نگاشت یا جایگزینی تعریف نشده است.");
    for (const entry of mappings) {
      if (!FIELD.test(text(entry.field))) errors.push(`نام فیلد معتبر نیست: ${text(entry.field)}`);
      errors.push(...templateErrors(text(entry.value)));
    }
    for (const entry of replacements) {
      try { new RegExp(text(entry.pattern), "gi"); } catch { errors.push(`عبارت منظم معتبر نیست: ${text(entry.pattern)}`); }
    }
    return errors;
  },
  async execute(ctx) {
    const out = JSON.parse(JSON.stringify(ctx.input)) as Item;
    for (const entry of listOf<Mapping>(ctx.config.mappings)) {
      setPath(out, entry.field, renderValue(text(entry.value), { ...ctx.scope, item: out, input: out }));
    }
    for (const entry of listOf<Replacement>(ctx.config.replacements)) {
      const current = getPath(out, entry.field);
      if (current === undefined) continue;
      setPath(out, entry.field, text(current).replace(new RegExp(entry.pattern, "gi"), ctx.render(text(entry.with))));
    }
    return { output: normalizeItem(out) };
  }
};

const merge: NodeHandler = {
  kind: "merge",
  requires: [],
  provides: [],
  defaultTimeoutSeconds: 5,
  async execute(ctx) {
    const outputs = ctx.inputs.map((entry) => entry.output);
    const strategy = text(ctx.config.strategy) || "merge";
    if (outputs.length === 0) return { output: ctx.input };
    if (strategy === "first") return { output: outputs[0] };
    if (strategy === "last") return { output: outputs[outputs.length - 1] };
    if (strategy === "concat_body") {
      const merged = mergeItems(outputs);
      merged.title = text(outputs[0].title);
      merged.body = outputs.map((entry) => text(entry.body)).filter(Boolean).join("\n\n");
      return { output: normalizeItem(merged) };
    }
    return { output: normalizeItem(mergeItems(outputs)) };
  }
};

const variable: NodeHandler = {
  kind: "variable",
  requires: [],
  provides: [],
  defaultTimeoutSeconds: 5,
  validate(node) {
    const errors: string[] = [];
    for (const entry of listOf<Assignment>(node.config.assignments)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(text(entry.name))) errors.push(`نام متغیر معتبر نیست: ${text(entry.name)}`);
      errors.push(...templateErrors(text(entry.value)));
    }
    return errors;
  },
  async execute(ctx) {
    const vars: Record<string, unknown> = { ...(isRecord(ctx.input.vars) ? ctx.input.vars : {}) };
    const base = isRecord(ctx.scope.vars) ? ctx.scope.vars : {};
    for (const entry of listOf<Assignment>(ctx.config.assignments)) {
      vars[entry.name] = renderValue(text(entry.value), { ...ctx.scope, vars: { ...base, ...vars } });
    }
    return { output: normalizeItem({ ...ctx.input, vars }) };
  }
};

const http: NodeHandler = {
  kind: "http",
  requires: [],
  provides: [],
  defaultTimeoutSeconds: 15,
  validate(node) {
    const errors: string[] = [];
    const url = text(node.config.url);
    if (!url.startsWith("https://") && !url.startsWith("{{")) errors.push("آدرس درخواست باید HTTPS باشد.");
    errors.push(...templateErrors(url), ...templateErrors(text(node.config.body)));
    return errors;
  },
  async execute(ctx) {
    const cfg = ctx.config;
    const method = cfg.method === "POST" ? "POST" : "GET";
    const target = text(cfg.target) || "http";
    if (ctx.mock || (ctx.dryRun && method !== "GET")) {
      return { output: { ...ctx.input, [target]: { mock: true } }, meta: { skipped: true } };
    }
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(isRecord(cfg.headers) ? cfg.headers : {})) headers[name] = ctx.render(text(value));
    const body = method === "POST" ? ctx.render(text(cfg.body)) : undefined;
    if (body && !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) headers["content-type"] = "application/json";
    const response = await safeHttp({
      url: ctx.render(text(cfg.url)),
      method,
      headers,
      body,
      timeoutMs: Math.max(1_000, Math.min(15_000, ctx.deadline - Date.now() - 500)),
      maxBytes: 300_000
    });
    if (response.status < 200 || response.status >= 300) {
      if (cfg.failOnStatus !== false) throw failure(`پاسخ HTTP ${response.status} از سرویس خارجی.`, response.status >= 500 || response.status === 429);
    }
    let parsed: unknown = response.body;
    try { parsed = JSON.parse(response.body); } catch { parsed = response.body.slice(0, 4000); }
    const path = text(cfg.responsePath);
    const value = path ? getPath(parsed, path) : parsed;
    return { output: normalizeItem({ ...ctx.input, [target]: value === undefined ? null : value }), meta: { status: response.status } };
  }
};

const destination: NodeHandler = {
  kind: "destination",
  requires: ["title", "body"],
  provides: [],
  defaultTimeoutSeconds: 5,
  async execute(ctx) {
    if (!ctx.node.refId) throw failure("این مرحله به مقصد واقعی وصل نیست.");
    const rows = await db()`
      SELECT id, name, enabled FROM destinations WHERE id = ${ctx.node.refId} AND project_id = ${ctx.projectId} LIMIT 1
    ` as unknown as Array<{ id: string; name: string; enabled: boolean }>;
    const row = rows[0];
    if (!row) throw failure("مقصد پیدا نشد.");
    if (!row.enabled) throw failure(`مقصد «${row.name}» غیرفعال است.`);
    const mode = ctx.config.mode === "review" ? "review" : "publish";
    return {
      output: { ...ctx.input, destination: { id: row.id, name: row.name } },
      meta: { intent: { destinationId: row.id, botId: text(ctx.config.publisherBotId), mode } }
    };
  }
};

export const BUILTIN_HANDLERS: NodeHandler[] = [source, media, aiAgent, rule, jev, transform, merge, variable, http, destination];
