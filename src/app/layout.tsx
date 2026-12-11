import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import { TelegramProvider } from "@/lib/use-telegram";
import "./globals.css";

const vazirmatn = localFont({
  src: "../../public/fonts/Vazirmatn-UI.woff2",
  display: "swap",
  weight: "100 900",
  variable: "--font-vazirmatn"
});

export const metadata: Metadata = {
  title: "مدیریت محتوا",
  description: "محیط مدیریت و انتشار اخبار در پروژه‌های مستقل."
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b0c0f"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl" className={vazirmatn.variable}>
      <body>
        {/* Loaded before hydration so initData is available on the first client render. */}
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        <TelegramProvider>{children}</TelegramProvider>
      </body>
    </html>
  );
}