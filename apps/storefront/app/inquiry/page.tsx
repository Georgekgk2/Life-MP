"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  exchangeBuyerInquiryToken,
  fetchBuyerInquiryThread,
  postBuyerInquiryMessage,
  InquiryApiError,
  type BuyerInquiryThread,
  type InquiryMessage,
} from "@/lib/inquiry-api";

function formatTimestamp(iso: string): string {
  try {
    const date = new Date(iso);
    return new Intl.DateTimeFormat("uk-UA", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  } catch {
    return iso;
  }
}

export default function BuyerInquiryPage() {
  const [thread, setThread] = useState<BuyerInquiryThread | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [replyBody, setReplyBody] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [isNotFound, setIsNotFound] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const mergeThreadData = useCallback((updated: BuyerInquiryThread) => {
    setThread((prev) => {
      if (!prev) return updated;
      const existingIds = new Set(prev.messages.map((m) => m.id));
      const newMessages = updated.messages.filter(
        (m) => !existingIds.has(m.id),
      );
      return {
        ...updated,
        messages: [...prev.messages, ...newMessages],
      };
    });
  }, []);

  // Initial load: exchange token from fragment OR load using existing session cookie
  useEffect(() => {
    let isCancelled = false;

    async function loadThread() {
      setIsLoading(true);
      setErrorMessage(null);
      setIsNotFound(false);

      try {
        const hash = typeof window !== "undefined" ? window.location.hash : "";
        const tokenMatch = hash.match(/^#t=([A-Za-z0-9_-]+)/);

        if (tokenMatch && tokenMatch[1]) {
          const token = tokenMatch[1];
          // IMMEDIATELY scrub fragment so token never lingers in the address bar
          window.history.replaceState(null, "", window.location.pathname);
          const data = await exchangeBuyerInquiryToken(token);
          if (!isCancelled) {
            setThread(data);
          }
        } else {
          const data = await fetchBuyerInquiryThread();
          if (!isCancelled) {
            setThread(data);
          }
        }
      } catch (err: unknown) {
        if (isCancelled) return;
        if (err instanceof InquiryApiError && err.status === 404) {
          setIsNotFound(true);
        } else if (err instanceof InquiryApiError) {
          setErrorMessage(err.message);
        } else {
          setErrorMessage(
            "Не вдалося завантажити діалог. Спробуйте оновити сторінку.",
          );
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    void loadThread();

    return () => {
      isCancelled = true;
    };
  }, []);

  // 15-second polling paused on document.hidden
  useEffect(() => {
    if (!thread || thread.status === "archived") return;

    const interval = setInterval(async () => {
      if (document.hidden) return;

      const latestMsg =
        thread.messages.length > 0
          ? thread.messages[thread.messages.length - 1]
          : null;
      const since = latestMsg?.created_at;

      try {
        const updated = await fetchBuyerInquiryThread(since);
        mergeThreadData(updated);
      } catch {
        // Silent failure on background polling
      }
    }, 15_000);

    return () => clearInterval(interval);
  }, [thread, mergeThreadData]);

  // Manual refresh handler
  async function handleRefresh() {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setErrorMessage(null);
    try {
      const latestMsg =
        thread && thread.messages.length > 0
          ? thread.messages[thread.messages.length - 1]
          : null;
      const since = latestMsg?.created_at;
      const updated = await fetchBuyerInquiryThread(since);
      mergeThreadData(updated);
    } catch (err: unknown) {
      if (err instanceof InquiryApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Не вдалося оновити діалог.");
      }
    } finally {
      setIsRefreshing(false);
    }
  }

  // Reply submit handler
  async function handleReplySubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = replyBody.trim();
    if (!text || isSending) return;

    setIsSending(true);
    setReplyError(null);

    try {
      const result = await postBuyerInquiryMessage(text);
      setThread((prev) => {
        if (!prev) return null;
        const exists = prev.messages.some((m) => m.id === result.message.id);
        const newMessages: InquiryMessage[] = exists
          ? prev.messages
          : [...prev.messages, result.message];
        return {
          ...prev,
          status: result.thread_status,
          messages: newMessages,
          last_message_at: result.message.created_at,
        };
      });
      setReplyBody("");
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 50);
    } catch (err: unknown) {
      if (err instanceof InquiryApiError) {
        setReplyError(err.message);
      } else {
        setReplyError("Не вдалося надіслати повідомлення. Спробуйте ще раз.");
      }
    } finally {
      setIsSending(false);
    }
  }

  // Calm 404 / expired state
  if (isNotFound) {
    return (
      <main className="page-section page-section--spacious inquiry-thread">
        <div className="inquiry-thread__container">
          <div className="notice notice--subtle inquiry-thread__empty-state">
            <h1 className="notice__title">Діалог не знайдено</h1>
            <p>
              Посилання на діалог застаріло або було вказано невірно. Якщо ви
              зверталися до майстра нещодавно, перевірте актуальне посилання у
              листі або зв’яжіться з майстром через контакти в каталозі.
            </p>
            <div className="inquiry-thread__empty-actions">
              <Link
                href="/catalog"
                className="button button--primary button--sm"
              >
                Перейти до каталогу
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (isLoading) {
    return (
      <main className="page-section page-section--spacious inquiry-thread">
        <div className="inquiry-thread__container">
          <div className="inquiry-thread__loading">
            <span
              className="artisan-photos-generate__spinner"
              aria-hidden="true"
            />
            <p>Завантажуємо діалог із майстром...</p>
          </div>
        </div>
      </main>
    );
  }

  if (!thread) {
    return (
      <main className="page-section page-section--spacious inquiry-thread">
        <div className="inquiry-thread__container">
          {errorMessage ? (
            <div className="notice notice--critical">
              <p className="notice__title">Помилка завантаження</p>
              <p>{errorMessage}</p>
              <button
                type="button"
                className="button button--secondary button--sm mt-3"
                onClick={() => window.location.reload()}
              >
                Оновити сторінку
              </button>
            </div>
          ) : null}
        </div>
      </main>
    );
  }

  return (
    <main className="page-section page-section--spacious inquiry-thread">
      <div className="inquiry-thread__container">
        {/* Navigation Breadcrumb */}
        <div className="inquiry-thread__breadcrumb">
          <Link href="/catalog" className="inquiry-thread__back-link">
            ← До каталогу
          </Link>
        </div>

        {/* Thread Header Card */}
        <header className="inquiry-thread__header">
          <div className="inquiry-thread__meta">
            <div className="inquiry-thread__title-row">
              <h1 className="inquiry-thread__title">Діалог із майстром</h1>
              <div className="inquiry-thread__badges">
                {thread.status === "completed" ? (
                  <span className="inquiry-status-badge inquiry-status-badge--completed">
                    Послугу надано
                  </span>
                ) : thread.status === "archived" ? (
                  <span className="inquiry-status-badge inquiry-status-badge--archived">
                    В архіві
                  </span>
                ) : thread.status === "in_progress" ? (
                  <span className="inquiry-status-badge inquiry-status-badge--progress">
                    У роботі
                  </span>
                ) : (
                  <span className="inquiry-status-badge inquiry-status-badge--new">
                    Нове звернення
                  </span>
                )}
              </div>
            </div>

            <div className="inquiry-thread__details">
              <p className="inquiry-thread__vendor">
                Майстер: <strong>{thread.vendor_name}</strong>
              </p>
              <p className="inquiry-thread__listing">
                Позиція: <span>{thread.listing_title}</span>
              </p>
              {thread.quote_label || thread.quote_price_uah !== null ? (
                <p className="inquiry-thread__quote">
                  Варіант:{" "}
                  <strong>
                    {thread.quote_label ? thread.quote_label : "Основний"}
                    {thread.quote_price_uah !== null
                      ? ` · ${thread.quote_price_uah} ₴`
                      : ""}
                  </strong>
                </p>
              ) : null}
            </div>
          </div>

          <div className="inquiry-thread__header-actions">
            <button
              type="button"
              className="button button--secondary button--sm inquiry-thread__refresh-btn"
              onClick={handleRefresh}
              disabled={isRefreshing}
              aria-label="Оновити повідомлення"
            >
              {isRefreshing ? (
                <>
                  <span
                    className="artisan-photos-generate__spinner"
                    aria-hidden="true"
                  />
                  <span>Оновлення...</span>
                </>
              ) : (
                <span>Оновити</span>
              )}
            </button>
          </div>
        </header>

        {errorMessage ? (
          <div className="notice notice--critical mb-4" role="alert">
            <p>{errorMessage}</p>
          </div>
        ) : null}

        {/* Message Stream */}
        <section
          className="inquiry-thread__messages"
          aria-label="Повідомлення в діалозі"
        >
          {thread.messages.length === 0 ? (
            <p className="inquiry-thread__messages-empty">
              У цьому діалозі ще немає повідомлень.
            </p>
          ) : (
            <ol className="inquiry-thread__messages-list">
              {thread.messages.map((message) => {
                const isBuyer = message.sender === "buyer";
                return (
                  <li
                    key={message.id}
                    className={`inquiry-message ${
                      isBuyer
                        ? "inquiry-message--buyer"
                        : "inquiry-message--vendor"
                    }`}
                  >
                    <div className="inquiry-message__bubble">
                      <div className="inquiry-message__header">
                        <span className="inquiry-message__sender">
                          {isBuyer ? "Ви" : thread.vendor_name}
                        </span>
                        <time
                          dateTime={message.created_at}
                          className="inquiry-message__time"
                        >
                          {formatTimestamp(message.created_at)}
                        </time>
                      </div>
                      <p className="inquiry-message__body">{message.body}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <div ref={messagesEndRef} />
        </section>

        {/* Reply Form or Archived Notice */}
        {thread.status === "archived" ? (
          <div
            className="notice notice--subtle inquiry-thread__archived-notice"
            role="status"
          >
            <p className="notice__title">Діалог завершено</p>
            <p>Звернення перенесено в архів — нові повідомлення недоступні.</p>
          </div>
        ) : (
          <section
            className="inquiry-thread__reply-section"
            aria-label="Надіслати відповідь"
          >
            {thread.status === "completed" ? (
              <div className="inquiry-thread__completed-hint">
                <span className="inquiry-status-badge inquiry-status-badge--completed">
                  Послугу надано
                </span>
                <p>
                  Майстер зазначив, що послугу надано. Ви можете уточнити
                  додаткові деталі нижче.
                </p>
              </div>
            ) : null}

            <form
              onSubmit={handleReplySubmit}
              className="inquiry-thread__reply-form"
            >
              <div className="inquiry-thread__field">
                <label
                  htmlFor="buyer-reply-body"
                  className="inquiry-thread__label"
                >
                  Ваша відповідь майстру
                </label>
                <textarea
                  id="buyer-reply-body"
                  rows={4}
                  className="inquiry-thread__textarea"
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder="Напишіть повідомлення майстру..."
                  required
                  maxLength={2000}
                  disabled={isSending}
                />
                <div className="inquiry-thread__field-footer">
                  <span className="inquiry-thread__counter">
                    {replyBody.length} / 2000
                  </span>
                </div>
              </div>

              {replyError ? (
                <div className="notice notice--critical" role="alert">
                  <p>{replyError}</p>
                </div>
              ) : null}

              <div className="inquiry-thread__actions">
                <button
                  type="submit"
                  className="button button--primary"
                  disabled={isSending || !replyBody.trim()}
                >
                  {isSending ? "Надсилаємо..." : "Надіслати"}
                </button>
              </div>
            </form>
          </section>
        )}
      </div>
    </main>
  );
}
