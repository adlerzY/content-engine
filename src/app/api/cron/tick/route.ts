import { handleCronTick } from "@/lib/cron-guard";

export const runtime = "nodejs";
export const maxDuration = 25;
export const dynamic = "force-dynamic";

// The legacy fetch/process paths intentionally call the unified scheduler too.
// This keeps old cron callers safe during migration without double-running work.
export async function POST(request: Request) {
  return handleCronTick(request);
}
