import { readFile, writeFile } from "node:fs/promises";

const files = new Map();
const changed = new Set();

async function load(path) {
  if (!files.has(path)) files.set(path, await readFile(path, "utf8"));
  return files.get(path);
}

async function replaceOnce(path, before, after, label) {
  const source = await load(path);
  if (source.includes(after)) return;
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(`${path}: expected one occurrence for ${label}, found ${count}. No files were written.`);
  files.set(path, source.replace(before, after));
  changed.add(path);
}

async function replaceFunction(path, startMarker, endMarker, replacement, label) {
  const source = await load(path);
  const start = source.indexOf(startMarker);
  if (start < 0) {
    if (source.includes(replacement)) return;
    throw new Error(`${path}: start marker missing for ${label}. No files were written.`);
  }
  const end = source.indexOf(endMarker, start);
  if (end < 0) throw new Error(`${path}: end marker missing for ${label}. No files were written.`);
  files.set(path, source.slice(0, start) + replacement + "\n\n" + source.slice(end));
  changed.add(path);
}

const newTick = [
  'export async function runNewsTick(): Promise<{',
  '  status: "completed" | "skipped";',
  '  sources: IngestResult[];',
  '  processed: boolean;',
  '  processingFailed: boolean;',
  '  queueHasMore: boolean;',
  '  maintenance: { deletedArticles: number; deletedDedupRows: number; rebasedDedupRows: number; recoveredRuns: number; deletedRuns: number; deletedAiUsageEvents: number } | null;',
  '  reason?: string;',
  '}> {',
  '  const locked = await acquireLock("news-scheduler-tick", 25);',
  '  if (!locked) {',
  '    return { status: "skipped", sources: [], processed: false, processingFailed: false, queueHasMore: false, maintenance: null, reason: "A scheduler tick is already running." };',
  '  }',
  '',
  '  try {',
  '    await db()`',
  '      UPDATE articles',
  "      SET status = 'discovered', attempt_count = 0,",
  '          error_message = NULL, updated_at = NOW()',
  "      WHERE source_key = ${LEGACY_QUEUE_KEY} AND status = 'superseded'",
  '    `;',
  '',
  '    // Reserve one tick every ten minutes for maintenance. Running it as its',
  '    // own bounded operation prevents maintenance from starving when a source',
  '    // is polled every minute and avoids combining DB cleanup with AI or feeds.',
  '    const maintenanceLocked = await acquireLock("news-maintenance", 600);',
  '    if (maintenanceLocked) {',
  '      try {',
  '        const maintenance = await runNewsMaintenance();',
  '        return { status: "completed", sources: [], processed: false, processingFailed: false, queueHasMore: await hasDueQueueItem(), maintenance };',
  '      } catch (error) {',
  '        await releaseLock("news-maintenance");',
  '        throw error;',
  '      }',
  '    }',
  '',
  '    // Keep each invocation to one external operation. The queue is drained',
  "    // first; source ingestion is handled on a later tick. This keeps the HTTP",
  "    // request comfortably below cron-job.org's connection timeout.",
  '    if (await hasDueQueueItem()) {',
  '      const processed = await processNextNewsArticle();',
  '      return {',
  '        status: "completed", sources: [], processed: processed.processed,',
  '        processingFailed: processed.failed, queueHasMore: processed.hasMore,',
  '        maintenance: null',
  '      };',
  '    }',
  '',
  '    const dueSources = await db()`',
  '      SELECT id, name, kind, feed_url, enabled, poll_interval_minutes,',
  '             include_keywords, exclude_keywords, retention_days',
  '      FROM news_sources',
  '      WHERE enabled = TRUE AND archived_at IS NULL AND next_fetch_at <= NOW()',
  '      ORDER BY next_fetch_at ASC, created_at ASC',
  '      LIMIT 1',
  '    ` as unknown as NewsSource[];',
  '',
  '    if (dueSources[0]) {',
  '      const sourceResult = await ingestSource(dueSources[0]);',
  '      return {',
  '        status: "completed", sources: [sourceResult], processed: false,',
  '        processingFailed: false, queueHasMore: await hasDueQueueItem(), maintenance: null',
  '      };',
  '    }',
  '',
  '    return {',
  '      status: "completed", sources: [], processed: false,',
  '      processingFailed: false, queueHasMore: false, maintenance: null',
  '    };',
  '  } finally {',
  '    await releaseLock("news-scheduler-tick");',
  '  }',
  '}'
].join("\n");

await replaceFunction(
  "src/lib/news-engine.ts",
  "export async function runNewsTick(): Promise<{",
  "async function sendSourceReviewMessage",
  newTick,
  "bounded scheduler tick"
);

await replaceOnce(
  "src/lib/news-engine.ts",
  "  deletedRuns: number;\n}> {",
  "  deletedRuns: number;\n  deletedAiUsageEvents: number;\n}> {",
  "retain AI usage history using the configured log retention"
);
const oldMaintenanceTail = [
  "  const runRows = await sql`",
  "    DELETE FROM automation_runs",
  "    WHERE id IN (",
  "      SELECT id FROM automation_runs",
  "      WHERE status <> 'running'",
  "        AND finished_at < NOW() - make_interval(days => ${logRetentionDays})",
  "      ORDER BY finished_at ASC",
  "      LIMIT 500",
  "    )",
  "    RETURNING id",
  "  `;",
  "",
  "  return {",
  "    deletedArticles: articleRows.length,",
  "    deletedDedupRows: dedupRows.length,",
  "    rebasedDedupRows: rebasedDedupRows.length,",
  "    recoveredRuns: recoveredRunRows.length,",
  "    deletedRuns: runRows.length",
  "  };"
].join("\n");
const newMaintenanceTail = [
  "  const runRows = await sql`",
  "    DELETE FROM automation_runs",
  "    WHERE id IN (",
  "      SELECT id FROM automation_runs",
  "      WHERE status <> 'running'",
  "        AND finished_at < NOW() - make_interval(days => ${logRetentionDays})",
  "      ORDER BY finished_at ASC",
  "      LIMIT 500",
  "    )",
  "    RETURNING id",
  "  `;",
  "  const usageRows = await sql`",
  "    DELETE FROM ai_usage_events",
  "    WHERE id IN (",
  "      SELECT id FROM ai_usage_events",
  "      WHERE created_at < NOW() - make_interval(days => ${logRetentionDays})",
  "      ORDER BY created_at ASC",
  "      LIMIT 500",
  "    )",
  "    RETURNING id",
  "  `;",
  "",
  "  return {",
  "    deletedArticles: articleRows.length,",
  "    deletedDedupRows: dedupRows.length,",
  "    rebasedDedupRows: rebasedDedupRows.length,",
  "    recoveredRuns: recoveredRunRows.length,",
  "    deletedRuns: runRows.length,",
  "    deletedAiUsageEvents: usageRows.length",
  "  };"
].join("\n");
await replaceOnce("src/lib/news-engine.ts", oldMaintenanceTail, newMaintenanceTail, "bounded AI usage-event retention");

await replaceOnce(
  "src/lib/news-engine.ts",
  'const locked = await acquireLock("news-queue-worker", 50);',
  'const locked = await acquireLock("news-queue-worker", 22);',
  "short queue worker lock"
);
await replaceOnce(
  "src/lib/news-engine.ts",
  "async function requestPinnedFeed(url: URL, addresses: PublicFeedAddress[]): Promise<{",
  "async function requestPinnedFeed(url: URL, addresses: PublicFeedAddress[], timeoutMs: number): Promise<{",
  "feed request accepts a strict deadline"
);
await replaceOnce("src/lib/news-engine.ts", "signal: AbortSignal.timeout(20_000),", "signal: AbortSignal.timeout(timeoutMs),", "feed abort timeout");
await replaceOnce(
  "src/lib/news-engine.ts",
  'request.setTimeout(12_000, () => request.destroy(new Error("Feed request timed out.")));',
  'request.setTimeout(timeoutMs, () => request.destroy(new Error("Feed request timed out.")));',
  "feed socket timeout"
);

const oldDownload = [
  "async function downloadFeed(rawUrl: string): Promise<string> {",
  "  let currentUrl = rawUrl;",
  "",
  "  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {",
  "    const validated = await resolveSafeFeedUrl(currentUrl);",
  "    const response = await requestPinnedFeed(validated.url, validated.addresses);"
].join("\n");
const newDownload = [
  "async function downloadFeed(rawUrl: string): Promise<string> {",
  "  let currentUrl = rawUrl;",
  "  const deadline = Date.now() + 12_000;",
  "",
  "  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {",
  "    const remaining = deadline - Date.now();",
  '    if (remaining <= 500) throw new Error("مهلت دریافت فید به پایان رسید.");',
  "    const validated = await resolveSafeFeedUrl(currentUrl);",
  "    const response = await requestPinnedFeed(validated.url, validated.addresses, Math.min(7_500, remaining));"
].join("\n");
await replaceOnce("src/lib/news-engine.ts", oldDownload, newDownload, "global feed download deadline");

const oldPreviewTail = [
  '        { text: "🗑 رد خبر", callback_data: `reject:${articleId}` }',
  "      ]]",
  "    }",
  "  });",
  "}"
].join("\n");
const newPreviewTail = [
  '        { text: "🗑 رد خبر", callback_data: `reject:${articleId}` }',
  "      ]]",
  "    }",
  "  }, 7_000);",
  "}"
].join("\n");
await replaceOnce("src/lib/news-engine.ts", oldPreviewTail, newPreviewTail, "short private Telegram preview timeout");

await replaceOnce(
  "src/lib/telegram.ts",
  'export async function telegramRequest<T>(method: string, payload: Record<string, unknown>): Promise<T> {',
  'export async function telegramRequest<T>(method: string, payload: Record<string, unknown>, timeoutMs = 20_000): Promise<T> {',
  "Telegram request timeout parameter"
);
await replaceOnce("src/lib/telegram.ts", "signal: AbortSignal.timeout(20_000)", "signal: AbortSignal.timeout(timeoutMs)", "Telegram request timeout usage");
await replaceOnce("src/lib/wowhead.ts", "signal: AbortSignal.timeout(20_000)", "signal: AbortSignal.timeout(6_000)", "Wowhead source request timeout");

await replaceOnce(
  "src/app/desk/desk-client.tsx",
  '            <a className="desk-kicker" href="/desk/sources">مدیریت منابع خبری</a>',
  '            <a className="desk-kicker" href="/desk/sources">مدیریت منابع خبری</a>\n            <a className="desk-kicker" href="/desk/models">مدیریت مدل‌های AI</a>',
  "add AI model settings to the main desk navigation"
);

await replaceOnce(
  "src/app/api/desk/route.ts",
  'import { createPersianDraft } from "@/lib/ai";',
  'import { createPersianDraft, isAiConfigured } from "@/lib/ai";',
  "AI profile availability import"
);
await replaceOnce("src/app/api/desk/route.ts", 'import { config } from "@/lib/config";\n', "", "remove legacy Gemini-only guard dependency");
await replaceOnce(
  "src/app/api/desk/route.ts",
  '      if (!config.geminiApiKey) {\n        return Response.json({ ok: false, error: "کلید Gemini در محیط سرور تنظیم نشده است." }, { status: 503 });\n      }',
  '      if (!(await isAiConfigured())) {\n        return Response.json({ ok: false, error: "هیچ پروفایل AI فعال و قابل استفاده‌ای تنظیم نشده است." }, { status: 503 });\n      }',
  "regenerate action uses database AI profiles"
);

// Only write after all target patterns have been validated successfully.
for (const path of changed) await writeFile(path, files.get(path), "utf8");
console.log(`Phase 2 integration edits applied to ${changed.size} file(s):`);
for (const path of changed) console.log(`- ${path}`);
