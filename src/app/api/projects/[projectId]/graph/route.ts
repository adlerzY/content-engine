import { authorizeProject } from "@/lib/workspaces";
import { GraphError, loadSnapshot, permissionFor, runAction } from "@/lib/graph-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

const NO_STORE = { "Cache-Control": "no-store" };

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE });
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  try {
    const access = await authorizeProject(request, "queue.view", projectId);
    if (!access) return fail("Unauthorized", 401);
    return Response.json(await loadSnapshot(projectId, access.role), { headers: NO_STORE });
  } catch (error) {
    console.error("Graph snapshot failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری نمای کلی انجام نشد.", 500);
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

  const action = typeof payload.action === "string" ? payload.action : "";
  const kind = typeof payload.kind === "string" ? payload.kind : undefined;

  try {
    const access = await authorizeProject(request, permissionFor(action, kind), projectId);
    if (!access) return fail("برای این عملیات دسترسی کافی نداری.", 403);
    const result = await runAction(projectId, access, payload);
    return Response.json({ ok: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof GraphError) return fail(error.message, error.status);
    const message = error instanceof Error ? error.message : "Graph action failed";
    console.error("Graph action failed:", message);
    return fail(message.slice(0, 400), 400);
  }
}