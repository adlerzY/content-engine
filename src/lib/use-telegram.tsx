"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

export type TelegramWebApp = {
  initData: string;
  platform?: string;
  version?: string;
  isVersionAtLeast?: (version: string) => boolean;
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

const BACKGROUND = "#0b0c0f";
const CONNECT_TIMEOUT_MS = 2500;

type TelegramState = { initData: string; status: TelegramStatus };

const TelegramContext = createContext<TelegramState>({ initData: "", status: "connecting" });

let configured = false;

/** The Mini App chrome is configured exactly once per page load, not per screen. */
function configure(webApp: TelegramWebApp) {
  if (configured) return;
  configured = true;
  webApp.ready();
  webApp.expand();
  webApp.disableVerticalSwipes?.();
  webApp.setHeaderColor?.(BACKGROUND);
  webApp.setBackgroundColor?.(BACKGROUND);
  const supportsFullscreen = webApp.isVersionAtLeast ? webApp.isVersionAtLeast("8.0") : true;
  if (supportsFullscreen) {
    try {
      webApp.requestFullscreen?.();
    } catch {
      webApp.expand();
    }
  }
}

export function TelegramProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TelegramState>({ initData: "", status: "connecting" });

  useEffect(() => {
    let timer: number | undefined;
    let cancelled = false;
    const startedAt = Date.now();

    const attempt = () => {
      if (cancelled) return;
      const webApp = window.Telegram?.WebApp;
      if (webApp?.initData) {
        configure(webApp);
        setState({ initData: webApp.initData, status: "ready" });
        return;
      }
      if (Date.now() - startedAt >= CONNECT_TIMEOUT_MS) {
        setState({ initData: "", status: "outside" });
        return;
      }
      timer = window.setTimeout(attempt, 50);
    };

    attempt();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  return <TelegramContext.Provider value={state}>{children}</TelegramContext.Provider>;
}

export function useTelegram() {
  const { initData, status } = useContext(TelegramContext);
  const pathname = usePathname() || "/";
  const projectId = useMemo(() => {
    const match = pathname.match(/^\/projects\/([^/]+)/);
    return match ? decodeURIComponent(match[1]) : "content-engine";
  }, [pathname]);
  return { initData, status, projectId };
}