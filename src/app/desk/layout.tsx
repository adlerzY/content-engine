import type { ReactNode } from "react";
import localFont from "next/font/local";
import { TelegramScript } from "./telegram-script";

const vazirmatn = localFont({
  src: "../../../public/fonts/Vazirmatn-UI.woff2",
  display: "swap",
  weight: "100 900",
  variable: "--font-vazirmatn"
});

export default function DeskLayout({ children }: { children: ReactNode }) {
  return (
    <div className={vazirmatn.variable}>
      <TelegramScript />
      {children}
    </div>
  );
}
