function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

export const config = {
  get databaseUrl() { return required("DATABASE_URL"); },
  get telegramBotToken() { return required("TELEGRAM_BOT_TOKEN"); },
  get telegramAdminId() {
    const id = Number(required("TELEGRAM_ADMIN_ID"));
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("TELEGRAM_ADMIN_ID must be a positive numeric Telegram user ID.");
    return id;
  },
  get telegramAdminChatId() { return required("TELEGRAM_ADMIN_CHAT_ID"); },
  get telegramChannelId() { return required("TELEGRAM_CHANNEL_ID"); },
  get telegramWebhookSecret() { return required("TELEGRAM_WEBHOOK_SECRET"); },
  get cronSecret() { return required("CRON_SECRET"); },
  get geminiApiKey() { return process.env.GEMINI_API_KEY?.trim() || ""; },
  get geminiModel() { return process.env.GEMINI_MODEL?.trim() || "gemini-3.1-flash-lite"; },
  get wowheadRssUrl() { return process.env.WOWHEAD_RSS_URL?.trim() || "https://www.wowhead.com/news/rss/all"; }
};
