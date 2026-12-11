"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type FetchInit = {
  initData: string;
  projectId?: string;
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
};

export async function apiFetch<T>(url: string, init: FetchInit): Promise<T> {
  const headers: Record<string, string> = { "x-telegram-init-data": init.initData };
  if (init.projectId) headers["x-project-id"] = init.projectId;
  if (init.body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers,
    cache: "no-store",
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal
  });
  const result = (await response.json().catch(() => null)) as (T & { ok?: boolean; error?: string }) | null;
  if (!response.ok || !result || result.ok === false) {
    throw new ApiError(result?.error || "ارتباط با سرور برقرار نشد.", response.status);
  }
  return result as T;
}

/* ───────── Tiny stale-while-revalidate store ─────────
 * Data survives navigation, so returning to a page renders instantly from the
 * cache while a background refresh runs. Identical in-flight requests are shared. */

type Snap<T> = { data: T | undefined; error: string; validating: boolean; at: number };

const EMPTY: Snap<never> = { data: undefined, error: "", validating: false, at: 0 };
const snaps = new Map<string, Snap<unknown>>();
const listeners = new Map<string, Set<() => void>>();
const inflight = new Map<string, Promise<void>>();

function write(key: string, patch: Partial<Snap<unknown>>) {
  snaps.set(key, { ...(snaps.get(key) ?? EMPTY), ...patch } as Snap<unknown>);
  listeners.get(key)?.forEach((listener) => listener());
}

export function revalidate<T>(key: string, fetcher: () => Promise<T>): Promise<void> {
  const running = inflight.get(key);
  if (running) return running;
  write(key, { validating: true });
  const job = fetcher()
    .then((data) => write(key, { data, error: "", validating: false, at: Date.now() }))
    .catch((reason: unknown) =>
      write(key, {
        error: reason instanceof Error ? reason.message : "ارتباط با سرور برقرار نشد.",
        validating: false
      })
    )
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, job);
  return job;
}

export function prefetch<T>(key: string, fetcher: () => Promise<T>, ttl = 30_000) {
  const current = snaps.get(key);
  if (current && Date.now() - current.at < ttl) return;
  void revalidate(key, fetcher);
}

export function setResource<T>(key: string, data: T) {
  write(key, { data, error: "", at: Date.now() });
}

export function useResource<T>(key: string | null, fetcher: () => Promise<T>, ttl = 20_000) {
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  const subscribe = useCallback(
    (listener: () => void) => {
      if (!key) return () => {};
      let set = listeners.get(key);
      if (!set) {
        set = new Set();
        listeners.set(key, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    [key]
  );
  const getSnapshot = useCallback(
    (): Snap<T> => ((key ? (snaps.get(key) as Snap<T> | undefined) : undefined) ?? (EMPTY as Snap<T>)),
    [key]
  );
  const snap = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY as Snap<T>);

  useEffect(() => {
    if (!key) return;
    const current = snaps.get(key);
    if (!current || Date.now() - current.at > ttl) void revalidate(key, () => fetcherRef.current());
  }, [key, ttl]);

  const reload = useCallback(
    () => (key ? revalidate(key, () => fetcherRef.current()) : Promise.resolve()),
    [key]
  );
  const mutate = useCallback(
    (updater: (previous: T | undefined) => T | undefined) => {
      if (!key) return;
      write(key, { data: updater(snaps.get(key)?.data as T | undefined) });
    },
    [key]
  );

  return {
    data: snap.data,
    error: snap.error,
    loading: key !== null && snap.data === undefined && !snap.error,
    validating: snap.validating,
    reload,
    mutate
  };
}