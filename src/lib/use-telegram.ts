"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

export type TelegramWebApp = {
  initData: string;
  platform?: string;
  ready: () => void;
  expand: () => void;
  requestFullscreen?: () => void;
  isFullscreen?: boolean;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  disableVerticalSwipes?: () => void;
  BackButton?: {
    show: () => void;
    hide: () => void;
    onClick: (callback: () => void) => void;
    offClick: (callback: () => void) => void;
  };
  HapticFeedback?: {
    impactOccurred: (style: "light" | "medium" | "heavy" | "rigid" | "soft") => void;
    notificationOccurred: (type: "error" | "success" | "warning") => void;
  };
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export type TelegramStatus = "connecting" | "ready" | "outside";

const BACKGROUND = "#0a0a0a";

export function useTelegram() {
  const pathname = usePathname() || "/";
  const match = pathname.match(/^\/projects\/([^/]+)/);
  const projectId = match ? decodeURIComponent(match[1]) : "content-engine";
  const [initData, setInitData] = useState("");
  const [status, setStatus] = useState<TelegramStatus>("connecting");

  useEffect(() => {
    let timer: number | undefined;

    const connect = (): boolean => {
      const webApp = window.Telegram?.WebApp;
      if (!webApp?.initData) return false;
      window.clearTimeout(timer);
      webApp.ready();
      webApp.expand();
      webApp.disableVerticalSwipes?.();
      webApp.setHeaderColor?.(BACKGROUND);
      webApp.setBackgroundColor?.(BACKGROUND);
      try {
        webApp.requestFullscreen?.();
      } catch {
        webApp.expand();
      }
      setInitData(webApp.initData);
      setStatus("ready");
      return true;
    };

    if (!connect()) {
      timer = window.setTimeout(() => {
        if (!window.Telegram?.WebApp?.initData) setStatus("outside");
      }, 2500);
    }

    const onReady = () => { connect(); };
    window.addEventListener("telegram-webapp-ready", onReady);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("telegram-webapp-ready", onReady);
    };
  }, []);

  return { initData, status, projectId };
}
