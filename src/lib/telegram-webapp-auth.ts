import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "@/lib/config";

const MAX_AUTH_AGE_SECONDS = 24 * 60 * 60;
const MAX_FUTURE_SKEW_SECONDS = 60;

/** Validate Telegram Mini App initData and allow only the configured admin. */
export function isAuthorizedTelegramAdmin(initData: string): boolean {
  if (!initData || initData.length > 12_000) return false;

  try {
    const params = new URLSearchParams(initData);
    const receivedHash = params.get("hash");
    const authDate = Number(params.get("auth_date"));
    const userRaw = params.get("user");

    if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash) || !Number.isSafeInteger(authDate) || !userRaw) {
      return false;
    }

    const now = Math.floor(Date.now() / 1000);
    if (authDate > now + MAX_FUTURE_SKEW_SECONDS || now - authDate > MAX_AUTH_AGE_SECONDS) {
      return false;
    }

    const dataCheckString = [...params.entries()]
      .filter(([key]) => key !== "hash")
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");

    // Telegram Web Apps: HMAC_SHA256(bot_token, key="WebAppData"), then
    // HMAC_SHA256(data_check_string, key=secret_key).
    const secretKey = createHmac("sha256", "WebAppData")
      .update(config.telegramBotToken)
      .digest();
    const calculatedHash = createHmac("sha256", secretKey)
      .update(dataCheckString)
      .digest();
    const suppliedHash = Buffer.from(receivedHash, "hex");

    if (suppliedHash.length !== calculatedHash.length || !timingSafeEqual(suppliedHash, calculatedHash)) {
      return false;
    }

    const user = JSON.parse(userRaw) as { id?: unknown };
    return typeof user.id === "number" && Number.isSafeInteger(user.id) && user.id === config.telegramAdminId;
  } catch {
    return false;
  }
}
