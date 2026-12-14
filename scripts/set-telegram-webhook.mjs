import dotenv from "dotenv";
dotenv.config({ path: [".env.local", ".env"] });

const { APP_BASE_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET } = process.env;
if (!APP_BASE_URL || !TELEGRAM_BOT_TOKEN || !/^[A-Za-z0-9_-]{1,256}$/.test(TELEGRAM_WEBHOOK_SECRET || "")) {
  throw new Error("Check APP_BASE_URL, TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET.");
}
const origin = new URL(APP_BASE_URL);
if (origin.protocol !== "https:" || origin.username || origin.password || origin.hostname === "your-app.vercel.app") {
  throw new Error("Use the configured HTTPS application origin.");
}
const url = new URL("/api/telegram/webhook", origin).href;
const updates = ["message", "callback_query", "channel_post", "edited_channel_post"];
if (!process.argv.includes("--apply")) {
  console.log("Preview only", url, updates, "Use --apply to register.");
} else {
  try {
    const call = async (method, body) => {
      const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
        method: "POST", redirect: "error", headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(10000), body: JSON.stringify(body)
      });
      const value = await response.json();
      if (!response.ok || !value.ok) throw new Error();
      return value.result;
    };
    const previous = await call("getWebhookInfo", {});
    if (previous.url && previous.url !== url) {
      console.error("Another webhook URL is already registered. No changes made.");
      process.exitCode = 1;
    } else {
      const allowed = previous.url && !previous.allowed_updates?.length ? [] : [...new Set([...(previous.allowed_updates ?? []), ...updates])];
      await call("setWebhook", { url, allowed_updates: allowed, secret_token: TELEGRAM_WEBHOOK_SECRET, drop_pending_updates: false });
      const current = await call("getWebhookInfo", {});
      if (current.url !== url || (current.allowed_updates?.length && !updates.every((kind) => current.allowed_updates.includes(kind)))) throw new Error();
      console.log("Webhook registered and verified", url);
    }
  } catch {
    console.error("Webhook registration or verification failed. Check Telegram settings.");
    process.exitCode = 1;
  }
}
