"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ArtisanListingDraft } from "@/lib/artisan-draft-storage";
import { isArtisanCategorySlug } from "@/schema/artisan-cabinet";
import {
  requestArtisanAssistant,
  type ArtisanAssistantMessage,
  type ArtisanAssistantSuggestion,
} from "@/lib/artisan-api";
import {
  ARTISAN_AI_ASSISTANT_LISTING_CONSENT,
  ARTISAN_AI_ASSISTANT_PROFILE_CONSENT,
  ARTISAN_AI_ASSISTANT_PRIVACY,
  ARTISAN_AI_ASSISTANT_PRIVACY_SUMMARY,
} from "./artisan-ai-disclosure";

type Props = {
  fields: ArtisanListingDraft;
  enabled: boolean;
  scope?: "listing" | "profile";
  focus?: string | undefined;
  onAccept: (field: string, value: string) => void;
};

type AssistantRetryAttempt = {
  prompt?: string;
  messages: ArtisanAssistantMessage[];
  focus?: string;
};

export function jumpToArtisanAssistant(scope: "listing" | "profile") {
  const assistant = document.getElementById(`artisan-ai-assistant-${scope}`);
  if (!assistant) return;

  assistant.focus({ preventScroll: true });
  assistant.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
    block: "start",
  });
}

const FIELD_LABELS: Record<string, string> = {
  title: "Назва",
  description: "Опис",
  categorySlug: "Категорія",
  duration: "Тривалість",
  priceUah: "Ціна",
};

function labelForField(field: string) {
  const variant = /^priceVariants\.(\d+)\.(label|description|priceUah)$/.exec(
    field,
  );
  if (!variant) return FIELD_LABELS[field] ?? "Поле картки";
  const part = { label: "назва", description: "опис", priceUah: "ціна" }[
    variant[2] as "label" | "description" | "priceUah"
  ];
  return `Варіант ${Number(variant[1]) + 1}, ${part}`;
}

function setSuggestedValue(
  fields: ArtisanListingDraft,
  suggestion: Pick<ArtisanAssistantSuggestion, "field" | "value">,
): ArtisanListingDraft | null {
  const { field, value } = suggestion;
  const copy = structuredClone(fields);
  if (field === "title" && value.length <= 160)
    return { ...copy, title: value };
  if (field === "description" && value.length <= 5000)
    return { ...copy, description: value };
  if (field === "categorySlug" && isArtisanCategorySlug(value))
    return {
      ...copy,
      categorySlug: value as ArtisanListingDraft["categorySlug"],
    };
  if (field === "duration" && value.length <= 80)
    return { ...copy, duration: value };
  if (
    field === "priceUah" &&
    /^\d{1,6}$/.test(value) &&
    Number(value) <= 100_000
  )
    return { ...copy, priceUah: value };
  const match = /^priceVariants\.(\d+)\.(label|description|priceUah)$/.exec(
    field,
  );
  if (!match) return null;
  const index = Number(match[1]);
  const key = match[2] as "label" | "description" | "priceUah";
  const variant = copy.priceVariants[index];
  const limit = key === "label" ? 60 : key === "description" ? 500 : 6;
  if (!variant || value.length > limit) return null;
  if (
    key === "priceUah" &&
    (!/^\d{1,6}$/.test(value) || Number(value) > 100_000)
  )
    return null;
  copy.priceVariants[index] = { ...variant, [key]: value };
  return copy;
}

export function applyAssistantSuggestion(
  fields: ArtisanListingDraft,
  suggestion: Pick<ArtisanAssistantSuggestion, "field" | "value">,
) {
  return setSuggestedValue(fields, suggestion);
}

export function ArtisanAiAssistant({
  fields,
  enabled,
  scope = "listing",
  focus,
  onAccept,
}: Props) {
  const [consent, setConsent] = useState(false);
  const [proactive, setProactive] = useState(false);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<ArtisanAssistantMessage[]>([]);
  const [suggestions, setSuggestions] = useState<ArtisanAssistantSuggestion[]>(
    [],
  );
  const [reply, setReply] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"chat" | "review" | null>(null);
  const [stale, setStale] = useState(false);
  const [accepted, setAccepted] = useState<string[]>([]);
  const [retryMode, setRetryMode] = useState<"chat" | "review">("review");
  const controller = useRef<AbortController | null>(null);
  const retryAttempt = useRef<AssistantRetryAttempt | null>(null);
  const reviewedSnapshot = useRef<string | null>(null);
  const preserveSuggestionsForSnapshot = useRef<string | null>(null);
  const snapshot = useMemo(() => JSON.stringify(fields), [fields]);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const hasContent = Boolean(
    fields.title.trim() ||
    fields.description.trim() ||
    fields.priceVariants.some(
      (item) => item.label.trim() || item.description.trim(),
    ),
  );

  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    if (!enabled || !consent || !proactive || busy || !hasContent) return;
    if (reviewedSnapshot.current === snapshot) return;
    const timer = window.setTimeout(() => void run("review"), 1200);
    return () => window.clearTimeout(timer);
    // snapshot tracks every field without triggering on unrelated renders.
  }, [enabled, consent, proactive, busy, snapshot, hasContent]);

  useEffect(() => {
    if (preserveSuggestionsForSnapshot.current === snapshot) {
      preserveSuggestionsForSnapshot.current = null;
      return;
    }
    if (!suggestions.length && !reply) return;
    setStale(Boolean(suggestions.length));
    setSuggestions([]);
    setReply("");
    setAccepted([]);
    reviewedSnapshot.current = null;
  }, [snapshot]);

  async function run(
    mode: "chat" | "review",
    promptOverride?: string,
    isRetry = false,
  ) {
    if (!enabled || !consent || busy || controller.current) return;
    const previousAttempt = isRetry ? retryAttempt.current : null;
    const prompt =
      previousAttempt?.prompt ?? (promptOverride ?? question).trim();
    if (mode === "chat" && !prompt) return;
    const requestMessages = previousAttempt?.messages ?? messages;
    const nextMessages: ArtisanAssistantMessage[] = previousAttempt
      ? requestMessages
      : mode === "chat"
        ? [...requestMessages, { role: "user" as const, text: prompt }].slice(
            -12,
          )
        : requestMessages;
    // Keep the original user message for retries, but retry against the latest
    // card fields so a manual correction is not overwritten by a stale snapshot.
    const requestFields = fields;
    const reviewFocus =
      previousAttempt?.focus ?? (scope === "profile" ? "description" : focus);
    const current = new AbortController();
    controller.current = current;
    const submittedSnapshot = JSON.stringify(requestFields);
    retryAttempt.current = {
      ...(mode === "chat" ? { prompt } : {}),
      messages: nextMessages,
      ...(mode === "review" && reviewFocus ? { focus: reviewFocus } : {}),
    };
    reviewedSnapshot.current = submittedSnapshot;
    setRetryMode(mode);
    setBusy(mode);
    setError("");
    setStale(false);
    setAccepted([]);
    setReply("");
    setSuggestions([]);
    try {
      const result = await requestArtisanAssistant({
        mode,
        scope,
        messages: nextMessages,
        fields: requestFields,
        consent: true,
        ...(mode === "review" && reviewFocus ? { focus: reviewFocus } : {}),
        signal: current.signal,
      });
      if (current.signal.aborted) return;
      if (submittedSnapshot !== snapshotRef.current) {
        setStale(true);
        setSuggestions([]);
        reviewedSnapshot.current = null;
      } else {
        setReply(result.reply);
        retryAttempt.current = null;
        setSuggestions(
          result.suggestions.filter((suggestion) =>
            scope === "profile"
              ? suggestion.field === "description" &&
                suggestion.value.length <= 1000
              : setSuggestedValue(requestFields, suggestion) !== null,
          ),
        );
        if (mode === "chat") {
          const transcript: ArtisanAssistantMessage[] = [
            ...nextMessages,
            { role: "assistant", text: result.reply },
          ];
          setMessages(transcript.slice(-12));
          setQuestion("");
        }
      }
    } catch (cause) {
      if (!current.signal.aborted) {
        setError(
          cause instanceof Error
            ? cause.message
            : "Не вдалося отримати відповідь.",
        );
      }
    } finally {
      if (controller.current === current) controller.current = null;
      if (!current.signal.aborted) setBusy(null);
    }
  }

  function cancel() {
    controller.current?.abort();
    controller.current = null;
    retryAttempt.current = null;
    setBusy(null);
  }

  if (!enabled) return null;

  return (
    <section
      id={`artisan-ai-assistant-${scope}`}
      className="artisan-assistant"
      aria-labelledby={`artisan-assistant-title-${scope}`}
      tabIndex={-1}
    >
      <div className="artisan-assistant__heading">
        <div>
          <p className="artisan-cabinet__eyebrow">Допомога зі сторінкою</p>
          <h3 id={`artisan-assistant-title-${scope}`}>
            {scope === "profile"
              ? "Помічник для опису майстерні"
              : "AI-асистент майстра"}
          </h3>
        </div>
        <span className="artisan-assistant__model">
          Основна модель · DeepSeek V4.1 Flash
        </span>
      </div>
      <p className="artisan-assistant__privacy-summary">
        {ARTISAN_AI_ASSISTANT_PRIVACY_SUMMARY}
      </p>
      <details className="artisan-assistant__privacy-details">
        <summary>Докладно про дані та провайдерів</summary>
        <p className="artisan-assistant__privacy">
          {ARTISAN_AI_ASSISTANT_PRIVACY}
        </p>
      </details>
      <label className="artisan-assistant__toggle">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => {
            setConsent(event.target.checked);
            if (!event.target.checked) {
              cancel();
              setMessages([]);
              setSuggestions([]);
              setReply("");
              setError("");
              setStale(false);
              setAccepted([]);
              setProactive(false);
              retryAttempt.current = null;
              reviewedSnapshot.current = null;
            }
          }}
        />
        <span>
          {scope === "profile"
            ? ARTISAN_AI_ASSISTANT_PROFILE_CONSENT
            : ARTISAN_AI_ASSISTANT_LISTING_CONSENT}
        </span>
      </label>
      {consent ? (
        <>
          <label className="artisan-assistant__toggle">
            <input
              type="checkbox"
              checked={proactive}
              onChange={(event) => setProactive(event.target.checked)}
            />
            <span>Пропонувати перевірку після паузи у введенні</span>
          </label>
          <div className="artisan-assistant__conversation" aria-live="polite">
            {messages.map((message, index) => (
              <p
                className={`artisan-assistant__message artisan-assistant__message--${message.role}`}
                key={`${index}-${message.role}`}
              >
                <strong>{message.role === "user" ? "Ви" : "Асистент"}</strong>{" "}
                {message.text}
              </p>
            ))}
            {reply && (retryMode === "review" || !messages.length) ? (
              <p className="artisan-assistant__reply">{reply}</p>
            ) : null}
          </div>
          <label
            className="artisan-cabinet__label"
            htmlFor={`artisan-assistant-question-${scope}`}
          >
            Що потрібно підготувати?
          </label>
          <textarea
            id={`artisan-assistant-question-${scope}`}
            className="artisan-cabinet__control"
            rows={3}
            maxLength={1500}
            value={question}
            onChange={(event) => {
              setQuestion(event.target.value);
              if (error && retryAttempt.current?.prompt !== undefined) {
                retryAttempt.current = null;
                setError("");
              }
            }}
            disabled={busy !== null}
          />
          <div className="artisan-assistant__actions">
            <button
              type="button"
              className="button button--secondary"
              onClick={() =>
                void run(
                  "chat",
                  scope === "profile"
                    ? "Постав мені кілька коротких запитань, щоб створити точний опис моєї майстерні. Питай по одному."
                    : "Постав мені кілька коротких запитань, щоб підготувати назву й опис цієї позиції. Питай по одному.",
                )
              }
              disabled={busy !== null}
            >
              Почати з питань
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => void run("chat")}
              disabled={busy !== null || !question.trim()}
            >
              {busy === "chat"
                ? "Асистент відповідає…"
                : "Запитати й отримати варіанти"}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => void run("review")}
              disabled={busy !== null}
            >
              {busy === "review" ? "Перевіряємо…" : "Перевірити заповнені поля"}
            </button>
            {busy ? (
              <button
                type="button"
                className="button button--quiet"
                onClick={cancel}
              >
                Зупинити
              </button>
            ) : null}
          </div>
          {stale ? (
            <p className="notice notice--warning" role="status">
              Картку змінено. Попередні пропозиції приховано. За потреби
              перевірте оновлені поля ще раз.
            </p>
          ) : null}
          {error ? (
            <p className="artisan-cabinet__field-error" role="alert">
              {error}{" "}
              <button
                type="button"
                className="button button--quiet"
                onClick={() => void run(retryMode, undefined, true)}
              >
                Спробувати ще раз
              </button>
            </p>
          ) : null}
          {suggestions.length ? (
            <div className="artisan-assistant__suggestions">
              <h4>Пропозиції. Перевірте й прийміть потрібні</h4>
              {suggestions.map((suggestion) => {
                const key = `${suggestion.field}:${suggestion.value}`;
                return (
                  <article className="artisan-assistant__suggestion" key={key}>
                    <div>
                      <strong>{labelForField(suggestion.field)}</strong>
                      <p>{suggestion.reason}</p>
                      <p className="artisan-assistant__value">
                        {suggestion.value}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="button button--secondary button--sm"
                      disabled={stale || accepted.includes(key)}
                      onClick={() => {
                        const next =
                          scope === "profile"
                            ? suggestion.field === "description" &&
                              suggestion.value.length <= 1000
                              ? { ...fields, description: suggestion.value }
                              : null
                            : setSuggestedValue(fields, suggestion);
                        if (!next) return;
                        reviewedSnapshot.current = JSON.stringify(next);
                        preserveSuggestionsForSnapshot.current =
                          JSON.stringify(next);
                        onAccept(suggestion.field, suggestion.value);
                        setAccepted((current) => [...current, key]);
                      }}
                    >
                      {accepted.includes(key) ? "Застосовано" : "Застосувати"}
                    </button>
                  </article>
                );
              })}
            </div>
          ) : null}
          <p className="artisan-assistant__hint">
            Поради не зберігаються автоматично і не надсилаються на модерацію.
          </p>
        </>
      ) : (
        <p className="artisan-assistant__hint">
          Увімкніть згоду, щоб поставити запитання або отримати пропозиції.
        </p>
      )}
    </section>
  );
}
