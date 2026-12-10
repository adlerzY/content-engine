import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

const baseUrl = process.env.APP_BASE_URL?.replace(/\/$/, "");
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

if (!baseUrl || !token || !secret) {
  console.error("Set APP_BASE_URL, TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET first.");
  process.exit(1);
}

const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    url: `${baseUrl}/api/telegram/webhook`,
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false
  })
});

const result = await response.json();
if (!response.ok || !result.ok) {
  console.error(result);
  process.exit(1);
}

console.log("Telegram webhook registered:", `${baseUrl}/api/telegram/webhook`);
