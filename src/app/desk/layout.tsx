import type { ReactNode } from "react";
import { TelegramScript } from "./telegram-script";

export default function DeskLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <TelegramScript />
      {children}
    </>
  );
}
