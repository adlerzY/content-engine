"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import Script from "next/script";

export type TelegramWebApp = {
  initData: string;
  platform?: string;
  version?: string;
  isFullscreen?: boolean;
  isVersionAtLeast?: (version: string) => boolean;
  ready: () => void;
  expand: () => void;
  requestFullscreen?: () => void;
  onEvent?: (event: string, callback: () => void) => void;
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

const BACKGROUND = "#101419";
const CONNECT_TIMEOUT_MS = 10_000;
export const LOGOUT_SIGNAL = "ce:web:logout";

type TelegramState = { initData: string; status: TelegramStatus; webAvailable?: boolean; issue?: string };

const TelegramContext = createContext<TelegramState>({ initData: "", status: "connecting" });

let configured = false;

function mark(webApp: TelegramWebApp) {
  const root = document.documentElement;
  root.dataset.tgFullscreen = webApp.isFullscreen ? "true" : "false";
  root.dataset.tgPlatform = webApp.platform || "unknown";
}

function goFullscreen(webApp: TelegramWebApp) {
  if (webApp.isFullscreen) return;
  if (webApp.isVersionAtLeast && !webApp.isVersionAtLeast("8.0")) return;
  try {
    webApp.requestFullscreen?.();
  } catch {
    webApp.expand();
  }
}

function configure(webApp: TelegramWebApp) {
  if (configured) return;
  configured = true;
  webApp.ready();
  webApp.expand();
  webApp.disableVerticalSwipes?.();
  webApp.setHeaderColor?.(BACKGROUND);
  webApp.setBackgroundColor?.(BACKGROUND);
  webApp.onEvent?.("fullscreenChanged", () => mark(webApp));
  webApp.onEvent?.("fullscreenFailed", () => {
    mark(webApp);
    webApp.expand();
  });
  goFullscreen(webApp);
  mark(webApp);
  const retry = () => {
    goFullscreen(webApp);
    window.setTimeout(() => mark(webApp), 400);
  };
  window.addEventListener("pointerdown", retry, { once: true });
}

export function TelegramProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TelegramState>({ initData: "", status: "connecting" });

  const [needsSdk, setNeedsSdk] = useState(false);
  const [sdkStatus, setSdkStatus] = useState<"waiting" | "ready" | "failed">("waiting");
  const demo = usePathname() === "/demo";
  useEffect(() => {
    if (demo) return;
    let timer: number | undefined;
    let cancelled = false;
    const controller = new AbortController();
    const params = new URLSearchParams(location.search);
    const issue = params.get("login") || "";
    // Telegram may remove its launch hash on navigation. Remember only the
    // environment in this tab, never signed data or a session credential.
    let embedded = /(?:^#|&)tgWebAppData=/.test(location.hash);
    try {
      if (embedded) sessionStorage.setItem("ce:mini", "1");
      else embedded = sessionStorage.getItem("ce:mini") === "1";
    } catch { /* storage unavailable */ }
    const onLogout = (event: StorageEvent) => { if (event.key === LOGOUT_SIGNAL) location.replace("/"); };

    const loadBrowser = async () => {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const result = await response.json() as { proof?: string; available: boolean; expiresAt?: number };
        if (cancelled) return;
        if (result.proof && result.expiresAt) {
          window.addEventListener("storage", onLogout);
          setState({ initData: result.proof, status: "ready" });
          timer = window.setTimeout(() => location.replace("/?login=expired"), Math.max(1000, result.expiresAt - Date.now()));
        } else {
          setState({ initData: "", status: "outside", webAvailable: result.available, issue });
        }
      } catch {
        if (!cancelled) setState({ initData: "", status: "outside", issue: "unavailable" });
      }
    };
    const webApp = window.Telegram?.WebApp;
    if (webApp?.initData) {
      configure(webApp);
      setState({ initData: webApp.initData, status: "ready" });
    } else if (embedded) {
      const fail = () => setState({ initData: "", status: "outside", issue: "mini" });
      if (sdkStatus === "waiting") {
        setNeedsSdk(true);
        timer = window.setTimeout(fail, CONNECT_TIMEOUT_MS);
      } else fail();
    } else {
      void loadBrowser();
    }
    const onRestore = (event: PageTransitionEvent) => { if (event.persisted) location.reload(); };
    window.addEventListener("pageshow", onRestore);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", onRestore);
      window.removeEventListener("storage", onLogout);
    };
  }, [demo, sdkStatus]);

  return (
    <TelegramContext.Provider value={state}>
      {!demo && needsSdk && (
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive"
          onReady={() => setSdkStatus("ready")} onError={() => setSdkStatus("failed")} />
      )}
      {children}
    </TelegramContext.Provider>
  );
}

export function useTelegram() {
  const state = useContext(TelegramContext);
  const pathname = usePathname() || "/";
  const projectId = useMemo(() => {
    const match = pathname.match(/^\/projects\/([^/]+)/);
    return match ? decodeURIComponent(match[1]) : "content-engine";
  }, [pathname]);
  return { ...state, projectId };
}
