import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { ensureSchema } from "@/lib/schema-runner";
import { verifyTelegramInitData } from "@/lib/telegram-webapp-auth";

export const SESSION_COOKIE = "__Host-nd-session";
export const FLOW_COOKIE = "__Host-nd-login";
export const SESSION_SECONDS = 8 * 60 * 60;
export const FLOW_SECONDS = 5 * 60;
export const cookieFlags = { secure: true, httpOnly: true, sameSite: "lax", path: "/" } as const;

const statements = [
  `CREATE TABLE IF NOT EXISTS browser_sessions (
  token_hash TEXT PRIMARY KEY,
  telegram_user_id BIGINT,
  expires_at TIMESTAMPTZ NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS browser_sessions_expiry_idx ON browser_sessions (expires_at)`,
  `CREATE TABLE IF NOT EXISTS login_limits (
  bucket TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
)`
];
const ensureAuth = () => ensureSchema("browser-sessions", statements);
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const random = () => randomBytes(32).toString("base64url");

export function browserConfig(request: Request) {
  const clientId = process.env.TELEGRAM_LOGIN_CLIENT_ID?.trim();
  const secret = process.env.TELEGRAM_LOGIN_CLIENT_SECRET?.trim();
  const base = process.env.APP_BASE_URL?.trim();
  if (!base || !clientId || !/^\d+$/.test(clientId) || !secret || !process.env.DATABASE_URL) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" || url.origin !== new URL(request.url).origin || url.username || url.password) return null;
    return { clientId, secret, origin: url.origin, redirect: url.origin + "/api/auth/callback" };
  } catch { return null; }
}

export function sameSite(request: Request, origin: string) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const from = request.headers.get("origin");
  return request.method === "GET" ? !from || from === origin : from === origin;
}

export function cookie(request: Request, name: string) {
  const prefix = name + "=";
  const found = (request.headers.get("cookie") ?? "").split(";").map((part) => part.trim()).filter((part) => part.startsWith(prefix));
  const value = found.length === 1 ? found[0].slice(prefix.length) : "";
  return /^[\w-]{43}$/.test(value) ? value : "";
}

function derive(key: string, purpose: string) {
  return createHmac("sha256", key).update(purpose).digest("base64url");
}

export function matches(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Keep only a digest in Postgres. State, nonce and verifier are independently
// derived from a short-lived HttpOnly cookie and never placed in local storage.
export function loginProof(seed: string) {
  const verifier = derive(seed, "pkce");
  return { verifier, challenge: hash(verifier), state: derive(seed, "state"), nonce: derive(seed, "nonce") };
}

export async function beginLogin(request: Request) {
  await ensureAuth();
  const seed = random();
  const ip = process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim() : "";
  const bucket = hash(ip || "shared");
  const rows = await db()`
    WITH limited AS (
      INSERT INTO login_limits (bucket, attempts, expires_at) VALUES (${bucket}, 1, NOW() + INTERVAL '1 minute')
      ON CONFLICT (bucket) DO UPDATE SET
        attempts = CASE WHEN login_limits.expires_at <= NOW() THEN 1 ELSE login_limits.attempts + 1 END,
        expires_at = CASE WHEN login_limits.expires_at <= NOW() THEN NOW() + INTERVAL '1 minute' ELSE login_limits.expires_at END
      RETURNING attempts
    ), cleanup AS (
      DELETE FROM browser_sessions WHERE expires_at < NOW()
    ), old_limits AS (
      DELETE FROM login_limits WHERE bucket <> ${bucket} AND expires_at < NOW()
    )
    INSERT INTO browser_sessions (token_hash, expires_at)
    SELECT ${hash(seed)}, NOW() + make_interval(secs => ${FLOW_SECONDS})
    FROM limited WHERE attempts <= ${ip ? 12 : 60}
    RETURNING token_hash
  `;
  return rows.length ? seed : null;
}

export async function consumeLogin(seed: string) {
  await ensureAuth();
  const rows = await db()`
    DELETE FROM browser_sessions WHERE token_hash = ${hash(seed)}
      AND telegram_user_id IS NULL AND expires_at > NOW() RETURNING token_hash
  `;
  return rows.length === 1;
}

export async function issueSession(userId: number, previous: string) {
  await ensureAuth();
  const token = random();
  const rows = await db()`
    WITH allowed AS (
      SELECT 1 WHERE ${userId === config.telegramAdminId}::boolean
        OR EXISTS (SELECT 1 FROM admin_users WHERE telegram_user_id = ${userId} AND enabled)
        OR EXISTS (SELECT 1 FROM project_members m JOIN workspace_projects p ON p.id = m.project_id
          WHERE m.telegram_user_id = ${userId} AND m.enabled AND p.status <> 'archived')
    ), revoke AS (
      DELETE FROM browser_sessions WHERE token_hash = ${hash(previous)} AND EXISTS (SELECT 1 FROM allowed)
    )
    INSERT INTO browser_sessions (token_hash, telegram_user_id, expires_at)
    SELECT ${hash(token)}, ${userId}, NOW() + make_interval(secs => ${SESSION_SECONDS}) FROM allowed
    RETURNING token_hash
  `;
  return rows.length ? token : null;
}

// The existing client already sends a per-request authentication header.
// On web it carries only the CSRF proof. It can never authenticate by itself.
export async function browserSession(request: Request, bootstrap = false) {
  const cfg = browserConfig(request);
  const token = cookie(request, SESSION_COOKIE);
  if (!cfg || !token || !sameSite(request, cfg.origin)) return null;
  const proof = "web." + derive(token, "csrf");
  if (!bootstrap && !matches(request.headers.get("x-telegram-init-data") || "", proof)) return null;
  await ensureAuth();
  const rows = await db()`
    SELECT telegram_user_id, expires_at FROM browser_sessions
    WHERE token_hash = ${hash(token)} AND telegram_user_id IS NOT NULL AND expires_at > NOW()
  `;
  const userId = Number(rows[0]?.telegram_user_id);
  if (!Number.isSafeInteger(userId) || userId <= 0) return null;
  return { userId, proof, expiresAt: new Date(String(rows[0].expires_at)).getTime() };
}

export async function requestUserId(request: Request) {
  const header = request.headers.get("x-telegram-init-data") || "";
  if (!header.startsWith("web.")) return verifyTelegramInitData(header);
  return (await browserSession(request))?.userId ?? null;
}

export async function logout(request: Request) {
  const token = cookie(request, SESSION_COOKIE);
  if (!token || !matches(request.headers.get("x-telegram-init-data") || "", "web." + derive(token, "csrf"))) return false;
  await ensureAuth();
  await db()`DELETE FROM browser_sessions WHERE token_hash = ${hash(token)}`;
  return true;
}
