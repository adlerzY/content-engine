"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { Icon } from "@/components/icons";
import { Badge, Gate, Modal, Shell, Skeleton, Toast } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { useTelegram } from "@/lib/use-telegram";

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

const NARROW_QUERY = "(max-width: 859px)";
const EMPTY_STATS: Stats = { pending: 0, published: 0, rejected: 0, attention: 0 };
const PENDING_GROUP = ["discovered", "pending_review", "processing_failed", "review_sending", "processing", "scheduled"];
const ARCHIVE_GROUP = ["rejected", "superseded", "filtered"];
const RUN_TONE: Record<string, Tone> = { completed: "ok", failed: "err", running: "info" };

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

function toneOf(status: string): Tone {
  if (status === "published") return "ok";
  if (status === "pending_review") return "warn";
  if (status === "rejected" || status === "processing_failed") return "err";
  if (["publishing", "processing", "review_sending", "scheduled", "discovered"].includes(status)) return "info";
  return "neutral";
}

function haptic(kind: "tap" | "success" | "error") {
  const feedback = window.Telegram?.WebApp?.HapticFeedback;
  if (!feedback) return;
  if (kind === "tap") feedback.impactOccurred("light");
  else feedback.notificationOccurred(kind);
}

const ArticleItem = memo(function ArticleItem({ article, current, onSelect }: {
  article: Article;
  current: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <button
      type="button"
      className={`ce-row${current ? " is-current" : ""}`}
      aria-current={current ? "true" : undefined}
      onClick={() => onSelect(article.id)}
    >
      <span className="ce-row-meta">
        <i className="ce-dot" data-tone={toneOf(article.status)} />
        <span>{statusLabel(article.status)}</span>
        <time>{formatDate(article.published_at || article.created_at)}</time>
      </span>
      <strong>{article.draft_title || article.source_title}</strong>
      <small>{article.source_name || "منبع خبری"} · {article.ai_mode === "gemini" ? "پیش‌نویس AI" : "متن منبع"}</small>
    </button>
  );
});

export function DeskClient({ projectId: requestedProjectId }: { projectId?: string } = {}) {
  const { initData, status: telegramStatus, projectId: routeProjectId } = useTelegram();
  const projectId = requestedProjectId || routeProjectId;
  const apiEndpoint = requestedProjectId
    ? `/api/projects/${encodeURIComponent(requestedProjectId)}/queue`
    : "/api/desk";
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
  const listRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const listScroll = useRef(0);

  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY);
    const sync = () => setIsNarrow(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const loadData = useCallback(async (manual = false) => {
    if (!initData) return;
    if (manual) setBusy("refresh");
    else setLoading(true);
    setError("");

    try {
      const response = await fetch(apiEndpoint, {
        method: "GET",
        headers: { "x-telegram-init-data": initData, "x-project-id": projectId },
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
  }, [apiEndpoint, initData, projectId]);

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

  useEffect(() => {
    detailRef.current?.scrollTo({ top: 0 });
  }, [selectedId]);

  const openArticle = useCallback((id: string) => {
    haptic("tap");
    setSelectedId(id);
    if (window.matchMedia(NARROW_QUERY).matches) {
      listScroll.current = listRef.current?.scrollTop ?? 0;
      setView("detail");
    }
  }, []);

  const closeDetail = useCallback(() => setView("list"), []);

  useEffect(() => {
    if (!isNarrow) return;
    if (view === "detail") detailRef.current?.scrollTo({ top: 0 });
    else listRef.current?.scrollTo({ top: listScroll.current });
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
      const response = await fetch(apiEndpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-init-data": initData,
          "x-project-id": projectId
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

  if (telegramStatus === "outside") return <Gate />;

  return (
    <Shell
      title="میز خبر"
      flush
      busy={loading || busy !== null}
      barHidden={isNarrow && view === "detail"}
      actions={
        <button
          type="button"
          className={`ce-icon-btn${busy === "refresh" ? " is-spinning" : ""}`}
          onClick={() => void loadData(true)}
          disabled={busy !== null || !initData}
          aria-label="تازه‌سازی"
        >
          <Icon name="refresh" size={15} />
        </button>
      }
    >
      <div className="ce-desk" data-view={view}>
        <section className="ce-desk-list" ref={listRef} aria-label="فهرست خبرها">
          <div className="ce-list-head">
            <label className="ce-search">
              <Icon name="search" size={15} />
              <input
                type="search"
                value={search}
                onChange={(event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)}
                placeholder="جست‌وجو در عنوان خبر"
                enterKeyHint="search"
              />
            </label>
            <p className="ce-run">
              {latestRun && <i className="ce-dot" data-tone={RUN_TONE[latestRun.status] || "info"} />}
              <span>{latestRun?.finished_at ? `آخرین بررسی منبع ${formatDate(latestRun.finished_at)}` : "هنوز بررسی انجام نشده"}</span>
              {stats.attention > 0 && (
                <button type="button" className="ce-run-warn" onClick={() => setTab("pending")}>
                  {fa(stats.attention)} مورد نیازمند توجه
                </button>
              )}
            </p>
          </div>

          <nav className="ce-tabs ce-tabs-sticky" role="tablist" aria-label="فیلتر خبرها">
            {TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                className="ce-tab"
                aria-selected={tab === item.key}
                onClick={() => setTab(item.key)}
              >
                <span>{item.label}</span>
                {tabCounts[item.key] !== null && <em>{fa(tabCounts[item.key] as number)}</em>}
              </button>
            ))}
          </nav>

          <div className="ce-rows">
            {loading ? (
              <Skeleton rows={5} />
            ) : visibleArticles.length === 0 ? (
              <div className="ce-void">
                <b>خبری در این بخش نیست</b>
                <p>با دریافت خبر جدید، این فهرست به‌روزرسانی می‌شود.</p>
              </div>
            ) : (
              visibleArticles.map((article) => (
                <ArticleItem key={article.id} article={article} current={selectedId === article.id} onSelect={openArticle} />
              ))
            )}
          </div>

          <footer className="ce-list-foot">
            <span>منابع خبری</span>
            <span>
              {latestRun
                ? `آخرین چرخه: ${fa(latestRun.scanned_count)} خبر بررسی، ${fa(latestRun.drafted_count)} پیش‌نویس`
                : "در انتظار اولین چرخه"}
            </span>
          </footer>
        </section>

        <section className="ce-desk-detail" ref={detailRef} aria-label="بازبینی خبر">
          {!selectedArticle ? (
            <div className="ce-void">
              <Icon name="news" size={20} />
              <b>یک خبر را انتخاب کن</b>
              <p>پیش‌نویس، منبع و ابزارهای انتشار اینجا نمایش داده می‌شوند.</p>
            </div>
          ) : (
            <>
              <header className="ce-dhead">
                <button type="button" className="ce-icon-btn ce-back" onClick={closeDetail} aria-label="بازگشت به فهرست">
                  <Icon name="chevron" size={16} />
                </button>
                <h2>بازبینی خبر</h2>
                <Badge tone={toneOf(selectedArticle.status)} dot>{statusLabel(selectedArticle.status)}</Badge>
                <a className="ce-source-link" href={selectedArticle.link} target="_blank" rel="noreferrer">
                  منبع اصلی <Icon name="external" size={13} />
                </a>
              </header>

              <div className="ce-dbody">
                <p className="ce-byline">
                  <b>{selectedArticle.source_name || "منبع خبری"}</b>
                  <time>{formatDate(selectedArticle.published_at || selectedArticle.created_at)}</time>
                </p>
                <p className="ce-origin" dir="auto">{selectedArticle.source_title}</p>

                <div className="ce-seg-row">
                  <div className="ce-seg" role="tablist">
                    <button type="button" role="tab" aria-selected={!showSource} onClick={() => setShowSource(false)}>پیش‌نویس فارسی</button>
                    <button type="button" role="tab" aria-selected={showSource} onClick={() => setShowSource(true)}>متن دریافتی</button>
                  </div>
                  <span className="ce-mode">
                    {!showSource && selectedArticle.ai_mode === "gemini" ? "تولیدشده با AI" : "متن اصلی منبع"}
                  </span>
                </div>

                {showSource ? (
                  <div className="ce-src">
                    <span className="ce-help">عنوان اصلی</span>
                    <h3 dir="auto">{selectedArticle.source_title}</h3>
                    <span className="ce-help">خلاصهٔ فید</span>
                    <p dir="auto">{selectedArticle.source_excerpt || "متن خلاصه‌ای از فید دریافت نشده است."}</p>
                  </div>
                ) : (
                  <div className="ce-fields">
                    <label className="ce-field">
                      <span className="ce-label-row">
                        <span className="ce-label">عنوان انتشار</span>
                        {editable && <small className="ce-count" data-warn={draftTitle.length > 160}>{fa(draftTitle.length)}/{fa(180)}</small>}
                      </span>
                      <textarea
                        className="ce-textarea ce-input-title"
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
                    <label className="ce-field">
                      <span className="ce-label-row">
                        <span className="ce-label">متن خبر</span>
                        {editable && <small className="ce-count" data-warn={draftBody.length > 2500}>{fa(draftBody.length)}/{fa(2800)}</small>}
                      </span>
                      <textarea
                        className="ce-textarea ce-input-body"
                        dir="auto"
                        rows={9}
                        maxLength={2800}
                        value={draftBody}
                        readOnly={!editable}
                        onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setDraftBody(event.target.value)}
                      />
                    </label>

                    {editable && (
                      <div className="ce-tools">
                        <span className="ce-hint" hidden={!dirty}><i />تغییرات ذخیره‌نشده</span>
                        <div className="ce-tools-group">
                          <button type="button" className="ce-btn ce-btn-sm" onClick={() => requestAction("regenerate")} disabled={busy !== null}>
                            {busy === "regenerate" ? <span className="ce-spin" /> : <Icon name="spark" size={14} />}
                            بازنویسی با AI
                          </button>
                          <button type="button" className="ce-btn ce-btn-sm" onClick={() => requestAction("save")} disabled={busy !== null || !dirty}>
                            {busy === "save" && <span className="ce-spin" />}
                            ذخیره
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {selectedArticle.error_message && (
                  <div className="ce-note-box ce-note-err">
                    <Icon name="alert" size={14} />
                    <span>{selectedArticle.error_message}</span>
                  </div>
                )}
              </div>

              {editable ? (
                <footer className="ce-bar">
                  <button
                    type="button"
                    className="ce-btn ce-btn-primary"
                    onClick={() => requestAction("publish")}
                    disabled={busy !== null || !draftTitle.trim() || !draftBody.trim()}
                    aria-busy={busy === "publish"}
                  >
                    {busy === "publish" && <span className="ce-spin" />}
                    انتشار در کانال
                  </button>
                  <button
                    type="button"
                    className="ce-btn ce-btn-danger"
                    onClick={() => requestAction("reject")}
                    disabled={busy !== null}
                    aria-busy={busy === "reject"}
                  >
                    {busy === "reject" && <span className="ce-spin" />}
                    رد خبر
                  </button>
                </footer>
              ) : canRestore ? (
                <footer className="ce-bar">
                  <button
                    type="button"
                    className="ce-btn ce-btn-primary"
                    onClick={() => requestAction("restore")}
                    disabled={busy !== null}
                    aria-busy={busy === "restore"}
                  >
                    {busy === "restore" ? <span className="ce-spin" /> : <Icon name="undo" size={14} />}
                    {selectedArticle.status === "rejected" ? "بازگردانی به صف بررسی" : "بررسی و انتشار مجدد"}
                  </button>
                  <span className="ce-bar-note">
                    {selectedArticle.status === "published" ? `منتشرشده در ${formatDate(selectedArticle.published_at_actual)}` : "این خبر رد شده اما حذف نشده است."}
                  </span>
                </footer>
              ) : (
                <footer className="ce-bar is-note">
                  <span className="ce-bar-note">
                    {selectedArticle.status === "published" && <Icon name="check" size={15} />}
                    {statusLabel(selectedArticle.status)}
                  </span>
                </footer>
              )}
            </>
          )}
        </section>
      </div>

      {(error || notice) && (
        <Toast
          tone={error ? "error" : "ok"}
          message={error || notice}
          onClose={() => { setError(""); setNotice(""); }}
        />
      )}

      <Modal
        open={Boolean(confirming && selectedArticle)}
        onClose={() => setConfirming(null)}
        size="sm"
        title={
          confirming === "publish"
            ? "این نسخه در کانال منتشر شود؟"
            : confirming === "reject"
              ? "این خبر از صف بررسی خارج شود؟"
              : "این خبر دوباره وارد صف بررسی شود؟"
        }
        footer={
          <>
            <button type="button" className="ce-btn" onClick={() => setConfirming(null)}>انصراف</button>
            <button
              type="button"
              className={`ce-btn ${confirming === "reject" ? "ce-btn-danger-solid" : "ce-btn-primary"}`}
              onClick={() => { if (confirming) void runAction(confirming); }}
            >
              {confirming === "publish" ? "انتشار در کانال" : confirming === "reject" ? "رد خبر" : "بازگردانی به صف بررسی"}
            </button>
          </>
        }
      >
        <p className="ce-quote" dir="auto">{draftTitle || selectedArticle?.source_title}</p>
        <p className="ce-help">
          {confirming === "publish"
            ? "پس از انتشار، پست قبلی در کانال باقی می‌ماند."
            : confirming === "reject"
              ? "خبر حذف نمی‌شود و در بایگانی باقی می‌ماند؛ هر زمان بتوانی آن را بازگردانی."
              : "خبر فقط به صف بررسی برمی‌گردد و خودکار منتشر نمی‌شود. پس از بازبینی می‌توانی آن را منتشر کنی."}
        </p>
      </Modal>
    </Shell>
  );
}