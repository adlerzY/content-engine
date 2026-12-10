"use client";

import Script from "next/script";

export function TelegramScript() {
  return (
    <Script
      src="https://telegram.org/js/telegram-web-app.js"
      strategy="afterInteractive"
      onReady={() => {
        window.dispatchEvent(new Event("telegram-webapp-ready"));
      }}
    />
  );
}
