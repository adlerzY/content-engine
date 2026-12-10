import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

const baseUrl = process.env.APP_BASE_URL?.trim().replace(/\/$/, "");
const token = process.env.TELEGRAM_BOT_TOKEN?.trim();

if (!baseUrl || !token) {
  console.error("Set APP_BASE_URL and TELEGRAM_BOT_TOKEN in .env.local first.");
  process.exit(1);
}

let parsedUrl;
try {
  parsedUrl = new URL(baseUrl);
} catch {
  console.error("APP_BASE_URL is not a valid URL.");
  process.exit(1);
}

if (parsedUrl.protocol !== "https:") {
  console.error("APP_BASE_URL must use HTTPS for Telegram Mini Apps.");
  process.exit(1);
}

const response = await fetch(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    menu_button: {
      type: "web_app",
      text: "News Desk",
      web_app: { url: `${baseUrl}/desk` }
    }
  }),
  signal: AbortSignal.timeout(15_000)
});

const result = await response.json().catch(() => null);
if (!response.ok || !result?.ok) {
  console.error(result?.description || `Telegram returned HTTP ${response.status}`);
  process.exit(1);
}

console.log("Telegram menu button now opens:", `${baseUrl}/desk`);
