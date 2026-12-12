import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { decryptSecret } from "@/lib/secret-box";

export async function telegramCall<T>(
  token: string,
  method: string,
  payload: Record<string, unknown>,
  timeoutMs = 12_000
): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs)
  });
  const result = await response.json().catch(() => null) as { ok?: boolean; result?: T; description?: string } | null;
  if (!response.ok || !result?.ok) {
    throw new Error(result?.description || `Telegram ${method} failed with HTTP ${response.status}`);
  }
  return result.result as T;
}

export async function resolveBotToken(projectId: string, botId: string | null | undefined): Promise<string> {
  if (!botId || botId === "system") return config.telegramBotToken;
  const rows = await db()`
    SELECT token_encrypted, role, enabled FROM graph_bots
    WHERE id = ${botId} AND project_id = ${projectId} LIMIT 1
  ` as unknown as Array<{ token_encrypted: string | null; role: string; enabled: boolean }>;
  const row = rows[0];
  if (!row || row.role !== "publisher" || !row.enabled || !row.token_encrypted) {
    throw new Error("Bot انتشار پیدا نشد یا غیرفعال است.");
  }
  return decryptSecret(row.token_encrypted);
}