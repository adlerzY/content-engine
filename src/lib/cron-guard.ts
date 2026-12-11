import { timingSafeEqual } from "node:crypto";
import { runNewsTick } from "@/lib/news-engine";

export const CRON_MAX_DURATION_SECONDS = 25;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim() || "";
  const header = request.headers.get("authorization") || "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function handleCronTick(request: Request): Promise<Response> {
  if (!authorized(request)) {
    return Response.json({ ok: false, error: "Unauthorized" }, {
      status: 401,
      headers: { "Cache-Control": "no-store" }
    });
  }

  try {
    const result = await runNewsTick();
    return Response.json({ ok: true, hasMore: result.queueHasMore, ...result }, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown scheduler error";
    console.error("Content Engine scheduler tick failed:", message);
    return Response.json({ ok: false, error: message }, {
      status: 500,
      headers: { "Cache-Control": "no-store" }
    });
  }
}
