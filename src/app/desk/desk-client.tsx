"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent, ReactNode } from "react";

/* ───────────── Telegram types ───────────── */

type TelegramWebApp = {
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

/* ───────────── App types ───────────── */

type Article = {
  id: string;
  source_title: string;
  source_name?: string | null;
  source_excerpt: string | null;
  draft_title: string | null;
  draft_body: string | null;
  link: string;
  ai_mode: string;
  status: string;
  error_message: string | null;
  published_at: string | null;
  published_at_actual: string | null;
  created_at: string;
  updated_at: string;
};

type Stats = { pending: number; published: number; rejected: number; attention: number };
type LatestRun = {
  status: string;
  scanned_count: number;
  inserted_count: number;
  drafted_count: number;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
} | null;
type Tab = "pending" | "published" | "archive" | "all";
type Action = "save" | "regenerate" | "publish" | "reject" | "restore";
type View = "list" | "detail";

/* ───────────── Constants & helpers ───────────── */

const BG = "#0d0e11";
const NARROW_QUERY = "(max-width: 859px)";
const EMPTY_STATS: Stats = { pending: 0, published: 0, rejected: 0, attention: 0 };
const PENDING_GROUP = ["discovered", "pending_review", "processing_failed", "review_sending", "processing", "scheduled"];
const ARCHIVE_GROUP = ["rejected", "superseded", "filtered"];
const RUN_DOT: Record<string, string> = { completed: "published", failed: "processing_failed", running: "processing" };

const TABS: { key: Tab; label: string }[] = [
  { key: "pending", label: "صف بررسی" },
  { key: "published", label: "منتشرشده" },
  { key: "archive", label: "بایگانی" },
  { key: "all", label: "همه" }
];

const numberFmt = new Intl.NumberFormat("fa-IR");
const dateFmt = new Intl.DateTimeFormat("fa-IR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" });
const fa = (value: number) => numberFmt.format(value);

function formatDate(value: string | null | undefined): string {
  if (!value) return "زمان نامشخص";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "زمان نامشخص";
  return new Date().toDateString() === date.toDateString() ? `امروز ${timeFmt.format(date)}` : dateFmt.format(date);
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    discovered: "در صف پردازش",
    scheduled: "در صف انتشار",
    pending_review: "در انتظار بررسی",
    published: "منتشر شده",
    rejected: "رد شده",
    filtered: "فیلتر شد",
    processing_failed: "خطای پردازش",
    review_sending: "در حال آماده‌سازی",
    publishing: "در حال انتشار",
    processing: "در حال پردازش",
    superseded: "جایگزین شده"
  };
  return labels[status] || status;
}

function haptic(kind: "tap" | "success" | "error") {
  const feedback = window.Telegram?.WebApp?.HapticFeedback;
  if (!feedback) return;
  if (kind === "tap") feedback.impactOccurred("light");
  else feedback.notificationOccurred(kind);
}

/* ───────────── Icons (only functional ones) ───────────── */

type IconName = "search" | "refresh" | "external" | "spark" | "check" | "x" | "chevron" | "alert";

const ICONS: Record<IconName, ReactNode> = {
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></>,
  refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.4 5A7 7 0 0 0 18 15" /></>,
  external: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6" /></>,
  spark: <><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z" /><path d="m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  x: <path d="m6 6 12 12M18 6 6 18" />,
  chevron: <path d="m9 18 6-6-6-6" />,
  alert: <><path d="M12 3 2.8 20h18.4L12 3Z" /><path d="M12 9v5M12 17h.01" /></>
};

function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name]}
    </svg>
  );
}

/* ───────────── List row ───────────── */

const ArticleItem = memo(function ArticleItem({ article, current, onSelect }: {
  article: Article;
  current: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <button
      type="button"
      className={`desk-row${current ? " is-current" : ""}`}
      data-status={article.status}
      aria-current={current ? "true" : undefined}
      onClick={() => onSelect(article.id)}
    >
      <span className="desk-row-meta">
        <i className="desk-dot" />
        <span>{statusLabel(article.status)}</span>
        <time>{formatDate(article.published_at || article.created_at)}</time>
      </span>
      <strong>{article.draft_title || article.source_title}</strong>
      <small>{article.source_name || "منبع خبری"} · {article.ai_mode === "gemini" ? "پیش‌نویس AI" : "متن منبع"}</small>
    </button>
  );
});

/* ───────────── Main component ───────────── */

export function DeskClient() {
  const [initData, setInitData] = useState("");
  const [outsideTelegram, setOutsideTelegram] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Action | "refresh" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [articles, setArticles] = useState<Article[]>([]);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [latestRun, setLatestRun] = useState<LatestRun>(null);
  const [tab, setTab] = useState<Tab>("pending");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<View>("list");
  const [isNarrow, setIsNarrow] = useState(false);
  const [confirming, setConfirming] = useState<"publish" | "reject" | "restore" | null>(null);
  const [search, setSearch] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [showSource, setShowSource] = useState(false);
  const listScroll = useRef(0);

  /* Telegram connection */
  useEffect(() => {
    let timer: number | undefined;

    const connect = (): boolean => {
      const webApp = window.Telegram?.WebApp;
      if (!webApp?.initData) return false;
      window.clearTimeout(timer);
      webApp.ready();
      webApp.expand();
      webApp.disableVerticalSwipes?.();
      webApp.setHeaderColor?.(BG);
      webApp.setBackgroundColor?.(BG);
      setInitData(webApp.initData);
      setOutsideTelegram(false);
      return true;
    };

    if (!connect()) {
      // The Telegram script loads after hydration; give it a moment before showing the gate.
      timer = window.setTimeout(() => {
        if (!window.Telegram?.WebApp?.initData) {
          setOutsideTelegram(true);
          setLoading(false);
        }
      }, 2500);
    }

    const onReady = () => { connect(); };
    window.addEventListener("telegram-webapp-ready", onReady);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("telegram-webapp-ready", onReady);
    };
  }, []);

  /* Viewport mode */
  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY);
    const sync = () => setIsNarrow(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  /* Data */
  const loadData = useCallback(async (manual = false) => {
    if (!initData) return;
    if (manual) setBusy("refresh");
    else setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/desk", {
        method: "GET",
        headers: { "x-telegram-init-data": initData },
        cache: "no-store"
      });
      const result = await response.json() as {
        ok?: boolean;
        error?: string;
        stats?: Stats;
        articles?: Article[];
        latestRun?: LatestRun;
      };
      if (!response.ok || !result.ok) throw new Error(result.error || "دریافت اطلاعات ناموفق بود.");

      const nextArticles = result.articles || [];
      setArticles(nextArticles);
      setStats(result.stats || EMPTY_STATS);
      setLatestRun(result.latestRun || null);
      setSelectedId((current) => current && nextArticles.some((article) => article.id === current)
        ? current
        : (nextArticles.find((article) => article.status === "pending_review")?.id || nextArticles[0]?.id || null));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "ارتباط با سرور برقرار نشد.");
    } finally {
      setLoading(false);
      if (manual) setBusy(null);
    }
  }, [initData]);

  useEffect(() => {
    if (initData) void loadData(false);
  }, [initData, loadData]);

  const visibleArticles = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase();
    return articles.filter((article) => {
      const matchesTab = tab === "all"
        || (tab === "pending" && PENDING_GROUP.includes(article.status))
        || (tab === "published" && article.status === "published")
        || (tab === "archive" && ARCHIVE_GROUP.includes(article.status));
      const searchable = `${article.draft_title || ""} ${article.source_title || ""}`.toLocaleLowerCase();
      return matchesTab && (!normalizedSearch || searchable.includes(normalizedSearch));
    });
  }, [articles, search, tab]);

  const selectedArticle = useMemo(
    () => articles.find((article) => article.id === selectedId) || null,
    [articles, selectedId]
  );

  useEffect(() => {
    setDraftTitle(selectedArticle?.draft_title || selectedArticle?.source_title || "");
    setDraftBody(selectedArticle?.draft_body || selectedArticle?.source_excerpt || "");
    setShowSource(false);
  }, [selectedId, selectedArticle?.updated_at]);

  /* Navigation (mobile: list → detail) */
  const openArticle = useCallback((id: string) => {
    haptic("tap");
    setSelectedId(id);
    if (window.matchMedia(NARROW_QUERY).matches) {
      listScroll.current = window.scrollY;
      setView("detail");
    }
  }, []);

  const closeDetail = useCallback(() => setView("list"), []);

  useEffect(() => {
    if (!isNarrow) return;
    window.scrollTo(0, view === "detail" ? 0 : listScroll.current);
  }, [view, isNarrow]);

  useEffect(() => {
    if (view === "detail" && !selectedArticle) setView("list");
  }, [view, selectedArticle]);

  useEffect(() => {
    const back = window.Telegram?.WebApp?.BackButton;
    if (!back || !isNarrow || view !== "detail") return;
    back.show();
    back.onClick(closeDetail);
    return () => {
      back.offClick(closeDetail);
      back.hide();
    };
  }, [isNarrow, view, closeDetail, initData]);

  /* Transient UI */
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!confirming) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setConfirming(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming]);

  /* Actions */
  const applyResult = (article: Article, action: Action, previousStatus?: string) => {
    const finishing = action === "publish" || action === "reject";
    const next = finishing
      ? articles.find((item) => item.id !== article.id && item.status === "pending_review")
      : undefined;

    setArticles((current) => current.map((item) => item.id === article.id ? { ...article, source_name: article.source_name || item.source_name } : item));

    if (action === "publish") {
      const done = article.status === "published";
      setStats((current) => ({ ...current, pending: Math.max(0, current.pending - 1), published: done ? current.published + 1 : current.published }));
      setNotice(done ? "خبر با موفقیت در کانال منتشر شد." : "خبر در صف انتشار قرار گرفت و طبق محدودیت مقصدها ارسال می‌شود.");
    } else if (action === "reject") {
      setStats((current) => ({ ...current, pending: Math.max(0, current.pending - 1), rejected: current.rejected + 1 }));
      setNotice("خبر به بایگانی منتقل شد.");
    } else if (action === "restore") {
      setStats((current) => ({
        ...current,
        pending: current.pending + 1,
        rejected: previousStatus === "rejected" ? Math.max(0, current.rejected - 1) : current.rejected,
        published: previousStatus === "published" ? Math.max(0, current.published - 1) : current.published
      }));
      setTab("pending");
      setNotice("خبر به صف بررسی برگشت؛ انتشار خودکار انجام نمی‌شود.");
    } else if (action === "regenerate") {
      setNotice("پیش‌نویس تازه آماده شد.");
    } else {
      setNotice("تغییرات ذخیره شد.");
    }

    if (finishing) {
      setSelectedId(next ? next.id : article.id);
      setView("list");
    }
  };

  const runAction = async (action: Action) => {
    setConfirming(null);
    if (!selectedArticle || !initData || busy) return;

    setBusy(action);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/desk", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-init-data": initData
        },
        body: JSON.stringify({
          action,
          articleId: selectedArticle.id,
          title: draftTitle,
          body: draftBody
        }),
        cache: "no-store"
      });
      const result = await response.json() as { ok?: boolean; error?: string; article?: Article };
      if (!response.ok || !result.ok || !result.article) throw new Error(result.error || "عملیات انجام نشد.");
      applyResult(result.article, action, selectedArticle.status);
      haptic("success");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "عملیات انجام نشد.");
      haptic("error");
    } finally {
      setBusy(null);
    }
  };

  const requestAction = (action: Action) => {
    if (!selectedArticle || !initData || busy) return;
    if (action === "publish" || action === "reject" || action === "restore") {
      haptic("tap");
      setConfirming(action);
      return;
    }
    void runAction(action);
  };

  /* Derived */
  const savedTitle = selectedArticle?.draft_title || selectedArticle?.source_title || "";
  const savedBody = selectedArticle?.draft_body || selectedArticle?.source_excerpt || "";
  const dirty = draftTitle !== savedTitle || draftBody !== savedBody;
  const editable = selectedArticle?.status === "pending_review";
  const canRestore = selectedArticle?.status === "rejected" || selectedArticle?.status === "published";
  const tabCounts: Record<Tab, number | null> = {
    pending: stats.pending,
    published: stats.published,
    archive: stats.rejected,
    all: null
  };

  /* ───────────── Outside Telegram ───────────── */
  if (outsideTelegram) {
    return (
      <main className="desk-gate" dir="rtl">
        <p className="desk-kicker">Content Engine</p>
        <h1>این فضا برای مدیر خبر است.</h1>
        <p className="desk-gate-text">پنل را از منوی ربات تلگرام باز کن تا هویت مدیر به‌صورت امن تأیید شود.</p>
      </main>
    );
  }

  /* ───────────── App ───────────── */
  return (
    <main className="desk-app" dir="rtl" data-view={view}>
      {(loading || busy !== null) && <div className="desk-progress" aria-hidden="true" />}

      {/* ── List pane ── */}
      <section className="desk-list" aria-label="فهرست خبرها">
        <header className="desk-head">
          <div>
            <p className="desk-kicker">Content Engine</p>
            <a className="desk-kicker" href="/desk/sources">مدیریت منابع خبری</a>
            <a className="desk-kicker" href="/desk/models">مدیریت مدل‌های AI</a>
            <a className="desk-kicker" href="/desk/control">مقصدها، قوانین و مدیران</a>
            <h1>اتاق خبر</h1>
            <p className="desk-meta">
              {latestRun && <i className="desk-dot" data-status={RUN_DOT[latestRun.status] || "processing"} />}
              <span>{latestRun?.finished_at ? `آخرین بررسی منبع ${formatDate(latestRun.finished_at)}` : "هنوز بررسی انجام نشده"}</span>
              {stats.attention > 0 && (
                <button type="button" className="desk-attention" onClick={() => setTab("pending")}>
                  {fa(stats.attention)} مورد نیازمند توجه
                </button>
              )}
            </p>
          </div>
          <button
            type="button"
            className={`desk-icon-btn${busy === "refresh" ? " is-spinning" : ""}`}
            onClick={() => void loadData(true)}
            disabled={busy !== null || !initData}
            aria-label="تازه‌سازی"
          >
            <Icon name="refresh" size={17} />
          </button>
        </header>

        <label className="desk-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            value={search}
            onChange={(event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)}
            placeholder="جست‌وجو در عنوان خبر"
            enterKeyHint="search"
          />
        </label>

        <nav className="desk-tabs desk-tabs-sticky" role="tablist" aria-label="فیلتر خبرها">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              className="desk-tab"
              aria-selected={tab === item.key}
              onClick={() => setTab(item.key)}
            >
              <span>{item.label}</span>
              {tabCounts[item.key] !== null && <em>{fa(tabCounts[item.key] as number)}</em>}
            </button>
          ))}
        </nav>

        <div className="desk-rows">
          {loading ? (
            Array.from({ length: 4 }, (_, index) => (
              <div className="desk-skel" key={index} aria-hidden="true"><i /><i /><i /></div>
            ))
          ) : visibleArticles.length === 0 ? (
            <div className="desk-empty">
              <b>خبری در این بخش نیست</b>
              <p>با دریافت خبر جدید، این فهرست به‌روزرسانی می‌شود.</p>
            </div>
          ) : (
            visibleArticles.map((article) => (
              <ArticleItem key={article.id} article={article} current={selectedId === article.id} onSelect={openArticle} />
            ))
          )}
        </div>

        <footer className="desk-list-foot">
          <span>منابع خبری</span>
          <span>
            {latestRun
              ? `آخرین چرخه: ${fa(latestRun.scanned_count)} خبر بررسی، ${fa(latestRun.drafted_count)} پیش‌نویس`
              : "در انتظار اولین چرخه"}
          </span>
        </footer>
      </section>

      {/* ── Detail pane ── */}
      <section className="desk-detail" aria-label="بازبینی خبر">
        {!selectedArticle ? (
          <div className="desk-void">
            <b>یک خبر را انتخاب کن</b>
            <p>پیش‌نویس، منبع و ابزارهای انتشار اینجا نمایش داده می‌شوند.</p>
          </div>
        ) : (
          <>
            <header className="desk-dhead" data-status={selectedArticle.status}>
              <button type="button" className="desk-back" onClick={closeDetail} aria-label="بازگشت به فهرست">
                <Icon name="chevron" size={20} />
              </button>
              <h2>بازبینی خبر</h2>
              <span className="desk-tag"><i className="desk-dot" />{statusLabel(selectedArticle.status)}</span>
              <a className="desk-source" href={selectedArticle.link} target="_blank" rel="noreferrer">
                منبع اصلی <Icon name="external" size={14} />
              </a>
            </header>

            <div className="desk-dbody">
              <p className="desk-byline">
                <b>{selectedArticle.source_name || "منبع خبری"}</b>
                <time>{formatDate(selectedArticle.published_at || selectedArticle.created_at)}</time>
              </p>
              <p className="desk-origin" dir="auto">{selectedArticle.source_title}</p>

              <div className="desk-tabs desk-seg" role="tablist">
                <button type="button" role="tab" className="desk-tab" aria-selected={!showSource} onClick={() => setShowSource(false)}>
                  <span>پیش‌نویس فارسی</span>
                </button>
                <button type="button" role="tab" className="desk-tab" aria-selected={showSource} onClick={() => setShowSource(true)}>
                  <span>متن دریافتی</span>
                </button>
                <span className="desk-mode">
                  {!showSource && selectedArticle.ai_mode === "gemini" ? "تولیدشده با AI" : "متن اصلی منبع"}
                </span>
              </div>

              {showSource ? (
                <div className="desk-src">
                  <span className="desk-label">عنوان اصلی</span>
                  <h3 dir="auto">{selectedArticle.source_title}</h3>
                  <span className="desk-label">خلاصهٔ فید</span>
                  <p dir="auto">{selectedArticle.source_excerpt || "متن خلاصه‌ای از فید دریافت نشده است."}</p>
                </div>
              ) : (
                <div className="desk-fields">
                  <label className="desk-field">
                    <span className="desk-label">
                      عنوان انتشار
                      {editable && <small className="desk-count" dir="ltr" data-warn={draftTitle.length > 160}>{fa(draftTitle.length)}/{fa(180)}</small>}
                    </span>
                    <textarea
                      className="desk-input desk-input-title"
                      dir="auto"
                      rows={2}
                      maxLength={180}
                      value={draftTitle}
                      readOnly={!editable}
                      enterKeyHint="done"
                      onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === "Enter") event.preventDefault(); }}
                      onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setDraftTitle(event.target.value.replace(/\s*\n+\s*/g, " "))}
                    />
                  </label>
                  <label className="desk-field">
                    <span className="desk-label">
                      متن خبر
                      {editable && <small className="desk-count" dir="ltr" data-warn={draftBody.length > 2500}>{fa(draftBody.length)}/{fa(2800)}</small>}
                    </span>
                    <textarea
                      className="desk-input desk-input-body"
                      dir="auto"
                      rows={9}
                      maxLength={2800}
                      value={draftBody}
                      readOnly={!editable}
                      onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setDraftBody(event.target.value)}
                    />
                  </label>

                  {editable && (
                    <div className="desk-tools">
                      <span className="desk-hint" hidden={!dirty}><i />تغییرات ذخیره‌نشده</span>
                      <div className="desk-tools-group">
                        <button type="button" className="desk-linkbtn" onClick={() => requestAction("regenerate")} disabled={busy !== null}>
                          {busy === "regenerate" ? <span className="desk-spin" /> : <Icon name="spark" size={15} />}
                          بازنویسی با AI
                        </button>
                        <button type="button" className="desk-linkbtn is-strong" onClick={() => requestAction("save")} disabled={busy !== null || !dirty}>
                          {busy === "save" && <span className="desk-spin" />}
                          ذخیره
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {selectedArticle.error_message && (
                <div className="desk-note-error"><Icon name="alert" size={15} /><span>{selectedArticle.error_message}</span></div>
              )}
            </div>

            {editable ? (
              <footer className="desk-bar">
                <button
                  type="button"
                  className="desk-btn desk-btn-primary"
                  onClick={() => requestAction("publish")}
                  disabled={busy !== null || !draftTitle.trim() || !draftBody.trim()}
                  aria-busy={busy === "publish"}
                >
                  {busy === "publish" && <span className="desk-spin" />}
                  انتشار در کانال
                </button>
                <button
                  type="button"
                  className="desk-btn desk-btn-ghost is-danger"
                  onClick={() => requestAction("reject")}
                  disabled={busy !== null}
                  aria-busy={busy === "reject"}
                >
                  {busy === "reject" && <span className="desk-spin" />}
                  رد خبر
                </button>
              </footer>
            ) : canRestore ? (
              <footer className="desk-bar">
                <button
                  type="button"
                  className="desk-btn desk-btn-primary"
                  onClick={() => requestAction("restore")}
                  disabled={busy !== null}
                  aria-busy={busy === "restore"}
                >
                  {busy === "restore" && <span className="desk-spin" />}
                  {selectedArticle.status === "rejected" ? "بازگردانی به صف بررسی" : "بررسی و انتشار مجدد"}
                </button>
                <span className="desk-bar-note">
                  {selectedArticle.status === "published" ? `منتشرشده در ${formatDate(selectedArticle.published_at_actual)}` : "این خبر رد شده اما حذف نشده است."}
                </span>
              </footer>
            ) : (
              <footer className="desk-bar desk-bar-note">
                {selectedArticle.status === "published" && <Icon name="check" size={15} />}
                <span>{statusLabel(selectedArticle.status)}</span>
              </footer>
            )}
          </>
        )}
      </section>

      {/* ── Toast ── */}
      {(error || notice) && (
        <div className={`desk-toast ${error ? "is-error" : "is-ok"}`} role={error ? "alert" : "status"}>
          <Icon name={error ? "alert" : "check"} size={16} />
          <span>{error || notice}</span>
          <button type="button" onClick={() => { setError(""); setNotice(""); }} aria-label="بستن"><Icon name="x" size={14} /></button>
        </div>
      )}

      {/* ── Confirm sheet ── */}
      {confirming && selectedArticle && (
        <div className="desk-sheet-root">
          <div className="desk-scrim" onClick={() => setConfirming(null)} />
          <div className="desk-sheet" role="dialog" aria-modal="true" aria-labelledby="desk-sheet-title">
            <span className="desk-grab" />
            <h3 id="desk-sheet-title">
              {confirming === "publish"
                ? "این نسخه در کانال منتشر شود؟"
                : confirming === "reject"
                  ? "این خبر از صف بررسی خارج شود؟"
                  : "این خبر دوباره وارد صف بررسی شود؟"}
            </h3>
            <p className="desk-sheet-quote" dir="auto">{draftTitle || selectedArticle.source_title}</p>
            <p className="desk-sheet-note">
              {confirming === "publish"
                ? "پس از انتشار، پست قبلی در کانال باقی می‌ماند."
                : confirming === "reject"
                  ? "خبر حذف نمی‌شود و در بایگانی باقی می‌ماند؛ هر زمان بتوانی آن را بازگردانی."
                  : "خبر فقط به صف بررسی برمی‌گردد و خودکار منتشر نمی‌شود. پس از بازبینی می‌توانی آن را منتشر کنی."}
            </p>
            <div className="desk-sheet-actions">
              <button
                type="button"
                className={`desk-btn ${confirming === "publish" || confirming === "restore" ? "desk-btn-primary" : "desk-btn-danger"}`}
                onClick={() => void runAction(confirming)}
              >
                {confirming === "publish"
                  ? "انتشار در کانال"
                  : confirming === "reject"
                    ? "رد خبر"
                    : "بازگردانی به صف بررسی"}
              </button>
              <button type="button" className="desk-btn desk-btn-ghost" onClick={() => setConfirming(null)}>انصراف</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
