"use client";

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ChangeEvent } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { Badge, Field, Modal, Shell, Skeleton, Toast } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { apiFetch, prefetch, setResource, useResource } from "@/lib/client-api";
import { useTelegram } from "@/lib/use-telegram";
import "./desk.css";

type Article = {
  id: string;
  source_title: string;
  source_name?: string | null;
  targets?: { name: string | null; enabled: boolean | null }[];
  project_status?: string;
  media_kinds?: string[];
  destination_name?: string | null;
  workflow_parent_id?: string | null;
  workflow_tags?: string[];
  source_excerpt?: string | null;
  draft_title: string | null;
  draft_body?: string | null;
  link: string;
  ai_mode: string;
  status: string;
  error_message: string | null;
  published_at: string | null;
  published_at_actual: string | null;
  created_at: string;
  updated_at: string;
};
type LatestRun = {
  status: string;
  scanned_count: number;
  drafted_count: number;
  finished_at: string | null;
} | null;
type QueueList = { articles: Article[]; latestRun: LatestRun };
type Cat = "review" | "working" | "queued" | "published" | "archive";
type Action = "save" | "regenerate" | "publish" | "reject" | "restore";
type ToastState = { tone: "ok" | "error"; message: string; undoId?: string };
type Entry = { article: Article; stamp: number };
type Item = { kind: "group"; key: string; label: string } | { kind: "row"; entry: Entry };

const NARROW_QUERY = "(max-width: 859px)";
const EMPTY_ARTICLES: Article[] = [];
const LOCKED = new Set(["scheduled", "publishing", "review_sending"]);
const PURGE_OPTIONS = [
  { value: "archive", label: "بایگانی (ردشده و فیلترشده)" },
  { value: "published", label: "منتشرشده (قدیمی‌تر از ۴۸ ساعت)" },
  { value: "failed", label: "خطای پردازش" }
];
const PURGE_AGES = [
  { value: "0", label: "همه" },
  { value: "7", label: "قدیمی‌تر از ۷ روز" },
  { value: "30", label: "قدیمی‌تر از ۳۰ روز" },
  { value: "90", label: "قدیمی‌تر از ۹۰ روز" }
];

const CATS: { key: Cat; label: string; short: string; statuses: string[]; empty: string }[] = [
  { key: "review", label: "برای بررسی", short: "بررسی", statuses: ["pending_review"], empty: "خبری منتظر تصمیم تو نیست." },
  { key: "working", label: "در پردازش", short: "پردازش", statuses: ["processing", "discovered", "processing_failed", "review_sending", "unassigned"], empty: "هیچ خبری در حال پردازش نیست." },
  { key: "queued", label: "در صف انتشار", short: "صف", statuses: ["scheduled", "publishing"], empty: "صف انتشار خالی است." },
  { key: "published", label: "منتشرشده", short: "منتشر", statuses: ["published"], empty: "هنوز خبری منتشر نشده است." },
  { key: "archive", label: "بایگانی", short: "بایگانی", statuses: ["rejected", "filtered", "superseded"], empty: "بایگانی خالی است." }
];
const CAT_OF: Record<string, Cat> = Object.fromEntries(
  CATS.flatMap((cat) => cat.statuses.map((status) => [status, cat.key] as [string, Cat]))
);

const numberFmt = new Intl.NumberFormat("fa-IR");
const timeFmt = new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" });
const dateFmt = new Intl.DateTimeFormat("fa-IR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("fa-IR", { weekday: "long", month: "long", day: "numeric" });
const fa = (value: number) => numberFmt.format(value);

const STATUS_LABELS: Record<string, string> = {
  discovered: "در صف پردازش",
  scheduled: "در صف انتشار",
  pending_review: "در انتظار بررسی",
  published: "منتشر شد",
  rejected: "رد شد",
  filtered: "فیلتر شد",
  processing_failed: "خطای پردازش",
  review_sending: "در حال آماده‌سازی",
  publishing: "در حال انتشار",
  processing: "در حال پردازش",
  unassigned: "بدون مسیر",
  superseded: "جایگزین شد"
};
const statusLabel = (status: string) => STATUS_LABELS[status] || status;

function toneOf(status: string): Tone {
  if (status === "published") return "ok";
  if (status === "pending_review") return "warn";
  if (status === "rejected" || status === "processing_failed") return "err";
  if (["publishing", "processing", "review_sending", "scheduled", "discovered"].includes(status)) return "info";
  if (status === "unassigned") return "warn";
  return "neutral";
}

function stampOf(article: Article, cat: Cat): number {
  const raw = cat === "review"
    ? article.published_at || article.created_at
    : cat === "published"
      ? article.published_at_actual || article.updated_at
      : article.updated_at;
  const time = raw ? new Date(raw).getTime() : 0;
  return Number.isNaN(time) ? 0 : time;
}

function startOfDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dayLabel(day: number, today: number): string {
  if (day <= 0) return "زمان نامشخص";
  const diff = Math.round((today - day) / 86_400_000);
  if (diff === 0) return "امروز";
  if (diff === 1) return "دیروز";
  return dayFmt.format(new Date(day));
}

function rowTime(stamp: number): string {
  if (!stamp) return "";
  return startOfDay(stamp) === startOfDay(Date.now()) ? timeFmt.format(new Date(stamp)) : dateFmt.format(new Date(stamp));
}

function haptic(kind: "tap" | "success" | "error") {
  const feedback = window.Telegram?.WebApp?.HapticFeedback;
  if (!feedback) return;
  if (kind === "tap") feedback.impactOccurred("light");
  else feedback.notificationOccurred(kind);
}

function subscribeNarrow(callback: () => void) {
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}
const getNarrow = () => window.matchMedia(NARROW_QUERY).matches;

const Row = memo(function Row({ article, stamp, current, selecting, checked, onSelect, onToggle, onWarm, onCool }: {
  article: Article;
  stamp: number;
  current: boolean;
  selecting: boolean;
  checked: boolean;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  onWarm: (id: string) => void;
  onCool: () => void;
}) {
  const tone = toneOf(article.status);
  const locked = selecting && LOCKED.has(article.status);
  return (
    <button
      type="button"
      id={`dk-row-${article.id}`}
      className="dk-row"
      data-tone={tone}
      data-selecting={selecting ? "true" : undefined}
      aria-current={!selecting && current ? "true" : undefined}
      aria-pressed={selecting ? checked : undefined}
      disabled={locked}
      onClick={() => (selecting ? onToggle(article.id) : onSelect(article.id))}
      onPointerEnter={(event) => { if (!selecting && event.pointerType === "mouse") onWarm(article.id); }}
      onPointerLeave={onCool}
      onBlur={onCool}
      onFocus={() => { if (!selecting) onWarm(article.id); }}
    >
      {selecting && <span className="dk-check" data-on={checked ? "true" : undefined}>{checked && <Icon name="check" size={13} />}</span>}
      <span className="dk-row-title" dir="auto">{article.draft_title || article.source_title}</span>
      <span className="dk-row-meta">
        <i />
        <span>{article.source_name || "منبع خبری"}</span>
        {article.workflow_parent_id && <b>← {article.destination_name || "مقصد حذف‌شده"}</b>}
        <span>·</span>
        <span className="dk-state">{statusLabel(article.status)}</span>
        <time>{rowTime(stamp)}</time>
      </span>
    </button>
  );
});

export function DeskClient({ projectId: requestedProjectId, initialView }: { projectId?: string; initialView?: string } = {}) {
  const { initData, projectId: routeProjectId } = useTelegram();
  const projectId = requestedProjectId || routeProjectId;
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/queue`;
  const isNarrow = useSyncExternalStore(subscribeNarrow, getNarrow, () => false);

  const [subset, setSubset] = useState(initialView === "attention" || initialView === "processing" ? initialView : "");
  const [cat, setCat] = useState<Cat>(subset ? "working" : initialView === "queued" ? "queued" : "review");
  const [source, setSource] = useState("all");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "detail">("list");
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [busy, setBusy] = useState<Action | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const pickedRef = useRef(Boolean(subset || initialView === "review" || initialView === "queued"));
  const syncedRef = useRef("");
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [purgeScope, setPurgeScope] = useState("archive");
  const [purgeAge, setPurgeAge] = useState("30");

  const list = useResource<QueueList>(
    initData ? `queue:${projectId}` : null,
    () => apiFetch<QueueList>(endpoint, { initData, projectId }),
    15_000
  );
  const { reload: reloadList } = list;
  const articles = list.data?.articles ?? EMPTY_ARTICLES;

  /* Keep the queue fresh without hammering the database. */
  useEffect(() => {
    if (!initData) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void reloadList(); }, 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") void reloadList(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [initData, reloadList]);

  const counts = useMemo(() => {
    const result: Record<Cat, number> = { review: 0, working: 0, queued: 0, published: 0, archive: 0 };
    for (const article of articles) {
      const key = CAT_OF[article.status];
      if (key) result[key] += 1;
    }
    return result;
  }, [articles]);

  const attention = useMemo(
    () => articles.filter((article) => ["processing_failed", "review_sending", "unassigned"].includes(article.status)).length,
    [articles]
  );

  useEffect(() => {
    if (pickedRef.current || !list.data) return;
    pickedRef.current = true;
    if (counts.review === 0) {
      const first = CATS.find((item) => counts[item.key] > 0);
      if (first) setCat(first.key);
    }
  }, [list.data, counts]);

  const sourceNames = useMemo(
    () => [...new Set(articles.map((article) => article.source_name).filter((name): name is string => Boolean(name)))],
    [articles]
  );

  const visible = useMemo<Entry[]>(() => {
    const needle = deferredSearch.trim().toLocaleLowerCase();
    return articles
      .filter((article) => {
        if (CAT_OF[article.status] !== cat) return false;
        if (cat === "working" && subset && (subset === "processing") !== ["processing", "discovered"].includes(article.status)) return false;
        if (source !== "all" && article.source_name !== source) return false;
        if (!needle) return true;
        return `${article.draft_title || ""} ${article.source_title || ""} ${article.source_name || ""} ${article.destination_name || ""} ${article.workflow_tags?.join(" ") || ""}`.toLocaleLowerCase().includes(needle);
      })
      .map((article) => ({ article, stamp: stampOf(article, cat) }))
      .sort((a, b) => b.stamp - a.stamp);
  }, [articles, cat, source, deferredSearch, subset]);

  const items = useMemo<Item[]>(() => {
    const result: Item[] = [];
    const today = startOfDay(Date.now());
    let lastDay = -1;
    for (const entry of visible) {
      const day = entry.stamp ? startOfDay(entry.stamp) : 0;
      if (day !== lastDay) {
        lastDay = day;
        result.push({ kind: "group", key: `g${day}`, label: dayLabel(day, today) });
      }
      result.push({ kind: "row", entry });
    }
    return result;
  }, [visible]);
  const selectable = useMemo(() => visible.filter((entry) => !LOCKED.has(entry.article.status)), [visible]);
  const allPicked = selectable.length > 0 && picked.size === selectable.length;

  useEffect(() => {
    setPicked((current) => {
      if (current.size === 0) return current;
      const allowed = new Set(selectable.map((entry) => entry.article.id));
      const next = new Set([...current].filter((id) => allowed.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [selectable]);

  const togglePicked = useCallback((id: string) => {
    haptic("tap");
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = () => setPicked(allPicked ? new Set() : new Set(selectable.map((entry) => entry.article.id)));

  const exitSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
  };

  const runDelete = async () => {
    if (!initData || bulkBusy || picked.size === 0) return;
    const ids = [...picked];
    setBulkBusy(true);
    setToast(null);
    let removed = 0;
    try {
      for (let index = 0; index < ids.length; index += 200) {
        const result = await apiFetch<{ removed: number }>(endpoint, {
          method: "POST",
          initData,
          projectId,
          body: { action: "delete", ids: ids.slice(index, index + 200) }
        });
        removed += Number(result.removed || 0);
      }
      const skipped = ids.length - removed;
      setDeleteOpen(false);
      exitSelecting();
      await reloadList();
      haptic("success");
      setToast({
        tone: "ok",
        message: skipped > 0
          ? `${fa(removed)} خبر حذف شد. ${fa(skipped)} مورد چون در حال پردازش یا انتشار بود یا کمتر از ۴۸ ساعت پیش منتشر شده بود، حذف نشد.`
          : `${fa(removed)} خبر حذف شد.`
      });
    } catch (reason) {
      setDeleteOpen(false);
      await reloadList();
      haptic("error");
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "حذف انجام نشد." });
    } finally {
      setBulkBusy(false);
    }
  };

  const runPurge = async () => {
    if (!initData || bulkBusy) return;
    setBulkBusy(true);
    setToast(null);
    try {
      const result = await apiFetch<{ removed: number; protectedCount: number }>(endpoint, {
        method: "POST",
        initData,
        projectId,
        body: { action: "purge", scope: purgeScope, olderThanDays: Number(purgeAge) }
      });
      setPurgeOpen(false);
      exitSelecting();
      await reloadList();
      haptic("success");
      const kept = Number(result.protectedCount || 0);
      setToast({
        tone: "ok",
        message: kept > 0
          ? `${fa(Number(result.removed || 0))} خبر حذف شد. ${fa(kept)} خبر منتشرشده‌ی کمتر از ۴۸ ساعت حفظ شد.`
          : `${fa(Number(result.removed || 0))} خبر حذف شد.`
      });
    } catch (reason) {
      setPurgeOpen(false);
      haptic("error");
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "پاکسازی انجام نشد." });
    } finally {
      setBulkBusy(false);
    }
  };

  const selected = useMemo(() => articles.find((article) => article.id === selectedId) ?? null, [articles, selectedId]);

  const detailKey = (id: string) => `article:${projectId}:${id}`;
  const detail = useResource<Article>(
    initData && selectedId ? detailKey(selectedId) : null,
    () => apiFetch<{ article: Article }>(`${endpoint}?id=${selectedId}`, { initData, projectId }).then((result) => result.article),
    30_000
  );
  const full = detail.data?.id === selectedId ? detail.data : null;
  const siblings = selected?.workflow_parent_id
    ? articles.filter((other) => other.id !== selected.id && other.workflow_parent_id === selected.workflow_parent_id)
    : [];
  const targets = full?.targets?.filter((target) => target.enabled).map((target) => target.name) ?? [];
  const media = full?.media_kinds ?? [];
  const blocked = !full ? "" : full.status !== "pending_review" ? "وضعیت خبر تغییر کرده است. فهرست را تازه کن." : full.project_status !== "active" ? "برای انتشار، ابتدا پروژه را فعال کن."
    : !targets.length ? "این خبر مقصد فعال ندارد. مسیر و مقصد را پیش از انتشار بررسی کن." : "";
  const mediaLabels: Record<string, string> = { image: "عکس", video: "ویدیو", audio: "صوت", document: "فایل" };
  const { reload: reloadDetail } = detail;

  /* Refresh the open article once whenever the list reports a newer version. */
  useEffect(() => {
    if (!selected || !full) return;
    if (new Date(full.updated_at).getTime() === new Date(selected.updated_at).getTime()) return;
    const signature = `${selected.id}:${selected.updated_at}`;
    if (syncedRef.current === signature) return;
    syncedRef.current = signature;
    void reloadDetail();
  }, [selected, full, reloadDetail]);

  useEffect(() => { setEditing(false); setConfirming(false); }, [selectedId]);

  /* Desktop always shows something; mobile waits for a tap. */
  useEffect(() => {
    if (isNarrow || search !== deferredSearch) return;
    if (!visible.some((entry) => entry.article.id === selectedId)) setSelectedId(visible[0]?.article.id ?? null);
  }, [visible, selectedId, isNarrow, search, deferredSearch]);

  useEffect(() => {
    if (isNarrow || !selectedId) return;
    document.getElementById(`dk-row-${selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId, isNarrow]);

  useEffect(() => { if (view === "detail" && !selected) setView("list"); }, [view, selected]);

  const openArticle = useCallback((id: string) => {
    haptic("tap");
    setSelectedId(id);
    if (window.matchMedia(NARROW_QUERY).matches) setView("detail");
  }, []);
  const closeDetail = useCallback(() => setView("list"), []);

  useEffect(() => {
    const back = window.Telegram?.WebApp?.BackButton;
    if (!back || !isNarrow || view !== "detail") return;
    back.show();
    back.onClick(closeDetail);
    return () => { back.offClick(closeDetail); back.hide(); };
  }, [isNarrow, view, closeDetail]);

  const warmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelWarm = useCallback(() => {
    if (warmTimer.current !== null) clearTimeout(warmTimer.current);
  }, []);
  useEffect(() => cancelWarm, [cancelWarm, projectId, initData]);
  const warm = useCallback((id: string) => {
    if (!initData) return;
    cancelWarm();
    warmTimer.current = setTimeout(() => prefetch(`article:${projectId}:${id}`, () =>
      apiFetch<{ article: Article }>(`${endpoint}?id=${id}`, { initData, projectId }).then((result) => result.article)
    ), 160);
  }, [initData, projectId, endpoint, cancelWarm]);

  /* j / k move through the list, "/" focuses search (desktop). */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open],.ce-modal-root')) return;
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable));
      if (event.key === "/" && !typing) { event.preventDefault(); searchRef.current?.focus(); return; }
      if (typing || confirming || editing) return;
      const move = event.key === "j" ? 1 : event.key === "k" ? -1 : 0;
      if (!move) return;
      event.preventDefault();
      const index = visible.findIndex((entry) => entry.article.id === selectedId);
      const next = visible[Math.min(visible.length - 1, Math.max(0, index + move))];
      if (next) setSelectedId(next.article.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, selectedId, confirming, editing]);

  const perform = async (action: Action, id: string, payload?: { title: string; body: string }, nextId?: string | null): Promise<boolean> => {
    if (!initData || busy) return false;
    setBusy(action);
    setToast(null);
    try {
      const result = await apiFetch<{ article: Article }>(endpoint, {
        method: "POST",
        initData,
        projectId,
        body: { action, articleId: id, title: payload?.title, body: payload?.body }
      });
      const article = result.article;
      list.mutate((previous) => previous
        ? { ...previous, articles: previous.articles.map((item) => item.id === article.id ? { ...item, ...article } : item) }
        : previous);
      setResource(detailKey(article.id), article);
      haptic("success");

      if (action === "publish") {
        setToast({ tone: "ok", message: article.status === "published" ? "خبر با موفقیت منتشر شد." : "خبر در صف انتشار قرار گرفت و طبق محدودیت مقصدها ارسال می‌شود." });
      } else if (action === "reject") {
        setToast({ tone: "ok", message: "خبر به بایگانی رفت.", undoId: article.id });
      } else if (action === "restore") {
        setSubset("");
        setCat("review");
        setSelectedId(article.id);
        setToast({ tone: "ok", message: "خبر به صف بررسی برگشت؛ انتشار خودکار انجام نمی‌شود." });
      } else if (action === "regenerate") {
        setToast({ tone: "ok", message: "پیش‌نویس تازه آماده شد." });
      } else {
        setToast({ tone: "ok", message: "تغییرات ذخیره شد." });
      }

      if (action === "publish" || action === "reject") {
        setSelectedId(nextId ?? article.id);
        setView("list");
      }
      if (action !== "restore") setEditing(false);
      return true;
    } catch (reason) {
      setToast({ tone: "error", message: reason instanceof Error ? reason.message : "عملیات انجام نشد." });
      haptic("error");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const neighbourOf = (id: string): string | null => {
    const index = visible.findIndex((entry) => entry.article.id === id);
    return visible[index + 1]?.article.id ?? visible[index - 1]?.article.id ?? null;
  };

  const startEdit = () => {
    if (!full && !selected) return;
    setDraftTitle(full?.draft_title || full?.source_title || selected?.draft_title || selected?.source_title || "");
    setDraftBody(full?.draft_body || full?.source_excerpt || "");
    setEditing(true);
  };

  const currentTitle = full?.draft_title || full?.source_title || selected?.draft_title || selected?.source_title || "";
  const currentBody = full?.draft_body || full?.source_excerpt || "";
  const reviewable = selected?.status === "pending_review";
  const restorable = selected?.status === "rejected" || selected?.status === "published";
  const draftValid = draftTitle.trim().length > 0 && draftTitle.length <= 180 && draftBody.trim().length > 0 && draftBody.length <= 2800;
  const publishPayload = editing ? { title: draftTitle, body: draftBody } : { title: currentTitle, body: currentBody };
  const canPublish = reviewable && !!full && !blocked && !detail.error && !detail.validating && Boolean(publishPayload.title.trim() && publishPayload.body.trim()) && (!editing || draftValid);
  const activeCat = CATS.find((item) => item.key === cat);

  const refreshButton = (
    <button type="button" className={`ce-icon-btn${list.validating ? " is-spinning" : ""}`} onClick={() => void reloadList()} disabled={!initData} aria-label="تازه‌سازی">
      <Icon name="refresh" size={17} />
    </button>
  );

  return (
    <Shell
      title="میز خبر"
      busy={list.loading || list.validating || busy !== null}
      barHidden={isNarrow && view === "detail"}
      actions={refreshButton}
    >
      <div className="dk" data-view={view}>
        <section className="dk-list" aria-label="فهرست خبرها">
          <div className="dk-head">
            <div className="nd-queue-title"><h1>{subset === "attention" ? "نیازمند پیگیری" : activeCat?.label}</h1><span>{fa(visible.length)} خبر</span>
              {cat === "working" && (subset || attention > 0) && <button type="button" aria-pressed={!!subset} onClick={() => setSubset(subset ? "" : "attention")}>
                {subset ? <>حذف فیلتر <Icon name="x" size={14}/></> : fa(attention) + " نیازمند پیگیری"}
              </button>}
            </div>
            <div className="dk-tools">
              <label className="dk-search">
                <Icon name="search" size={18} />
                <input
                  ref={searchRef}
                  aria-label="جست‌وجو در خبرها"
                  type="search"
                  value={search}
                  onChange={(event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)}
                  placeholder="عنوان، منبع، مقصد یا برچسب"
                  enterKeyHint="search"
                />
                <kbd>/</kbd>
              </label>
              {sourceNames.length > 1 && (
                <label className="dk-select">
                  <select value={source} onChange={(event) => setSource(event.target.value)} aria-label="فیلتر منبع">
                    <option value="all">همه منابع</option>
                    {sourceNames.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                  <Icon name="down" size={14} />
                </label>
              )}
              {!selecting && (
                <>
                  <button type="button" className="dk-tool-btn" aria-label="انتخاب" title="انتخاب" disabled={visible.length === 0} onClick={() => setSelecting(true)}>
                    <Icon name="check" size={18} />
                  </button>
                  <button type="button" className="dk-tool-btn" aria-label="پاکسازی گروهی" title="پاکسازی گروهی" onClick={() => setPurgeOpen(true)}>
                    <Icon name="trash" size={18} />
                  </button>
                </>
              )}
            </div>
            {selecting && (
              <div className="dk-bulk">
                <button type="button" className="ce-btn ce-btn-sm" disabled={selectable.length === 0 || bulkBusy} onClick={toggleAll}>
                  {allPicked ? "برداشتن انتخاب همه" : `انتخاب همه (${fa(selectable.length)})`}
                </button>
                <button type="button" className="ce-btn ce-btn-sm ce-btn-danger" disabled={picked.size === 0 || bulkBusy} onClick={() => setDeleteOpen(true)}>
                  <Icon name="trash" size={13} />
                  حذف ({fa(picked.size)})
                </button>
                <button type="button" className="ce-btn ce-btn-sm ce-btn-ghost" disabled={bulkBusy} onClick={exitSelecting}>انصراف</button>
              </div>
            )}
            <div className="dk-filters" role="tablist" aria-label="دسته‌بندی خبرها">
              {CATS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  className="dk-chip"
                  aria-selected={cat === item.key}
                  data-alert={item.key === "working" && attention > 0 ? "true" : undefined}
                  onClick={() => { pickedRef.current = true; setSubset(""); setCat(item.key); }}
                >
                  <span className="dk-chip-s">{item.short}</span>
                  <em>{fa(counts[item.key])}</em>
                </button>
              ))}
            </div>
          </div>

          <div className="dk-scroll">
            {!initData || list.loading ? (
              <Skeleton rows={6} />
            ) : list.error && !list.data ? (
              <div className="dk-empty">
                <b>بارگذاری انجام نشد</b>
                <p>{list.error}</p>
                <button type="button" className="ce-btn ce-btn-sm" onClick={() => void reloadList()}>تلاش مجدد</button>
              </div>
            ) : items.length === 0 ? (
              <div className="dk-empty">
                <b>{search.trim() || source !== "all" ? "نتیجه‌ای پیدا نشد" : subset === "attention" ? "خبری نیاز به پیگیری ندارد." : activeCat?.empty}</b>
                <p>{search.trim() || source !== "all" ? "عبارت دیگری را جست‌وجو کن یا فیلتر منبع را بردار." : "با رسیدن خبر جدید این فهرست خودکار به‌روز می‌شود."}</p>
              </div>
            ) : (
              items.map((item) =>
                item.kind === "group" ? (
                  <div className="dk-group" key={item.key}>{item.label}</div>
                ) : (
                  <Row
                    key={item.entry.article.id}
                    article={item.entry.article}
                    stamp={item.entry.stamp}
                    current={selectedId === item.entry.article.id}
                    selecting={selecting}
                    checked={picked.has(item.entry.article.id)}
                    onSelect={openArticle}
                    onToggle={togglePicked}
                    onWarm={warm}
                    onCool={cancelWarm}
                  />
                )
              )
            )}
          </div>

          <footer className="dk-foot">
            <span>{fa(visible.length)} خبر</span>
            <span>
              {list.data?.latestRun
                ? `آخرین چرخه: ${fa(list.data.latestRun.scanned_count)} بررسی · ${fa(list.data.latestRun.drafted_count)} پیش‌نویس`
                : "در انتظار اولین چرخه"}
            </span>
          </footer>
        </section>

        <section className="dk-detail" aria-label="بازبینی خبر">
          {!selected ? (
            <div className="dk-void">
              <Icon name="inbox" size={26} />
              <b>یک خبر را انتخاب کن</b>
              <p>پیش‌نویس، منبع و ابزارهای انتشار اینجا نمایش داده می‌شوند.</p>
            </div>
          ) : (
            <>
              <header className="dk-dhead">
                <button type="button" className="ce-icon-btn dk-back" onClick={closeDetail} aria-label="بازگشت به فهرست">
                  <Icon name="chevron" size={18} />
                </button>
                <Badge tone={toneOf(selected.status)} dot>{statusLabel(selected.status)}</Badge>
                <a className="dk-link" href={selected.link} target="_blank" rel="noreferrer noopener">
                  منبع اصلی <Icon name="external" size={15} />
                </a>
              </header>

              <div className="dk-dscroll">
                <article className="dk-article" key={selected.id}>
                  <p className="dk-kicker">
                    <b>{selected.source_name || "منبع خبری"}</b>
                    {!reviewable && selected.workflow_parent_id && <b>← {selected.destination_name || "مقصد حذف‌شده"}</b>}
                    <span>{selected.ai_mode === "gemini" ? "پیش‌نویس AI" : "متن منبع"}</span>
                    <time>{rowTime(stampOf(selected, CAT_OF[selected.status] ?? "review"))}</time>
                  </p>

                  {!editing && <>
                    {reviewable && full && !blocked && <p className="nd-recipient"><Icon name="send" size={16}/>ارسال به <strong>{targets.join("، ")}</strong>
                      {targets.length < (full.targets?.length ?? 0) && " · فقط مقصدهای فعال"}</p>}
                    {reviewable && blocked && <p className="nd-problem">{blocked} <Link href={`/projects/${projectId}`}>بررسی پروژه</Link></p>}
                    {selected.status === "unassigned" && <p className="nd-problem">خبر به مسیر پردازش وصل نشده است. <Link href={`/projects/${projectId}`}>بررسی کانکشن‌ها</Link></p>}
                    {selected.status === "processing_failed" && <p className="nd-problem">پردازش کامل نشد. <Link href={`/projects/${projectId}`}>بررسی اجرای کانکشن</Link></p>}
                    {detail.error && <p className="nd-problem">جزئیات خبر دریافت نشد. <button onClick={() => void reloadDetail()}>تلاش مجدد</button></p>}
                    {siblings.length > 0 && <details className="nd-siblings">
                      <summary>خروجی‌های دیگر این خبر در فهرست ({fa(siblings.length)})</summary>
                      {siblings.map((other) => <button key={other.id} type="button" disabled={busy !== null || selecting} onClick={() => {
                        setCat(CAT_OF[other.status]); setSubset(""); setSource("all"); setSearch(""); openArticle(other.id);
                      }}>
                        <bdi>{other.destination_name || "مقصد حذف‌شده"}</bdi><span>{statusLabel(other.status)}</span>
                      </button>)}
                    </details>}
                  </>}
                  {editing ? (
                    <div className="dk-edit">
                      <div>
                        <div className="dk-edit-head">
                          <span>عنوان انتشار</span>
                          <small className="dk-count" data-warn={draftTitle.length > 160}>{fa(draftTitle.length)}/{fa(180)}</small>
                        </div>
                        <textarea
                          className="ce-textarea dk-edit-title"
                          dir="auto"
                          rows={2}
                          maxLength={180}
                          value={draftTitle}
                          enterKeyHint="done"
                          autoFocus
                          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
                          onChange={(event) => setDraftTitle(event.target.value.replace(/\s*\n+\s*/g, " "))}
                        />
                      </div>
                      <div>
                        <div className="dk-edit-head">
                          <span>متن خبر</span>
                          <small className="dk-count" data-warn={draftBody.length > 2500}>{fa(draftBody.length)}/{fa(2800)}</small>
                        </div>
                        <textarea
                          className="ce-textarea dk-edit-body"
                          dir="auto"
                          rows={10}
                          maxLength={2800}
                          value={draftBody}
                          onChange={(event) => setDraftBody(event.target.value)}
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <h2 className="dk-title" dir="auto">{currentTitle}</h2>
                      {detail.loading ? (
                        <div className="dk-body-skel" aria-hidden="true">
                          <i className="ce-skel" style={{ width: "96%", height: 14 }} />
                          <i className="ce-skel" style={{ width: "88%", height: 14 }} />
                          <i className="ce-skel" style={{ width: "92%", height: 14 }} />
                          <i className="ce-skel" style={{ width: "54%", height: 14 }} />
                        </div>
                      ) : (
                        <div className="dk-body" dir="auto">{currentBody || "برای این خبر هنوز متنی ثبت نشده است."}</div>
                      )}
                      {(media.length > 0 || !!selected.workflow_tags?.length) && <div className="nd-queue-tags">
                        {Array.from(new Set(media)).map((kind) => <span key={kind}>{fa(media.filter((k) => k === kind).length)} {mediaLabels[kind]}</span>)}
                        {selected.workflow_tags?.map((tag) => <span key={tag} dir="ltr">#{tag}</span>)}
                      </div>}
                      {full && (
                        <details className="dk-origin">
                          <summary>متن اصلی منبع <Icon name="down" size={16} /></summary>
                          <h3 dir="auto">{full.source_title}</h3>
                          <p dir="auto">{full.source_excerpt || "خلاصه‌ای از فید دریافت نشده است."}</p>
                        </details>
                      )}
                    </>
                  )}

                  {(full?.error_message || selected.error_message) && (
                    <div className="dk-note">
                      <Icon name="alert" size={15} />
                      <span>{full?.error_message || selected.error_message}</span>
                    </div>
                  )}
                </article>
              </div>

              {reviewable && !editing ? (
                <footer className="dk-bar">
                  <button type="button" className="ce-btn ce-btn-primary" disabled={busy !== null || detail.loading || !canPublish} aria-busy={busy === "publish"} onClick={() => { haptic("tap"); void reloadDetail(); setConfirming(true); }}>
                    {busy === "publish" && <span className="ce-spin" />}
                    انتشار
                  </button>
                  <button type="button" className="ce-btn" title="ویرایش" aria-label="ویرایش" disabled={busy !== null || detail.loading} onClick={startEdit}>
                    <Icon name="edit" size={17} /><span className="dk-btn-label">ویرایش</span>
                  </button>
                  <button type="button" className="ce-btn" title="بازنویسی با AI" aria-label="بازنویسی با AI" disabled={busy !== null} onClick={() => void perform("regenerate", selected.id)}>
                    {busy === "regenerate" ? <span className="ce-spin" /> : <Icon name="spark" size={17} />}<span className="dk-btn-label">بازنویسی</span>
                  </button>
                  <button type="button" className="ce-btn ce-btn-danger" title="رد خبر" aria-label="رد خبر" disabled={busy !== null} onClick={() => void perform("reject", selected.id, undefined, neighbourOf(selected.id))}>
                    {busy === "reject" ? <span className="ce-spin" /> : <Icon name="trash" size={17} />}<span className="dk-btn-label">رد</span>
                  </button>
                </footer>
              ) : reviewable && editing ? (
                <footer className="dk-bar">
                  <button type="button" className="ce-btn ce-btn-primary" disabled={busy !== null || !draftValid} aria-busy={busy === "save"} onClick={() => void perform("save", selected.id, { title: draftTitle, body: draftBody })}>
                    {busy === "save" && <span className="ce-spin" />}
                    ذخیره
                  </button>
                  <button type="button" className="ce-btn" disabled={busy !== null} onClick={() => setEditing(false)}>انصراف</button>
                </footer>
              ) : restorable ? (
                <footer className="dk-bar">
                  <button type="button" className="ce-btn ce-btn-primary" disabled={busy !== null} aria-busy={busy === "restore"} onClick={() => void perform("restore", selected.id)}>
                    {busy === "restore" ? <span className="ce-spin" /> : <Icon name="undo" size={17} />}
                    {selected.status === "rejected" ? "بازگردانی به صف بررسی" : "بررسی و انتشار مجدد"}
                  </button>
                </footer>
              ) : (
                <footer className="dk-bar">
                  <span className="dk-bar-note">{statusLabel(selected.status)}</span>
                </footer>
              )}
            </>
          )}
        </section>
      </div>

      {toast && (
        <Toast
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
          action={toast.undoId ? { label: "بازگردانی", onClick: () => void perform("restore", toast.undoId as string) } : undefined}
        />
      )}

      <Modal
        open={confirming && Boolean(selected) && reviewable}
        onClose={() => setConfirming(false)}
        size="sm"
        title="این نسخه منتشر شود؟"
        footer={
          <>
            <button type="button" className="ce-btn" onClick={() => setConfirming(false)}>انصراف</button>
            <button
              type="button"
              className="ce-btn ce-btn-primary"
              disabled={!canPublish || busy !== null}
              onClick={() => {
                if (!selected || !canPublish) return;
                setConfirming(false);
                void perform("publish", selected.id, publishPayload, neighbourOf(selected.id));
              }}
            >
              انتشار
            </button>
          </>
        }
      >
        <p className="ce-quote" dir="auto">{publishPayload.title}</p>
        <p className="ce-help">{detail.validating ? "بررسی مقصدهای فعال…" : detail.error ? "بررسی مقصدها انجام نشد. دوباره تلاش کن." : blocked || <>این نسخه برای <strong>{targets.join("، ")}</strong> در صف ارسال قرار می‌گیرد. حذف خودکار ندارد.</>}</p>
      </Modal>
            <Modal
        open={deleteOpen}
        onClose={() => { if (!bulkBusy) setDeleteOpen(false); }}
        size="sm"
        title={`${fa(picked.size)} خبر حذف شود؟`}
        footer={
          <>
            <button type="button" className="ce-btn" disabled={bulkBusy} onClick={() => setDeleteOpen(false)}>انصراف</button>
            <button type="button" className="ce-btn ce-btn-danger-solid" disabled={bulkBusy} onClick={() => void runDelete()}>
              {bulkBusy && <span className="ce-spin" />}
              حذف
            </button>
          </>
        }
      >
        <p className="ce-help">خبرهای انتخاب‌شده برای همیشه از دیتابیس حذف می‌شوند. خبر حذف‌شده دوباره از فید دریافت نمی‌شود. خبرهای در حال پردازش یا انتشار و خبرهای منتشرشده‌ی کمتر از ۴۸ ساعت حذف نمی‌شوند.</p>
      </Modal>

      <Modal
        open={purgeOpen}
        onClose={() => { if (!bulkBusy) setPurgeOpen(false); }}
        onSubmit={(event) => { event.preventDefault(); void runPurge(); }}
        size="sm"
        title="پاکسازی گروهی خبرها"
        description="روی کل دیتابیس این پروژه اعمال می‌شود، نه فقط خبرهای نمایش‌داده‌شده."
        footer={
          <>
            <button type="button" className="ce-btn" disabled={bulkBusy} onClick={() => setPurgeOpen(false)}>انصراف</button>
            <button type="submit" className="ce-btn ce-btn-danger-solid" disabled={bulkBusy}>
              {bulkBusy && <span className="ce-spin" />}
              حذف
            </button>
          </>
        }
      >
        <div className="ce-form">
          <Field label="دسته">
            <select className="ce-select" value={purgeScope} onChange={(event) => setPurgeScope(event.target.value)}>
              {PURGE_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="بازه‌ی زمانی">
            <select className="ce-select" value={purgeAge} onChange={(event) => setPurgeAge(event.target.value)}>
              {PURGE_AGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
          <p className="ce-help">این کار قابل بازگشت نیست.</p>
        </div>
      </Modal>
    </Shell>
  );
}
