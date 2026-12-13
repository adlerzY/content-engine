import { db } from "@/lib/db";
import { authorizeProject } from "@/lib/workspaces";
import { logActivity } from "@/lib/access";
import { classifyUrl, planMedia } from "@/lib/media";
import { extractArticleMedia } from "@/lib/media-extract";
import {
  cancelJob,
  jobCounts,
  loadTelegramBots,
  previewJobFile,
  recentJobs,
  retryJob,
  startProbe,
  sweep
} from "@/lib/tg-downloader";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

const NO_STORE = { "Cache-Control": "no-store" };

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE });
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  try {
    if (!(await authorizeProject(request, "queue.view", projectId))) return fail("Unauthorized", 401);
    const [jobs, counts, bots] = await Promise.all([recentJobs(projectId, 80), jobCounts(projectId), loadTelegramBots(projectId)]);
    return Response.json({ ok: true, jobs, counts, bots }, { headers: NO_STORE });
  } catch (error) {
    console.error("Media jobs load failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری کارهای رسانه انجام نشد.", 500);
  }
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  let payload: Record<string, unknown>;
  try {
    payload = await request.json() as Record<string, unknown>;
  } catch {
    return fail("درخواست JSON معتبر نیست.");
  }

  try {
    const access = await authorizeProject(request, "rules.manage", projectId);
    if (!access) return fail("برای این عملیات دسترسی کافی نداری.", 403);
    const action = text(payload.action, 30);

    if (action === "probe_page") {
      const url = text(payload.url, 2000);
      if (!url) return fail("آدرس مقاله را وارد کن.");
      const report = await extractArticleMedia({ link: url, lead: null, timeoutMs: 10_000 });
      const rows = await db()`
        SELECT id, name, enabled, config FROM graph_bots WHERE project_id = ${projectId} AND role = 'downloader'
      ` as unknown as Array<{ id: string; name: string; enabled: boolean; config: unknown }>;
      const bots = new Map(rows.map((row) => {
        const cfg = row.config && typeof row.config === "object" ? row.config as Record<string, unknown> : {};
        const platforms = Array.isArray(cfg.platforms) ? cfg.platforms.filter((item): item is string => typeof item === "string") : [];
        return [row.id, { id: row.id, name: row.name, enabled: Boolean(row.enabled), platforms }] as [string, { id: string; name: string; enabled: boolean; platforms: string[] }];
      }));
      const plan = await planMedia(report.items, [], bots, { preferDirect: true, maxMb: 20 });
      return Response.json({ ok: true, report, plan }, { headers: NO_STORE });
    }

    if (action === "send_test") {
      const url = classifyUrl(text(payload.url, 2000));
      if (!url) return fail("آدرس معتبر نیست.");
      const bot = (await loadTelegramBots(projectId)).find((item) => item.id === text(payload.botId, 80));
      if (!bot) return fail("بات دانلودر تلگرامی پیدا نشد.", 404);
      if (!bot.enabled) return fail("این بات غیرفعال است.", 409);
      const id = await startProbe(projectId, bot, url.url);
      await logActivity(access.id, "media.probe", id, url.url, projectId);
      return Response.json({ ok: true, runId: id }, { headers: NO_STORE });
    }

    if (action === "retry") {
      const done = await retryJob(projectId, text(payload.jobId, 80));
      return done ? Response.json({ ok: true }, { headers: NO_STORE }) : fail("این کار قابل تلاش مجدد نیست.", 409);
    }

    if (action === "cancel") {
      const done = await cancelJob(projectId, text(payload.jobId, 80));
      return done ? Response.json({ ok: true }, { headers: NO_STORE }) : fail("این کار قابل لغو نیست.", 409);
    }

    if (action === "preview") {
      await previewJobFile(projectId, text(payload.jobId, 80));
      return Response.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "sweep") {
      const woken = await sweep(projectId);
      return Response.json({ ok: true, woken: woken.length }, { headers: NO_STORE });
    }

    return fail("عملیات ناشناخته است.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Media jobs action failed";
    console.error("Media jobs action failed:", message);
    return fail(message.slice(0, 500), 400);
  }
}
