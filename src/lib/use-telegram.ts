"use client";

import { useEffect, useState } from "react";

export type TelegramWebApp = {
  initData: string;
  ready: () => void;
  expand: () => void;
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

  return { initData, status };
}