import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { browserConfig, loginProof, matches } from "./browser-session";

type Client = NonNullable<ReturnType<typeof browserConfig>>;
const issuer = "https://oauth.telegram.org";
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"), { timeoutDuration: 5000 });

export function authorizationUrl(client: Client, seed: string) {
  const { challenge, state, nonce } = loginProof(seed);
  const url = new URL("/auth", issuer);
  url.search = new URLSearchParams({
    response_type: "code", client_id: client.clientId, redirect_uri: client.redirect,
    scope: "openid profile", state, nonce, code_challenge_method: "S256", code_challenge: challenge
  }).toString();
  return url;
}

export async function verifiedTelegramId(token: string, clientId: string, nonce: string, resolver: JWTVerifyGetKey = keys) {
  const { payload } = await jwtVerify(token, resolver, {
    algorithms: ["RS256", "ES256"], issuer, audience: clientId, maxTokenAge: "5m",
    requiredClaims: ["sub", "exp", "iat", "nonce", "id"], clockTolerance: 10
  });
  // The account key used by Bot API and Mini App is the profile id, not the OIDC subject.
  if (typeof payload.sub !== "string" || !payload.sub || typeof payload.nonce !== "string" ||
      !matches(payload.nonce, nonce) || (payload.azp !== undefined && payload.azp !== clientId) ||
      (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId)) throw new Error("Invalid OIDC binding");
  if (typeof payload.id !== "number" && (typeof payload.id !== "string" || !/^[1-9]\d+$/.test(payload.id))) throw new Error("Invalid profile id");
  const userId = Number(payload.id);
  if (!Number.isSafeInteger(userId) || userId < 1) throw new Error("Invalid account");
  return userId;
}

export async function exchangeLogin(client: Client, seed: string, code: string) {
  const { verifier, nonce } = loginProof(seed);
  const credentials = Buffer.from(client.clientId + ":" + client.secret).toString("base64");
  const response = await fetch(issuer + "/token", {
    method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { authorization: "Basic " + credentials, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: client.redirect,
      client_id: client.clientId, code_verifier: verifier })
  });
  if (!response.ok) throw new Error("Exchange failed");
  const data = await response.json() as { id_token?: unknown };
  if (typeof data.id_token !== "string") throw new Error("No ID token");
  return verifiedTelegramId(data.id_token, client.clientId, nonce);
}
