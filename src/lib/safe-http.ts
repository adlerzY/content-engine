import { request as httpsRequest, type RequestOptions } from "node:https";
import { resolveSafeFeedUrl } from "@/lib/feed-security";

export type SafeHttpResult = { status: number; headers: Record<string, string>; body: string };

export async function safeHttp(input: {
  url: string;
  method?: "GET" | "HEAD" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
}): Promise<SafeHttpResult> {
  const validated = await resolveSafeFeedUrl(input.url);
  const addresses = validated.addresses;
  const url = validated.url;
  const method = input.method ?? "GET";
  const timeoutMs = input.timeoutMs ?? 8_000;
  const maxBytes = input.maxBytes ?? 1_000_000;
  const payload = input.body ?? "";

  return new Promise<SafeHttpResult>((resolve, reject) => {
    const pinnedLookup: NonNullable<RequestOptions["lookup"]> = (_hostname, options, callback) => {
      const family = options.family;
      const candidates = family
        ? addresses.filter((item) => item.family === family)
        : [...addresses].sort((a, b) => a.family - b.family);
      if (!candidates.length) {
        callback(new Error("No validated public address is available for this host."), "", 0);
        return;
      }
      if (options.all) callback(null, candidates);
      else callback(null, candidates[0].address, candidates[0].family);
    };

    const headers: Record<string, string | number> = { "user-agent": "ContentEngine/1.0", ...(input.headers || {}) };
    if (payload) headers["content-length"] = Buffer.byteLength(payload);

    const request = httpsRequest({
      protocol: "https:",
      hostname: url.hostname,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method,
      servername: url.hostname,
      lookup: pinnedLookup,
      headers,
      signal: AbortSignal.timeout(timeoutMs)
    }, (response) => {
      const status = response.statusCode || 0;
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(response.headers)) {
        if (value !== undefined) out[key.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value);
      }
      if (method === "HEAD") {
        response.resume();
        resolve({ status, headers: out, body: "" });
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve({ status, headers: out, body: Buffer.concat(chunks).toString("utf8") });
      };
      response.on("data", (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += bytes.byteLength;
        chunks.push(bytes);
        if (total > maxBytes) {
          finish();
          response.destroy();
        }
      });
      response.on("end", finish);
      response.on("close", finish);
      response.on("error", (error) => {
        if (!done) reject(error);
      });
    });

    request.setTimeout(timeoutMs, () => request.destroy(new Error("درخواست از زمان مجاز عبور کرد.")));
    request.on("error", reject);
    if (payload) request.write(payload);
    request.end();
  });
}