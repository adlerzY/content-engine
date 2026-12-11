import { createHash, createHmac } from "node:crypto";

const REGION = "auto";
const SERVICE = "s3";

type R2Config = { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicBaseUrl: string };

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() || "";
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || "";
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || "";
  const bucket = process.env.R2_BUCKET?.trim() || "";
  const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") || "";
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicBaseUrl) return null;
  try {
    const parsed = new URL(publicBaseUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  } catch { return null; }
  return { accountId, accessKeyId, secretAccessKey, bucket, publicBaseUrl };
}

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}
function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac("sha256", key).update(value).digest();
}
function encodePath(value: string): string {
  return value.split("/").map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");
}

function signedHeaders(config: R2Config, method: "PUT" | "DELETE", key: string, body: Buffer, contentType = ""): { url: string; headers: Record<string, string> } {
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodePath(config.bucket)}/${encodePath(key)}`;
  const url = `https://${host}${canonicalUri}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256(body);
  const canonicalHeaderValues: Record<string, string> = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate
  };
  if (method === "PUT") canonicalHeaderValues["content-type"] = contentType;
  const headerNames = Object.keys(canonicalHeaderValues).sort();
  const canonicalHeaders = headerNames.map((name) => `${name}:${canonicalHeaderValues[name].trim()}`).join("\n");
  const headers: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate
  };
  if (method === "PUT") headers["content-type"] = contentType;
  const signedHeaderNames = headerNames.join(";");
  const canonicalRequest = [method, canonicalUri, "", canonicalHeaders, signedHeaderNames, payloadHash].join("\n");
  const scope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const dateKey = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const regionKey = hmac(dateKey, REGION);
  const serviceKey = hmac(regionKey, SERVICE);
  const signingKey = hmac(serviceKey, "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaderNames}, Signature=${signature}`;
  return { url, headers };
}

export async function uploadR2Object(config: R2Config, key: string, body: Buffer, contentType: string): Promise<string> {
  const request = signedHeaders(config, "PUT", key, body, contentType);
  // A copied ArrayBuffer-backed Blob is accepted by Node's fetch implementation
  // and avoids the Buffer/Uint8Array incompatibility in some Node releases.
  const payload = new ArrayBuffer(body.byteLength);
  new Uint8Array(payload).set(body);
  const bodyBlob = new Blob([payload], { type: contentType });
  const response = await fetch(request.url, { method: "PUT", headers: request.headers, body: bodyBlob });
  if (!response.ok) throw new Error(`Cloudflare R2 upload failed (HTTP ${response.status}).`);
  return `${config.publicBaseUrl}/${encodePath(key)}`;
}

export async function deleteR2Object(config: R2Config, key: string): Promise<void> {
  const request = signedHeaders(config, "DELETE", key, Buffer.alloc(0));
  const response = await fetch(request.url, { method: "DELETE", headers: request.headers });
  if (!response.ok && response.status !== 404) throw new Error(`Cloudflare R2 delete failed (HTTP ${response.status}).`);
}
