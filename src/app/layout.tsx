import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Personal Content Engine",
  description: "Personal news collection and Telegram publishing workflow."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
