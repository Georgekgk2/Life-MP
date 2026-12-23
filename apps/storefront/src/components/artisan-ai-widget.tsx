"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArtisanApiError,
  fetchArtisanAiInsights,
  generateArtisanAiInsights,
  requestArtisanAssistant,
  type ArtisanAssistantMessage,
} from "@/lib/artisan-api";
import type { ArtisanListingDraft } from "@/lib/artisan-draft-storage";
import type {
  ArtisanAiInsightsResponse,
  ArtisanInsightCard,
} from "@/schema/artisan-cabinet";
import {
  ARTISAN_AI_ASSISTANT_PROFILE_CONSENT,
  ARTISAN_AI_ASSISTANT_PRIVACY_SUMMARY,
  ARTISAN_AI_INSIGHTS_CONSENT,
  ARTISAN_AI_INSIGHTS_PRIVACY,
} from "./artisan-ai-disclosure";

type Props = {
  refreshKey: string;
  profileDescription?: string;
  onSessionExpired: () => void;
};

type WidgetTab = "insights" | "chat";

const DIALOG_ID = "artisan-ai-widget-dialog";
const INSIGHTS_TAB_ID = "artisan-ai-widget-tab-insights";
const INSIGHTS_PANEL_ID = "artisan-ai-widget-panel-insights";
const CHAT_TAB_ID = "artisan-ai-widget-tab-chat";
const CHAT_PANEL_ID = "artisan-ai-widget-panel-chat";
const CHAT_INPUT_ID = "artisan-ai-widget-chat-input";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const QUICK_PROMPTS = [
  "Як покращити профіль?",
  "Поради щодо цін і описів",
  "Як отримати більше звернень?",
] as const;

const PRIORITY_LABELS: Record<ArtisanInsightCard["priority"], string> = {
  high: "Високий пріоритет",
  medium: "Середній",
  low: "Ідея",
};

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (el) =>
      el.getAttribute("aria-hidden") !== "true" &&
      el.getClientRects().length > 0,
  );
}

function buildProfileFields(description: string): ArtisanListingDraft {
  return {
    type: "product",
    categorySlug: "",
    serviceFormats: [],
    duration: "",
    title: "",
    description,
    priceUah: "",
    priceVariants: [],
    serviceParticipation: [],
    minParticipants: "",
    maxParticipants: "",
    priceUnit: "",
  };
}

function toErrorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

export function ArtisanAiWidget({
  refreshKey,
  profileDescription = "",
  onSessionExpired,
}: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<WidgetTab>("insights");
  const [insights, setInsights] = useState<ArtisanAiInsightsResponse | null>(
    null,
  );
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [insightsError, setInsightsError] = useState("");
  const [insightsConsent, setInsightsConsent] = useState(false);
  const [chatConsent, setChatConsent] = useState(false);
  const [chatMessages, setChatMessages] = useState<ArtisanAssistantMessage[]>(
    [],
  );
  const [chatDraft, setChatDraft] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");

  const panelRef = useRef<HTMLDivElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);
  const chatControllerRef = useRef<AbortController | null>(null);
  const onSessionExpiredRef = useRef(onSessionExpired);
  onSessionExpiredRef.current = onSessionExpired;
  const profileDescriptionRef = useRef(profileDescription);
  profileDescriptionRef.current = profileDescription;

  // Background refresh: fetched on mount and whenever the cabinet snapshot
  // (refreshKey) changes. Debounced so rapid cabinet mutations collapse into
  // one request, and cancelled when a newer snapshot supersedes this one.
  // A failure of this background fetch is shown inline when the dialog is
  // opened; it does not expire the whole cabinet, whose profile/listings
  // load has just validated the session. User-initiated generate/chat calls
  // below do expire the session on 401.
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setInsightsLoading(true);
      void (async () => {
        try {
          const result = await fetchArtisanAiInsights();
          if (cancelled) return;
          setInsights(result);
          setInsightsError("");
        } catch (cause) {
          if (cancelled) return;
          setInsightsError(
            toErrorMessage(
              cause,
              "Не вдалося завантажити поради. Спробуйте ще раз.",
            ),
          );
        } finally {
          if (!cancelled) setInsightsLoading(false);
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [refreshKey]);

  // Accessibility: focus trap, Escape to close, restore focus to the launcher.
  useEffect(() => {
    if (!isOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        if (launcherRef.current && document.contains(launcherRef.current)) {
          launcherRef.current.focus();
        }
      }
      return;
    }

    wasOpenRef.current = true;
    const panel = panelRef.current;
    if (!panel) return;

    const initialFocusTimer = setTimeout(() => {
      panel
        .querySelector<HTMLElement>('[data-artisan-ai-widget-close="true"]')
        ?.focus();
    }, 50);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsOpen(false);
        return;
      }
      if (event.key !== "Tab") return;

      const focusables = getFocusableElements(panel);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      clearTimeout(initialFocusTimer);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  // Keep the latest chat message in view inside the transcript only.
  useEffect(() => {
    if (!isOpen || activeTab !== "chat") return;
    const transcript = transcriptRef.current;
    if (transcript) transcript.scrollTop = transcript.scrollHeight;
  }, [chatMessages, isOpen, activeTab]);

  useEffect(
    () => () => {
      chatControllerRef.current?.abort();
    },
    [],
  );

  function handleSessionExpired(cause: unknown): boolean {
    if (cause instanceof ArtisanApiError && cause.status === 401) {
      onSessionExpiredRef.current();
      return true;
    }
    return false;
  }

  async function handleGenerateInsights() {
    if (!insightsConsent || generating || insightsLoading) return;
    if ((insights?.generations_left ?? 0) <= 0) return;
    setGenerating(true);
    setInsightsError("");
    try {
      const result = await generateArtisanAiInsights({ consent: true });
      setInsights(result);
    } catch (cause) {
      if (handleSessionExpired(cause)) return;
      setInsightsError(
        toErrorMessage(
          cause,
          "Не вдалося сформувати поради. Спробуйте ще раз.",
        ),
      );
    } finally {
      setGenerating(false);
    }
  }

  function cancelChat() {
    chatControllerRef.current?.abort();
    chatControllerRef.current = null;
    setChatBusy(false);
  }

  async function sendChat(promptOverride?: string) {
    const text = (promptOverride ?? chatDraft).trim();
    if (!chatConsent || !text || chatBusy) return;

    const controller = new AbortController();
    chatControllerRef.current = controller;
    const nextMessages: ArtisanAssistantMessage[] = [
      ...chatMessages,
      { role: "user" as const, text },
    ].slice(-12);
    setChatMessages(nextMessages);
    setChatDraft("");
    setChatError("");
    setChatBusy(true);

    try {
      const result = await requestArtisanAssistant({
        scope: "profile",
        mode: "chat",
        consent: true,
        fields: buildProfileFields(profileDescriptionRef.current),
        messages: nextMessages,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setChatMessages(
        [
          ...nextMessages,
          { role: "assistant" as const, text: result.reply },
        ].slice(-12),
      );
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (handleSessionExpired(cause)) return;
      setChatError(
        toErrorMessage(cause, "Не вдалося отримати відповідь асистента."),
      );
    } finally {
      if (chatControllerRef.current === controller) {
        chatControllerRef.current = null;
      }
      if (!controller.signal.aborted) setChatBusy(false);
    }
  }

  const run = insights?.run ?? null;
  const adviceCards = run?.advice.cards ?? [];
  const showAdviceCards = insightsConsent && adviceCards.length > 0;
  const generationsLeft = insights?.generations_left ?? 0;
  const generationsLimit = insights?.generations_limit ?? 6;
  const isInsightsLoading = insightsLoading || generating;
  const isStale = insights?.stale === true;
  const metrics = insights?.metrics ?? null;
  const reviewsValue = metrics
    ? `${metrics.reviews.review_count}${
        metrics.reviews.average_rating === null
          ? ""
          : ` · ${metrics.reviews.average_rating}`
      }`
    : "—";

  return (
    <div className="artisan-ai-widget">
      {isOpen ? (
        <div
          ref={panelRef}
          role="dialog"
          id={DIALOG_ID}
          aria-modal="true"
          aria-label="ШІ-радник майстра"
          className="artisan-ai-widget__panel"
        >
          <header className="artisan-ai-widget__header">
            <div className="artisan-ai-widget__title-group">
              <span className="artisan-ai-widget__icon" aria-hidden="true">
                ✨
              </span>
              <div>
                <h2
                  id="artisan-ai-widget-title"
                  className="artisan-ai-widget__title"
                >
                  ШІ-радник майстра
                </h2>
                <span className="artisan-ai-widget__model">
                  DeepSeek V4.1 Flash
                </span>
              </div>
            </div>
            <button
              type="button"
              data-artisan-ai-widget-close="true"
              onClick={() => setIsOpen(false)}
              aria-label="Закрити ШІ-радника"
              className="artisan-ai-widget__close-btn"
            >
              ✕
            </button>
          </header>

          <div
            role="tablist"
            aria-label="ШІ-радник майстра"
            className="artisan-ai-widget__tabs"
          >
            <button
              type="button"
              role="tab"
              id={INSIGHTS_TAB_ID}
              aria-controls={INSIGHTS_PANEL_ID}
              aria-selected={activeTab === "insights"}
              className="artisan-ai-widget__tab"
              onClick={() => setActiveTab("insights")}
            >
              Поради
            </button>
            <button
              type="button"
              role="tab"
              id={CHAT_TAB_ID}
              aria-controls={CHAT_PANEL_ID}
              aria-selected={activeTab === "chat"}
              className="artisan-ai-widget__tab"
              onClick={() => setActiveTab("chat")}
            >
              Чат
            </button>
          </div>

          <div
            role="tabpanel"
            id={INSIGHTS_PANEL_ID}
            aria-labelledby={INSIGHTS_TAB_ID}
            className="artisan-ai-widget__tab-panel"
            hidden={activeTab !== "insights"}
          >
            <dl
              className="artisan-ai-widget__metrics"
              aria-label="Показники кабінету"
            >
              <div className="artisan-ai-widget__metric">
                <dt>Позицій на вітрині</dt>
                <dd>{metrics ? metrics.listings.approved_public : "—"}</dd>
              </div>
              <div className="artisan-ai-widget__metric">
                <dt>Без фото</dt>
                <dd>
                  {metrics ? metrics.listings.approved_without_media : "—"}
                </dd>
              </div>
              <div className="artisan-ai-widget__metric">
                <dt>Звернень за 30 дн.</dt>
                <dd>{metrics ? metrics.inquiries_30d.new_threads : "—"}</dd>
              </div>
              <div className="artisan-ai-widget__metric">
                <dt>Відгуки</dt>
                <dd>{reviewsValue}</dd>
              </div>
            </dl>

            {isStale ? (
              <p className="artisan-ai-widget__stale-banner" role="status">
                Дані кабінету оновилися — можна оновити поради.
              </p>
            ) : null}

            <p className="artisan-ai-widget__privacy">
              {ARTISAN_AI_INSIGHTS_PRIVACY}
            </p>

            <label className="artisan-ai-widget__consent">
              <input
                type="checkbox"
                checked={insightsConsent}
                onChange={(event) => setInsightsConsent(event.target.checked)}
              />
              <span>{ARTISAN_AI_INSIGHTS_CONSENT}</span>
            </label>

            {insightsError ? (
              <p className="artisan-ai-widget__error" role="alert">
                {insightsError}
              </p>
            ) : null}

            <div className="artisan-ai-widget__actions">
              <button
                type="button"
                className="button button--primary artisan-ai-widget__generate-btn"
                disabled={
                  !insightsConsent || isInsightsLoading || generationsLeft <= 0
                }
                aria-busy={generating || undefined}
                onClick={() => void handleGenerateInsights()}
              >
                {generating
                  ? "Формуємо поради…"
                  : run === null
                    ? "Отримати поради"
                    : "Оновити поради"}
              </button>
              <p className="artisan-ai-widget__counter">
                {`Залишилось оновлень сьогодні: ${generationsLeft} із ${generationsLimit}`}
              </p>
            </div>

            {showAdviceCards && run ? (
              <>
                <p className="artisan-ai-widget__summary">
                  {run.advice.summary}
                </p>
                <div className="artisan-ai-widget__cards">
                  {adviceCards.map((card, index) => (
                    <article
                      className="artisan-ai-widget__card"
                      key={`${card.title}-${index}`}
                    >
                      <div className="artisan-ai-widget__card-meta">
                        <span
                          className={`artisan-ai-widget__priority artisan-ai-widget__priority--${card.priority}`}
                        >
                          {PRIORITY_LABELS[card.priority]}
                        </span>
                        <span className="artisan-ai-widget__metric-pill">
                          {card.metric_label}
                        </span>
                      </div>
                      <h4 className="artisan-ai-widget__card-title">
                        {card.title}
                      </h4>
                      <p className="artisan-ai-widget__card-text">{card.why}</p>
                      <p className="artisan-ai-widget__card-text">
                        <strong>Дія:</strong> {card.action}
                      </p>
                    </article>
                  ))}
                </div>
                <p className="artisan-ai-widget__footer-note">
                  Поради базуються на ваших показниках кабінету й мають
                  рекомендаційний характер.
                </p>
              </>
            ) : insightsConsent ? (
              <p className="artisan-ai-widget__hint">
                Натисніть кнопку, щоб сформувати поради за показниками кабінету.
              </p>
            ) : (
              <p className="artisan-ai-widget__hint">
                Увімкніть згоду, щоб отримати поради.
              </p>
            )}
          </div>

          <div
            role="tabpanel"
            id={CHAT_PANEL_ID}
            aria-labelledby={CHAT_TAB_ID}
            className="artisan-ai-widget__tab-panel"
            hidden={activeTab !== "chat"}
          >
            <p className="artisan-ai-widget__privacy">
              {ARTISAN_AI_ASSISTANT_PRIVACY_SUMMARY}
            </p>

            <label className="artisan-ai-widget__consent">
              <input
                type="checkbox"
                checked={chatConsent}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setChatConsent(checked);
                  if (!checked) {
                    cancelChat();
                    setChatMessages([]);
                    setChatDraft("");
                    setChatError("");
                  }
                }}
              />
              <span>{ARTISAN_AI_ASSISTANT_PROFILE_CONSENT}</span>
            </label>

            <div
              className="artisan-ai-widget__chips"
              role="group"
              aria-label="Швидкі запитання"
            >
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="artisan-ai-widget__chip"
                  disabled={!chatConsent || chatBusy}
                  onClick={() => void sendChat(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>

            <div
              ref={transcriptRef}
              className="artisan-ai-widget__transcript"
              aria-live="polite"
              aria-label="Діалог із ШІ-радником"
            >
              {chatMessages.length === 0 ? (
                <p className="artisan-ai-widget__hint">
                  Поставте запитання про профіль, ціни чи описи — або оберіть
                  швидке запитання вище.
                </p>
              ) : (
                chatMessages.map((message, index) => (
                  <div
                    key={`${index}-${message.role}`}
                    className={`artisan-ai-widget__message artisan-ai-widget__message--${message.role}`}
                  >
                    <strong className="artisan-ai-widget__message-author">
                      {message.role === "user" ? "Ви" : "ШІ-радник"}
                    </strong>
                    <p className="artisan-ai-widget__message-text">
                      {message.text}
                    </p>
                  </div>
                ))
              )}
            </div>

            {chatError ? (
              <p className="artisan-ai-widget__error" role="alert">
                {chatError}
              </p>
            ) : null}

            <div className="artisan-ai-widget__chat-form">
              <label
                htmlFor={CHAT_INPUT_ID}
                className="artisan-ai-widget__chat-label"
              >
                Ваше запитання
              </label>
              <textarea
                id={CHAT_INPUT_ID}
                className="artisan-ai-widget__chat-input"
                rows={3}
                maxLength={1500}
                value={chatDraft}
                disabled={chatBusy}
                onChange={(event) => setChatDraft(event.target.value)}
              />
              <button
                type="button"
                className="button button--primary artisan-ai-widget__send-btn"
                disabled={!chatConsent || chatBusy || !chatDraft.trim()}
                aria-busy={chatBusy || undefined}
                onClick={() => void sendChat()}
              >
                {chatBusy ? "Асистент відповідає…" : "Надіслати"}
              </button>
              {chatBusy ? (
                <button
                  type="button"
                  className="button button--quiet artisan-ai-widget__cancel-btn"
                  onClick={cancelChat}
                >
                  Зупинити
                </button>
              ) : null}
            </div>

            <p className="artisan-ai-widget__hint">
              Відповіді мають рекомендаційний характер. Зміни до профілю вносите
              ви.
            </p>
          </div>
        </div>
      ) : null}

      <button
        ref={launcherRef}
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-controls={DIALOG_ID}
        className={`artisan-ai-widget__launcher ${
          isOpen ? "artisan-ai-widget__launcher--open" : ""
        }`}
      >
        <span className="artisan-ai-widget__launcher-icon" aria-hidden="true">
          ✨
        </span>
        <span className="artisan-ai-widget__launcher-label">ШІ-радник</span>
        {isStale ? (
          <span className="artisan-ai-widget__badge">Є нові поради</span>
        ) : null}
      </button>
    </div>
  );
}
