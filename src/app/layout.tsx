import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { TelegramScript } from "@/app/desk/telegram-script";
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
  themeColor: "#0a0a0a"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl" className={vazirmatn.variable}>
      <body>
        <TelegramScript />
        {children}
      </body>
    </html>
  );
}