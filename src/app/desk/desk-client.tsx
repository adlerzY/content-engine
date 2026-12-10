"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";

type TelegramWebApp = {
  initData: string;
  ready: () => void;
  expand: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

type Article = {
  id: string;
  source_title: string;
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
type Action = "save" | "regenerate" | "publish" | "reject";

type IconName = "grid" | "inbox" | "send" | "archive" | "search" | "refresh" | "external" | "save" | "spark" | "check" | "x" | "clock" | "chevron" | "edit" | "alert";

function Icon({ name, size = 17 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
    inbox: <><path d="M4 4h16l2 10h-6l-2 3h-4l-2-3H2L4 4Z"/><path d="M4 4v4M20 4v4"/></>,
    send: <><path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/></>,
    archive: <><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9M10 13h4"/></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.4 5A7 7 0 0 0 18 15"/></>,
    external: <><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/></>,
    save: <><path d="M5 3h12l4 4v14H3V3h2Z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/></>,
    spark: <><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    x: <path d="m6 6 12 12M18 6 6 18"/>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    chevron: <path d="m9 18 6-6-6-6"/>,
    edit: <><path d="m4 16.5-.8 4.3 4.3-.8L20 7.5 16.5 4 4 16.5Z"/><path d="m14.8 5.7 3.5 3.5"/></>,
    alert: <><path d="M12 3 2.8 20h18.4L12 3Z"/><path d="M12 9v5M12 17h.01"/></>
  };

  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "زمان نامشخص";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "زمان نامشخص";
  return new Intl.DateTimeFormat("fa-IR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    pending_review: "در انتظار بررسی",
    published: "منتشر شده",
    rejected: "رد شده",
    processing_failed: "خطای پردازش",
    review_sending: "در حال آماده‌سازی",
    publishing: "در حال انتشار",
    processing: "در حال پردازش",
    superseded: "جایگزین شده"
  };
  return labels[status] || status;
}


export function DeskClient() {
  const [initData, setInitData] = useState("");
  const [outsideTelegram, setOutsideTelegram] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Action | "refresh" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [articles, setArticles] = useState<Article[]>([]);
  const [stats, setStats] = useState<Stats>({ pending: 0, published: 0, rejected: 0, attention: 0 });
  const [latestRun, setLatestRun] = useState<LatestRun>(null);
  const [tab, setTab] = useState<Tab>("pending");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [showSource, setShowSource] = useState(false);

  useEffect(() => {
    const connect = () => {
      const webApp = window.Telegram?.WebApp;
      if (!webApp?.initData) {
        setOutsideTelegram(true);
        setLoading(false);
        return;
      }
      webApp.ready();
      webApp.expand();
      webApp.setHeaderColor?.("#15171e");
      webApp.setBackgroundColor?.("#15171e");
      setInitData(webApp.initData);
      setOutsideTelegram(false);
    };

    connect();
    window.addEventListener("telegram-webapp-ready", connect);
    return () => window.removeEventListener("telegram-webapp-ready", connect);
  }, []);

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
      setStats(result.stats || { pending: 0, published: 0, rejected: 0, attention: 0 });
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
        || (tab === "pending" && ["pending_review", "processing_failed", "review_sending", "processing"].includes(article.status))
        || (tab === "published" && article.status === "published")
        || (tab === "archive" && ["rejected", "superseded"].includes(article.status));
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

  const updateArticle = (article: Article, action: Action) => {
    setArticles((current) => current.map((item) => item.id === article.id ? article : item));
    if (action === "publish") {
      setStats((current) => ({ ...current, pending: Math.max(0, current.pending - 1), published: current.published + 1 }));
      setTab("published");
      setNotice("خبر با موفقیت در کانال منتشر شد.");
    } else if (action === "reject") {
      setStats((current) => ({ ...current, pending: Math.max(0, current.pending - 1), rejected: current.rejected + 1 }));
      setTab("archive");
      setNotice("خبر به بایگانی منتقل شد.");
    } else if (action === "regenerate") {
      setNotice("پیش‌نویس تازه آماده شد.");
    } else {
      setNotice("تغییرات ذخیره شد.");
    }
  };

  const runAction = async (action: Action) => {
    if (!selectedArticle || !initData || busy) return;
    if (action === "publish" && !window.confirm("این نسخه در کانال منتشر شود؟")) return;
    if (action === "reject" && !window.confirm("این خبر از صف بررسی خارج شود؟")) return;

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
      updateArticle(result.article, action);
      setDraftTitle(result.article.draft_title || result.article.source_title);
      setDraftBody(result.article.draft_body || result.article.source_excerpt || "");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "عملیات انجام نشد.");
    } finally {
      setBusy(null);
    }
  };

  const counts = [
    { label: "در انتظار بررسی", value: stats.pending, key: "pending" as Tab },
    { label: "منتشرشده", value: stats.published, key: "published" as Tab },
    { label: "ردشده", value: stats.rejected, key: "archive" as Tab }
  ];

  if (outsideTelegram) {
    return (
      <main className="desk-gate">
        <div className="desk-gate-mark">CE</div>
        <p className="desk-kicker">CONTENT ENGINE / PRIVATE DESK</p>
        <h1>این فضا برای مدیر خبر است.</h1>
        <p>پنل را از منوی ربات تلگرام باز کن تا هویت مدیر به‌صورت امن تأیید شود.</p>
        <span className="desk-gate-foot">PRIVATE WORKSPACE · TELEGRAM MINI APP</span>
      </main>
    );
  }

  return (
    <main className="desk-app" dir="rtl">
      <aside className="desk-sidebar">
        <div className="desk-brand">
          <span className="desk-brand-mark">CE</span>
          <span><b>CONTENT ENGINE</b><small>PERSONAL NEWSROOM</small></span>
        </div>
        <div className="desk-side-label">WORKSPACE</div>
        <button className={`desk-nav-item ${tab === "pending" ? "is-active" : ""}`} onClick={() => setTab("pending")}>
          <Icon name="inbox"/><span>صندوق بررسی</span><em>{stats.pending}</em>
        </button>
        <button className={`desk-nav-item ${tab === "published" ? "is-active" : ""}`} onClick={() => setTab("published")}>
          <Icon name="send"/><span>منتشرشده‌ها</span>
        </button>
        <button className={`desk-nav-item ${tab === "archive" ? "is-active" : ""}`} onClick={() => setTab("archive")}>
          <Icon name="archive"/><span>بایگانی</span>
        </button>
        <div className="desk-sidebar-bottom">
          <div className="desk-connection"><span className="desk-live-dot"/><span>اتصال امن برقرار است</span></div>
          <div className="desk-sidebar-note">فقط یک مدیر · فقط با تأیید دستی</div>
        </div>
      </aside>

      <section className="desk-main">
        <header className="desk-topbar">
          <div className="desk-breadcrumb"><span>WORKSPACE</span><b>/</b><strong>NEWS DESK</strong></div>
          <div className="desk-top-actions">
            <span className="desk-top-status"><i/> LIVE</span>
            <button className="desk-icon-button" onClick={() => void loadData(true)} disabled={busy !== null} aria-label="تازه‌سازی">
              <Icon name="refresh" size={16}/>
            </button>
          </div>
        </header>

        <div className="desk-content">
          <div className="desk-heading-row">
            <div>
              <p className="desk-kicker">YOUR EDITORIAL WORKSPACE</p>
              <h1>اتاق خبر</h1>
              <p className="desk-subtitle">دریافت، بازبینی و انتشار؛ بدون شلوغی اضافه.</p>
            </div>
            <div className="desk-run-meta">
              <span>آخرین بررسی منبع</span>
              <b>{latestRun?.finished_at ? formatDate(latestRun.finished_at) : "هنوز اجرا نشده"}</b>
            </div>
          </div>

          <section className="desk-metrics" aria-label="آمار خبرها">
            {counts.map((item, index) => (
              <button key={item.key} className={`desk-metric ${tab === item.key ? "is-selected" : ""}`} onClick={() => setTab(item.key)}>
                <span>{item.label}</span>
                <b>{String(item.value).padStart(2, "0")}</b>
                <i className={`desk-metric-line line-${index + 1}`}/>
              </button>
            ))}
            <div className="desk-metric desk-metric-static">
              <span>نیازمند توجه</span>
              <b>{String(stats.attention).padStart(2, "0")}</b>
              <i className="desk-metric-line line-4"/>
            </div>
          </section>

          {error && <div className="desk-alert desk-alert-error"><Icon name="alert"/><span>{error}</span><button onClick={() => setError("")} aria-label="بستن"><Icon name="x" size={15}/></button></div>}
          {notice && <div className="desk-alert desk-alert-success"><Icon name="check"/><span>{notice}</span><button onClick={() => setNotice("")} aria-label="بستن"><Icon name="x" size={15}/></button></div>}

          <section className="desk-workbench">
            <div className="desk-list-panel">
              <div className="desk-panel-head">
                <div><span className="desk-section-index">01 / INBOX</span><h2>فهرست خبرها</h2></div>
                <span className="desk-count">{visibleArticles.length.toString().padStart(2, "0")}</span>
              </div>
              <label className="desk-search"><Icon name="search" size={16}/><input value={search} onChange={(event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)} placeholder="جست‌وجو در عنوان خبر"/><kbd>/</kbd></label>
              <div className="desk-tabs" role="tablist" aria-label="فیلتر خبرها">
                <button className={tab === "pending" ? "active" : ""} onClick={() => setTab("pending")}>صف بررسی</button>
                <button className={tab === "published" ? "active" : ""} onClick={() => setTab("published")}>منتشرشده</button>
                <button className={tab === "archive" ? "active" : ""} onClick={() => setTab("archive")}>بایگانی</button>
                <button className={tab === "all" ? "active" : ""} onClick={() => setTab("all")}>همه</button>
              </div>

              <div className="desk-article-list">
                {loading ? (
                  <div className="desk-list-state"><span className="desk-spinner"/><p>در حال دریافت فهرست خبرها</p></div>
                ) : visibleArticles.length === 0 ? (
                  <div className="desk-list-state"><span className="desk-empty-mark">—</span><b>خبری در این بخش نیست</b><p>با دریافت خبر جدید، این فهرست به‌روزرسانی می‌شود.</p></div>
                ) : visibleArticles.map((article, index) => (
                  <button key={article.id} className={`desk-article-row ${selectedId === article.id ? "is-current" : ""}`} onClick={() => setSelectedId(article.id)}>
                    <span className="desk-row-number">{String(index + 1).padStart(2, "0")}</span>
                    <span className="desk-row-copy">
                      <span className="desk-row-meta"><i className={`desk-status-dot status-${article.status}`}/>{statusLabel(article.status)}<time>{formatDate(article.published_at || article.created_at)}</time></span>
                      <strong>{article.draft_title || article.source_title}</strong>
                      <small>WOWHEAD <span>·</span> {article.ai_mode === "gemini" ? "GEMINI DRAFT" : "SOURCE TEXT"}</small>
                    </span>
                    <Icon name="chevron" size={16}/>
                  </button>
                ))}
              </div>
              <div className="desk-list-foot"><span>منبع فعال</span><b>WOWHEAD RSS</b></div>
            </div>

            <div className="desk-editor-panel">
              {!selectedArticle ? (
                <div className="desk-empty-detail"><span>CE / 01</span><h2>یک خبر را انتخاب کن</h2><p>پیش‌نویس، منبع و ابزارهای انتشار اینجا نمایش داده می‌شوند.</p></div>
              ) : (
                <>
                  <div className="desk-detail-head">
                    <div><span className="desk-section-index">02 / REVIEW</span><div className="desk-detail-title"><h2>بازبینی خبر</h2><span className={`desk-status-tag status-${selectedArticle.status}`}>{statusLabel(selectedArticle.status)}</span></div></div>
                    <a className="desk-source-link" href={selectedArticle.link} target="_blank" rel="noreferrer">منبع اصلی <Icon name="external" size={14}/></a>
                  </div>

                  <div className="desk-article-context">
                    <div className="desk-context-line"><span>SOURCE</span><b>WOWHEAD</b><i>·</i><time>{formatDate(selectedArticle.published_at || selectedArticle.created_at)}</time></div>
                    <p>{selectedArticle.source_title}</p>
                  </div>

                  <div className="desk-editor-tabs">
                    <button className={!showSource ? "active" : ""} onClick={() => setShowSource(false)}>پیش‌نویس فارسی</button>
                    <button className={showSource ? "active" : ""} onClick={() => setShowSource(true)}>متن دریافتی</button>
                    <span>{showSource ? "ORIGINAL" : selectedArticle.ai_mode === "gemini" ? "GEMINI" : "ORIGINAL"}</span>
                  </div>

                  {showSource ? (
                    <div className="desk-source-view">
                      <span>ORIGINAL TITLE</span><h3>{selectedArticle.source_title}</h3>
                      <span>RSS EXCERPT</span><p>{selectedArticle.source_excerpt || "متن خلاصه‌ای از فید دریافت نشده است."}</p>
                    </div>
                  ) : (
                    <div className="desk-form">
                      <label><span>عنوان انتشار <small>{draftTitle.length}/180</small></span><input value={draftTitle} maxLength={180} onChange={(event: ChangeEvent<HTMLInputElement>) => setDraftTitle(event.target.value)} disabled={selectedArticle.status !== "pending_review"}/></label>
                      <label><span>متن خبر <small>{draftBody.length}/2800</small></span><textarea value={draftBody} maxLength={2800} rows={9} onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setDraftBody(event.target.value)} disabled={selectedArticle.status !== "pending_review"}/></label>
                    </div>
                  )}

                  {selectedArticle.error_message && <div className="desk-inline-error"><Icon name="alert" size={15}/>{selectedArticle.error_message}</div>}

                  {selectedArticle.status === "pending_review" ? (
                    <div className="desk-actions">
                      <div className="desk-secondary-actions">
                        <button className="desk-button desk-button-quiet" onClick={() => void runAction("save")} disabled={busy !== null || showSource}><Icon name="save" size={15}/>ذخیره</button>
                        <button className="desk-button desk-button-quiet" onClick={() => void runAction("regenerate")} disabled={busy !== null}><Icon name="spark" size={15}/>بازنویسی با AI</button>
                      </div>
                      <div className="desk-primary-actions">
                        <button className="desk-button desk-button-danger" onClick={() => void runAction("reject")} disabled={busy !== null}><Icon name="x" size={15}/>رد خبر</button>
                        <button className="desk-button desk-button-publish" onClick={() => void runAction("publish")} disabled={busy !== null || !draftTitle.trim() || !draftBody.trim()}>
                          {busy === "publish" ? <span className="desk-spinner small"/> : <Icon name="send" size={15}/>}انتشار در کانال
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="desk-readonly-note"><Icon name="check" size={15}/>{selectedArticle.status === "published" ? `منتشرشده در ${formatDate(selectedArticle.published_at_actual)}` : statusLabel(selectedArticle.status)}</div>
                  )}
                </>
              )}
            </div>
          </section>

          <footer className="desk-footer"><span>PERSONAL CONTENT ENGINE</span><span>{latestRun ? `LAST CYCLE · ${latestRun.scanned_count} SCANNED / ${latestRun.drafted_count} DRAFTED` : "AWAITING FIRST CYCLE"}</span></footer>
        </div>
      </section>

      {busy && <div className="desk-busy-indicator"><span className="desk-spinner small"/>{busy === "refresh" ? "در حال تازه‌سازی" : busy === "publish" ? "در حال انتشار" : busy === "regenerate" ? "در حال بازنویسی" : busy === "reject" ? "در حال بایگانی" : "در حال ذخیره"}</div>}
    </main>
  );
}
