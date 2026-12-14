import { NextResponse } from "next/server";
import {
  beginLogin, browserConfig, browserSession, consumeLogin, cookie, cookieFlags,
  FLOW_COOKIE, FLOW_SECONDS, issueSession, loginProof, logout, matches, sameSite,
  SESSION_COOKIE, SESSION_SECONDS
} from "@/lib/browser-session";
import { authorizationUrl, exchangeLogin } from "@/lib/telegram-login";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;
type Context = { params: Promise<{ action: string }> };
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const fail = (status: number) => NextResponse.json({ ok: false }, { status, headers });

function finish(origin: string, error = "") {
  const response = NextResponse.redirect(new URL(error ? "/?login=" + error : "/", origin), { status: 303, headers });
  response.cookies.set(FLOW_COOKIE, "", { ...cookieFlags, maxAge: 0 });
  return response;
}

export async function GET(request: Request, context: Context) {
  const { action } = await context.params;
  const cfg = browserConfig(request);
  if (action === "session") {
    if (cfg && !sameSite(request, cfg.origin)) return fail(403);
    try {
      const session = cfg ? await browserSession(request, true) : null;
      return NextResponse.json({ available: Boolean(cfg), proof: session?.proof, expiresAt: session?.expiresAt }, { headers });
    } catch { return fail(503); }
  }
  if (action !== "callback" || !cfg) return fail(404);
  const seed = cookie(request, FLOW_COOKIE);
  const params = new URL(request.url).searchParams;
  if (!seed || params.getAll("state").length !== 1 || !matches(loginProof(seed).state, params.get("state") || "")) {
    return NextResponse.redirect(new URL("/?login=expired", cfg.origin), { status: 303, headers });
  }
  try {
    if (!(await consumeLogin(seed))) return finish(cfg.origin, "expired");
    const code = params.get("code");
    if (params.has("error")) return finish(cfg.origin, "cancelled");
    if (!code || code.length > 4096 || params.getAll("code").length !== 1) return finish(cfg.origin, "invalid");
    const user = await exchangeLogin(cfg, seed, code);
    const token = await issueSession(user, cookie(request, SESSION_COOKIE));
    if (!token) return finish(cfg.origin, "denied");
    const response = finish(cfg.origin);
    response.cookies.set(SESSION_COOKIE, token, { ...cookieFlags, maxAge: SESSION_SECONDS });
    return response;
  } catch {
    // Network and JOSE errors can contain credentials. Never reflect or log them.
    return finish(cfg.origin, "invalid");
  }
}

export async function POST(request: Request, context: Context) {
  const { action } = await context.params;
  const cfg = browserConfig(request);
  if (!cfg || !sameSite(request, cfg.origin)) return fail(403);
  if (action === "logout") {
    if (!await logout(request)) return fail(403);
    const response = NextResponse.json({ ok: true }, { headers });
    response.cookies.set(SESSION_COOKIE, "", { ...cookieFlags, maxAge: 0 });
    response.cookies.set(FLOW_COOKIE, "", { ...cookieFlags, maxAge: 0 });
    return response;
  }
  if (action !== "login") return fail(404);
  try {
    const seed = await beginLogin(request);
    if (!seed) return finish(cfg.origin, "limit");
    const response = NextResponse.redirect(authorizationUrl(cfg, seed), { status: 303, headers });
    response.cookies.set(FLOW_COOKIE, seed, { ...cookieFlags, maxAge: FLOW_SECONDS });
    return response;
  } catch {
    return finish(cfg.origin, "unavailable");
  }
}
