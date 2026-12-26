"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

import {
  fetchVendorInquiries,
  fetchVendorInquiryThread,
  postVendorInquiryMessage,
  updateVendorInquiryStatus,
  InquiryApiError,
  type InquiryStatus,
  type VendorInquirySummary,
  type VendorInquiryThread,
} from "@/lib/inquiry-api";

const CHANNEL_LABELS: Record<string, string> = {
  email: "Електронна пошта",
  phone: "Телефон",
  telegram: "Telegram",
  viber: "Viber",
  whatsapp: "WhatsApp",
  messenger: "Messenger",
};

const STATUS_FILTERS: Array<{
  value: "all" | InquiryStatus;
  label: string;
}> = [
  { value: "all", label: "Усі" },
  { value: "new", label: "Нові" },
  { value: "in_progress", label: "У роботі" },
  { value: "completed", label: "Послугу надано" },
  { value: "archived", label: "Архів" },
];

const MESSAGE_PREVIEW_MAX_LENGTH = 120;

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

export function ArtisanInquiriesPanel({
  onChatEnabledChange,
  onLoadFailed,
  onUnreadCountChange,
  isActive = false,
}: {
  onChatEnabledChange?: (enabled: boolean) => void;
  onLoadFailed?: () => void;
  onUnreadCountChange?: (count: number) => void;
  isActive?: boolean;
} = {}) {
  const [chatEnabled, setChatEnabled] = useState<boolean | null>(null);
  const [inquiries, setInquiries] = useState<VendorInquirySummary[]>([]);
  const [statusFilter, setStatusFilter] = useState<"all" | InquiryStatus>(
    "all",
  );
  const [selectedInquiryId, setSelectedInquiryId] = useState<string | null>(
    null,
  );
  const [activeThread, setActiveThread] = useState<VendorInquiryThread | null>(
    null,
  );
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [isLoadingThread, setIsLoadingThread] = useState(false);
  const [pendingByInquiry, setPendingByInquiry] = useState<
    Partial<Record<string, "reply" | "status">>
  >({});
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [threadErrors, setThreadErrors] = useState<Record<string, string>>({});
  const mutationsRef = useRef(new Map<string, Promise<void>>());
  const [threadLoadError, setThreadLoadError] = useState<string | null>(null);
  const [threadLoadErrorStatus, setThreadLoadErrorStatus] = useState<
    number | null
  >(null);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const threadRequestRef = useRef<symbol | null>(null);
  const listRequestRef = useRef<symbol | null>(null);
  const wasActiveRef = useRef(isActive);
  const pendingMutation = selectedInquiryId
    ? pendingByInquiry[selectedInquiryId]
    : undefined;
  const replyBody = (selectedInquiryId && replyDrafts[selectedInquiryId]) || "";
  const threadError = selectedInquiryId && threadErrors[selectedInquiryId];

  // Load once for the cabinet badge, then refresh when the tab is reopened.
  const loadInquiries = useCallback(async () => {
    const request = Symbol();
    listRequestRef.current = request;
    setIsLoadingList(true);
    setErrorMessage(null);
    try {
      const data = await fetchVendorInquiries();
      if (listRequestRef.current !== request) return;
      setChatEnabled(data.chat_enabled);
      onChatEnabledChange?.(data.chat_enabled);

      if (data.chat_enabled) {
        setInquiries(data.inquiries);
        const totalUnread = data.inquiries.reduce(
          (sum, i) => sum + i.unread_count,
          0,
        );
        onUnreadCountChange?.(totalUnread);
      }
    } catch (err: unknown) {
      if (listRequestRef.current !== request) return;
      onLoadFailed?.();
      if (err instanceof InquiryApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Не вдалося завантажити звернення.");
      }
    } finally {
      if (listRequestRef.current === request) setIsLoadingList(false);
    }
  }, [onChatEnabledChange, onLoadFailed, onUnreadCountChange]);

  useEffect(() => {
    void loadInquiries();
  }, [loadInquiries]);

  useEffect(() => {
    if (isActive && !wasActiveRef.current) {
      void loadInquiries();
    }
    wasActiveRef.current = isActive;
  }, [isActive, loadInquiries]);

  // Open thread detail view
  async function handleOpenThread(inquiryId: string) {
    const request = Symbol();
    threadRequestRef.current = request;
    setSelectedInquiryId(inquiryId);
    setActiveThread(null);
    setIsLoadingThread(true);
    setThreadLoadError(null);
    setThreadLoadErrorStatus(null);
    setConfirmingArchive(false);

    try {
      const pending = mutationsRef.current.get(inquiryId);
      if (pending) await pending;
      if (threadRequestRef.current !== request) return;
      const thread = await fetchVendorInquiryThread(inquiryId);
      if (threadRequestRef.current !== request) return;
      listRequestRef.current = null;
      setIsLoadingList(false);
      setActiveThread(thread);
      const latestMessagePreview = thread.messages
        .at(-1)
        ?.body.slice(0, MESSAGE_PREVIEW_MAX_LENGTH);
      setInquiries((prev) => {
        const next = prev.map((item) =>
          item.id === inquiryId
            ? {
                ...item,
                status: thread.status,
                completed_at: thread.completed_at,
                last_message_at: thread.last_message_at,
                // Keep the server's legacy preview when the thread has no messages.
                latest_message_preview:
                  latestMessagePreview ?? item.latest_message_preview,
                unread_count: 0,
              }
            : item,
        );
        const totalUnread = next.reduce((sum, i) => sum + i.unread_count, 0);
        onUnreadCountChange?.(totalUnread);
        return next;
      });
    } catch (err: unknown) {
      if (threadRequestRef.current !== request) return;
      if (err instanceof InquiryApiError) {
        setThreadLoadError(err.message);
        setThreadLoadErrorStatus(err.status);
      } else {
        setThreadLoadError("Не вдалося завантажити діалог.");
        setThreadLoadErrorStatus(null);
      }
    } finally {
      if (threadRequestRef.current === request) setIsLoadingThread(false);
    }
  }

  // Back to inquiries list
  function handleBackToList() {
    threadRequestRef.current = null;
    setSelectedInquiryId(null);
    setActiveThread(null);
    setThreadLoadError(null);
    setThreadLoadErrorStatus(null);
    setIsLoadingThread(false);
    setConfirmingArchive(false);
  }

  async function mutateInquiry(
    inquiryId: string,
    kind: "reply" | "status",
    apply: () => Promise<void>,
  ) {
    if (mutationsRef.current.has(inquiryId)) return;
    const view = threadRequestRef.current;
    const pending = Promise.resolve().then(async () => {
      try {
        await apply();
      } catch (err: unknown) {
        const ambiguous =
          !(err instanceof InquiryApiError) ||
          err.status === 0 ||
          err.status >= 500;
        const message = ambiguous
          ? kind === "reply"
            ? "Не вдалося підтвердити надсилання. Перевірте, чи є повідомлення в діалозі, перш ніж надсилати його повторно."
            : "Не вдалося підтвердити зміну статусу. Перевірте поточний стан звернення."
          : err.message;
        setThreadErrors((prev) => ({ ...prev, [inquiryId]: message }));

        if (ambiguous && threadRequestRef.current === view) {
          // Re-read the thread after the mutation settles. Never repeat the write here.
          void handleOpenThread(inquiryId);
        }
      }
    });
    mutationsRef.current.set(inquiryId, pending);
    setPendingByInquiry((prev) => ({ ...prev, [inquiryId]: kind }));
    setThreadErrors((prev) => ({ ...prev, [inquiryId]: "" }));

    try {
      await pending;
    } finally {
      mutationsRef.current.delete(inquiryId);
      setPendingByInquiry((prev) => ({ ...prev, [inquiryId]: undefined }));
    }
  }

  async function handleReplySubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const inquiryId = selectedInquiryId;
    const body = replyBody.trim();
    if (!inquiryId || !body) return;

    await mutateInquiry(inquiryId, "reply", async () => {
      const { message, status } = await postVendorInquiryMessage(
        inquiryId,
        body,
      );
      setActiveThread((prev) => {
        if (prev?.id !== inquiryId) return prev;
        return {
          ...prev,
          status,
          messages: prev.messages.some((item) => item.id === message.id)
            ? prev.messages
            : [...prev.messages, message],
          last_message_at: message.created_at,
        };
      });

      applyInquirySummary(inquiryId, {
        status,
        last_message_at: message.created_at,
        latest_message_preview: message.body.slice(
          0,
          MESSAGE_PREVIEW_MAX_LENGTH,
        ),
      });
      setReplyDrafts((prev) => ({ ...prev, [inquiryId]: "" }));
    });
  }

  async function handleStatusChange(
    newStatus: "in_progress" | "completed" | "archived",
  ) {
    const inquiryId = selectedInquiryId;
    if (!inquiryId) return;
    const view = threadRequestRef.current;

    await mutateInquiry(inquiryId, "status", async () => {
      const { status, completed_at } = await updateVendorInquiryStatus(
        inquiryId,
        newStatus,
      );
      const updates = { status, completed_at };

      setActiveThread((prev) =>
        prev?.id === inquiryId ? { ...prev, ...updates } : prev,
      );
      applyInquirySummary(inquiryId, updates);
      if (threadRequestRef.current === view) setConfirmingArchive(false);
    });
  }

  function applyInquirySummary(
    inquiryId: string,
    updates: Partial<VendorInquirySummary>,
  ) {
    // A list response started before the write can report the old status.
    listRequestRef.current = null;
    setIsLoadingList(false);
    setInquiries((prev) =>
      prev.map((item) =>
        item.id === inquiryId ? { ...item, ...updates } : item,
      ),
    );
  }

  // If chat is disabled, render nothing (graceful kill-switch)
  if (chatEnabled === false) {
    return null;
  }

  if (isLoadingList && chatEnabled === null) {
    return (
      <section
        id="artisan-inquiries-section"
        className="artisan-cabinet__workspace"
        aria-labelledby="artisan-inquiries-heading"
      >
        <div className="artisan-inquiries__loading">
          <span
            className="artisan-photos-generate__spinner"
            aria-hidden="true"
          />
          <p>Завантажуємо звернення...</p>
        </div>
      </section>
    );
  }

  const filteredInquiries = inquiries.filter((inquiry) =>
    statusFilter === "all" ? true : inquiry.status === statusFilter,
  );

  const totalUnreadCount = inquiries.reduce(
    (acc, curr) => acc + curr.unread_count,
    0,
  );

  return (
    <section
      id="artisan-inquiries-section"
      className="artisan-cabinet__workspace artisan-inquiries"
      aria-labelledby="artisan-inquiries-heading"
    >
      {/* Detail Thread View */}
      {selectedInquiryId ? (
        <div className="artisan-inquiries__thread-view">
          <div className="artisan-inquiries__thread-nav">
            <button
              type="button"
              className="button button--secondary button--sm"
              onClick={handleBackToList}
            >
              ← До списку звернень
            </button>
          </div>

          {isLoadingThread ? (
            <div className="artisan-inquiries__loading">
              <span
                className="artisan-photos-generate__spinner"
                aria-hidden="true"
              />
              <p>Завантаження діалогу...</p>
            </div>
          ) : threadLoadError || !activeThread ? (
            <div className="notice notice--critical my-3" role="alert">
              <p>
                {threadLoadError ??
                  "Не вдалося завантажити діалог. Спробуйте ще раз."}
              </p>
              {threadLoadErrorStatus === 401 ? (
                <Link
                  href="/artisan/login"
                  className="button button--secondary button--sm"
                >
                  Увійти знову
                </Link>
              ) : null}
              {threadLoadErrorStatus === null ||
              threadLoadErrorStatus === 0 ||
              threadLoadErrorStatus === 429 ||
              threadLoadErrorStatus >= 500 ? (
                <button
                  type="button"
                  className="button button--secondary button--sm"
                  onClick={() => void handleOpenThread(selectedInquiryId)}
                >
                  Спробувати ще раз
                </button>
              ) : null}
            </div>
          ) : (
            <div className="artisan-inquiries__thread-content">
              {/* Thread Info & Actions Header */}
              <header className="artisan-inquiries__thread-header">
                <div className="artisan-inquiries__buyer-card">
                  <div className="artisan-inquiries__buyer-title-row">
                    <h3 className="artisan-inquiries__buyer-name">
                      {activeThread.buyer_name}
                    </h3>
                    <div className="artisan-inquiries__status-badge-wrap">
                      {activeThread.status === "completed" ? (
                        <span className="inquiry-status-badge inquiry-status-badge--completed">
                          Послугу надано
                        </span>
                      ) : activeThread.status === "archived" ? (
                        <span className="inquiry-status-badge inquiry-status-badge--archived">
                          В архіві
                        </span>
                      ) : activeThread.status === "in_progress" ? (
                        <span className="inquiry-status-badge inquiry-status-badge--progress">
                          У роботі
                        </span>
                      ) : (
                        <span className="inquiry-status-badge inquiry-status-badge--new">
                          Нове
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="artisan-inquiries__buyer-meta">
                    <p className="artisan-inquiries__buyer-contact">
                      Контакт (
                      {CHANNEL_LABELS[activeThread.buyer_contact_channel] ||
                        activeThread.buyer_contact_channel}
                      ): <strong>{activeThread.buyer_contact_value}</strong>
                    </p>
                    <p className="artisan-inquiries__listing-title">
                      Позиція: <strong>{activeThread.listing_title}</strong>
                    </p>
                    {activeThread.quote_label ||
                    activeThread.quote_price_uah !== null ? (
                      <p className="artisan-inquiries__quote">
                        Варіант:{" "}
                        <strong>
                          {activeThread.quote_label
                            ? activeThread.quote_label
                            : "Основний"}
                          {activeThread.quote_price_uah !== null
                            ? ` · ${activeThread.quote_price_uah} ₴`
                            : ""}
                        </strong>
                      </p>
                    ) : null}
                  </div>
                </div>

                {/* Status Action Buttons */}
                <div className="artisan-inquiries__actions-bar">
                  {(activeThread.status === "new" ||
                    activeThread.status === "in_progress") && (
                    <button
                      type="button"
                      className="button button--primary button--sm"
                      onClick={() => handleStatusChange("completed")}
                      disabled={Boolean(pendingMutation)}
                    >
                      Послугу надано
                    </button>
                  )}

                  {activeThread.status !== "archived" && !confirmingArchive && (
                    <button
                      type="button"
                      className="button button--ghost button--sm"
                      onClick={() => setConfirmingArchive(true)}
                      disabled={Boolean(pendingMutation)}
                    >
                      В архів
                    </button>
                  )}

                  {confirmingArchive && (
                    <div
                      className="artisan-inquiries__confirm-box"
                      role="alert"
                    >
                      <span>Перенести в архів?</span>
                      <button
                        type="button"
                        className="button button--danger button--sm"
                        onClick={() => handleStatusChange("archived")}
                        disabled={Boolean(pendingMutation)}
                      >
                        Так, в архів
                      </button>
                      <button
                        type="button"
                        className="button button--secondary button--sm"
                        onClick={() => setConfirmingArchive(false)}
                        disabled={Boolean(pendingMutation)}
                      >
                        Скасувати
                      </button>
                    </div>
                  )}
                </div>
              </header>

              {threadError ? (
                <div className="notice notice--critical my-3" role="alert">
                  <p>{threadError}</p>
                </div>
              ) : null}

              {/* Messages List */}
              <div
                className="artisan-inquiries__stream"
                aria-label="Листування з покупцем"
              >
                {activeThread.messages.length === 0 ? (
                  <p className="artisan-inquiries__stream-empty">
                    Повідомлень ще немає.
                  </p>
                ) : (
                  <ol className="artisan-inquiries__messages-list">
                    {activeThread.messages.map((message) => {
                      const isArtisan = message.sender === "vendor";
                      return (
                        <li
                          key={message.id}
                          className={`artisan-msg ${
                            isArtisan
                              ? "artisan-msg--vendor"
                              : "artisan-msg--buyer"
                          }`}
                        >
                          <div className="artisan-msg__bubble">
                            <div className="artisan-msg__header">
                              <span className="artisan-msg__sender">
                                {isArtisan
                                  ? "Ви (майстер)"
                                  : activeThread.buyer_name}
                              </span>
                              <time
                                dateTime={message.created_at}
                                className="artisan-msg__time"
                              >
                                {formatTimestamp(message.created_at)}
                              </time>
                            </div>
                            <p className="artisan-msg__body">{message.body}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>

              {/* Reply Form */}
              {activeThread.status === "archived" ? (
                <div className="notice notice--subtle my-4" role="status">
                  <p className="notice__title">Звернення в архіві</p>
                  <p>
                    Це звернення архівовано. Додавання нових повідомлень
                    недоступне.
                  </p>
                </div>
              ) : (
                <form
                  onSubmit={handleReplySubmit}
                  className="artisan-inquiries__reply-form"
                >
                  <div className="artisan-inquiries__field">
                    <label
                      htmlFor="artisan-reply-body"
                      className="artisan-cabinet__label"
                    >
                      Відповідь покупцю
                    </label>
                    <textarea
                      id="artisan-reply-body"
                      rows={3}
                      className="artisan-cabinet__control artisan-cabinet__textarea"
                      placeholder="Напишіть відповідь покупцю..."
                      value={replyBody}
                      onChange={(e) => {
                        const draft = e.target.value;
                        setReplyDrafts((prev) => ({
                          ...prev,
                          [selectedInquiryId]: draft,
                        }));
                      }}
                      required
                      maxLength={2000}
                      disabled={Boolean(pendingMutation)}
                    />
                  </div>
                  <div className="artisan-inquiries__reply-actions">
                    <button
                      type="submit"
                      className="button button--primary button--sm"
                      disabled={Boolean(pendingMutation) || !replyBody.trim()}
                    >
                      {pendingMutation === "reply"
                        ? "Надсилаємо..."
                        : "Надіслати"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Inquiries List View */
        <div className="artisan-inquiries__list-view">
          <div className="artisan-cabinet__workspace-heading">
            <div>
              <p className="artisan-cabinet__eyebrow">Звернення покупців</p>
              <h2 id="artisan-inquiries-heading" tabIndex={-1}>
                Звернення{" "}
                {totalUnreadCount > 0 && (
                  <span className="artisan-inquiries__unread-badge">
                    +{totalUnreadCount}
                  </span>
                )}
              </h2>
            </div>
            <button
              type="button"
              className="button button--secondary button--sm"
              onClick={loadInquiries}
              disabled={isLoadingList}
            >
              Оновити список
            </button>
          </div>

          {errorMessage ? (
            <div className="notice notice--critical mb-4" role="alert">
              <p>{errorMessage}</p>
            </div>
          ) : null}

          {/* Status Filter Pills */}
          <div
            className="artisan-cabinet__filters"
            role="group"
            aria-label="Фільтр звернень за статусом"
          >
            {STATUS_FILTERS.map((option) => {
              const count = inquiries.filter((inquiry) =>
                option.value === "all" ? true : inquiry.status === option.value,
              ).length;

              return (
                <button
                  key={option.value}
                  type="button"
                  className="artisan-cabinet__filter"
                  aria-pressed={statusFilter === option.value}
                  onClick={() => setStatusFilter(option.value)}
                >
                  <span>{option.label}</span>{" "}
                  <span className="artisan-cabinet__filter-count">{count}</span>
                </button>
              );
            })}
          </div>

          {/* Inquiries Cards List */}
          {filteredInquiries.length === 0 ? (
            <div className="notice notice--subtle artisan-inquiries__empty">
              <p className="notice__title">Звернень не знайдено</p>
              <p>
                {statusFilter === "all"
                  ? "Покупці ще не надсилали звернень до ваших виробів чи послуг."
                  : "Немає звернень із вибраним статусом."}
              </p>
            </div>
          ) : (
            <ul
              className="artisan-inquiries__list"
              aria-label="Список звернень"
            >
              {filteredInquiries.map((inquiry) => (
                <li key={inquiry.id} className="artisan-inquiries__item">
                  <div
                    role="button"
                    tabIndex={0}
                    className={`artisan-inquiries__card ${
                      inquiry.unread_count > 0
                        ? "artisan-inquiries__card--unread"
                        : ""
                    }`}
                    onClick={() => handleOpenThread(inquiry.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void handleOpenThread(inquiry.id);
                      }
                    }}
                  >
                    <div className="artisan-inquiries__card-header">
                      <div className="artisan-inquiries__card-buyer">
                        <strong className="artisan-inquiries__card-name">
                          {inquiry.buyer_name}
                        </strong>
                        {inquiry.unread_count > 0 && (
                          <span className="artisan-inquiries__card-unread-pill">
                            Нове
                          </span>
                        )}
                      </div>
                      <time
                        dateTime={inquiry.last_message_at}
                        className="artisan-inquiries__card-time"
                      >
                        {formatTimestamp(inquiry.last_message_at)}
                      </time>
                    </div>

                    <div className="artisan-inquiries__card-meta">
                      <p className="artisan-inquiries__card-listing">
                        До позиції: <strong>{inquiry.listing_title}</strong>
                      </p>
                      <p className="artisan-inquiries__card-channel">
                        Контакт:{" "}
                        <span>
                          {CHANNEL_LABELS[inquiry.buyer_contact_channel] ||
                            inquiry.buyer_contact_channel}
                          : {inquiry.buyer_contact_value}
                        </span>
                      </p>
                      {inquiry.quote_label ||
                      inquiry.quote_price_uah !== null ? (
                        <p className="artisan-inquiries__card-quote">
                          Варіант:{" "}
                          <span>
                            {inquiry.quote_label || "Основний"}
                            {inquiry.quote_price_uah !== null
                              ? ` · ${inquiry.quote_price_uah} ₴`
                              : ""}
                          </span>
                        </p>
                      ) : null}
                    </div>

                    {inquiry.latest_message_preview ? (
                      <p className="artisan-inquiries__card-preview">
                        {inquiry.latest_message_preview}
                      </p>
                    ) : null}

                    <div className="artisan-inquiries__card-footer">
                      <span className="inquiry-status-pill">
                        {inquiry.status === "completed"
                          ? "Послугу надано"
                          : inquiry.status === "archived"
                            ? "В архіві"
                            : inquiry.status === "in_progress"
                              ? "У роботі"
                              : "Нове"}
                      </span>
                      <span className="artisan-inquiries__card-arrow">
                        Відкрити діалог →
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
