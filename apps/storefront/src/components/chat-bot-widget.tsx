"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FAQ_TOPICS, type FaqTopic } from "@/data/faq-assistant-data";
import { formatHryvnia } from "@/formatters";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (el) =>
      el.getAttribute("aria-hidden") !== "true" &&
      el.getClientRects().length > 0,
  );
}

type AiSuggestion = {
  id: string;
  title: string;
  category_slug: string;
  listing_type: "product" | "service";
  price_uah: number | null;
};

type Message = {
  id: string;
  sender: "bot" | "user";
  text: string;
  link?:
    | {
        href: string;
        label: string;
      }
    | undefined;
  suggestions?: AiSuggestion[] | undefined;
};

const AI_STARTER_QUESTIONS = [
  "Як замовити в бета-версії?",
  "Як зв’язатися з майстром?",
  "Як перевірити статус звернення?",
  "Які послуги є в каталозі?",
] as const;

const AI_UNAVAILABLE_TEXT =
  "ШІ-помічник зараз недоступний. Спробуйте ще раз трохи згодом або скористайтеся демо-довідкою нижче.";

function toAiSuggestions(value: unknown): AiSuggestion[] {
  if (!Array.isArray(value)) return [];

  const suggestions: AiSuggestion[] = [];
  for (const item of value) {
    if (suggestions.length >= 3) break;
    if (!item || typeof item !== "object") continue;

    const { id, title, category_slug, listing_type, price_uah } = item as {
      id?: unknown;
      title?: unknown;
      category_slug?: unknown;
      listing_type?: unknown;
      price_uah?: unknown;
    };
    if (
      typeof id !== "string" ||
      id === "" ||
      typeof title !== "string" ||
      title === "" ||
      typeof category_slug !== "string" ||
      category_slug === ""
    ) {
      continue;
    }

    suggestions.push({
      id,
      title,
      category_slug,
      listing_type: listing_type === "product" ? "product" : "service",
      price_uah: typeof price_uah === "number" ? price_uah : null,
    });
  }
  return suggestions;
}

export function ChatBotWidget({ aiEnabled = false }: { aiEnabled?: boolean }) {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const welcomeText = aiEnabled
    ? "Вітаємо на ЛАЙФ! Я — ШІ-помічник маркетплейсу. Допоможу підібрати вироби чи послуги в каталозі та відповім на запитання про платформу."
    : "Вітаємо на вітрині ЛАЙФ! Я — помічник демонстраційного режиму. Оберіть тему нижче, щоб швидко дізнатися про платформу, каталог чи майстрів:";
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      sender: "bot",
      text: welcomeText,
    },
  ]);
  const [aiInput, setAiInput] = useState("");
  const [aiWebsite, setAiWebsite] = useState("");
  const [isSendingAi, setIsSendingAi] = useState(false);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messagesBodyRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  // Auto-scroll only the panel's message area (never the page behind it),
  // respecting the user's prefers-reduced-motion preference.
  useEffect(() => {
    const body = messagesBodyRef.current;
    if (!isOpen || !body) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    body.scrollTo({
      top: body.scrollHeight,
      behavior: prefersReduced ? "auto" : "smooth",
    });
  }, [messages, isOpen]);

  // Accessibility: Focus management & Escape key handling
  useEffect(() => {
    if (!isOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        if (openerRef.current && document.contains(openerRef.current)) {
          openerRef.current.focus();
        }
      }
      return;
    }

    wasOpenRef.current = true;
    const panel = panelRef.current;
    if (!panel) return;

    // Set initial focus to close button
    const initialFocusTimer = setTimeout(() => {
      const closeBtn = panel.querySelector<HTMLElement>(
        '[data-chatbot-close="true"]',
      );
      closeBtn?.focus();
    }, 50);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsOpen(false);
        return;
      }

      if (e.key !== "Tab") return;

      const focusables = getFocusableElements(panel);
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      clearTimeout(initialFocusTimer);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const handleSelectTopic = (topic: FaqTopic) => {
    const userMsg: Message = {
      id: `user-${Date.now()}`,
      sender: "user",
      text: topic.question,
    };

    const botMsg: Message = {
      id: `bot-${Date.now() + 1}`,
      sender: "bot",
      text: topic.answer,
      link: topic.link,
    };

    setMessages((prev) => [...prev, userMsg, botMsg]);
  };

  const handleReset = () => {
    setAiInput("");
    setAiWebsite("");
    setMessages([
      {
        id: "welcome-reset",
        sender: "bot",
        text: "Діалог оновлено. Оберіть тему, яка вас цікавить:",
      },
    ]);
  };

  const sendAiMessage = async (rawMessage: string) => {
    const message = rawMessage.trim();
    if (!message || isSendingAi) return;

    const history = messages
      .filter((msg) => msg.id !== "welcome" && msg.id !== "welcome-reset")
      .slice(-4)
      .map((msg) => ({
        role:
          msg.sender === "user" ? ("user" as const) : ("assistant" as const),
        text: msg.text.trim().slice(0, 500),
      }))
      .filter((entry) => entry.text.length > 0);

    const userMsg: Message = {
      id: `user-${Date.now()}`,
      sender: "user",
      text: message,
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsSendingAi(true);

    try {
      const response = await fetch("/showcase/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history, website: aiWebsite }),
      });
      const data = (await response.json().catch(() => null)) as {
        reply?: unknown;
        suggestions?: unknown;
      } | null;
      if (
        !response.ok ||
        !data ||
        typeof data.reply !== "string" ||
        data.reply.trim() === ""
      ) {
        throw new Error("ai_unavailable");
      }

      const botMsg: Message = {
        id: `bot-${Date.now() + 1}`,
        sender: "bot",
        text: data.reply,
        suggestions: toAiSuggestions(data.suggestions),
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch {
      const botMsg: Message = {
        id: `bot-${Date.now() + 1}`,
        sender: "bot",
        text: AI_UNAVAILABLE_TEXT,
      };
      setMessages((prev) => [...prev, botMsg]);
    } finally {
      setIsSendingAi(false);
    }
  };

  const submitAiInput = () => {
    const message = aiInput;
    setAiInput("");
    void sendAiMessage(message);
  };

  const handleAiSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitAiInput();
  };

  // Do not render floating chatbot on checkout funnel or internal pages to avoid CTA overlap
  if (
    pathname?.startsWith("/checkout") ||
    pathname?.startsWith("/moderation") ||
    pathname === "/demo/artisan" ||
    pathname?.startsWith("/demo/artisan/") ||
    pathname === "/artisan" ||
    pathname?.startsWith("/artisan/") ||
    pathname?.startsWith("/vendor")
  ) {
    return null;
  }

  return (
    <aside aria-label="Помічник сайту" className="chatbot-root">
      {/* Popover dialog */}
      {isOpen && (
        <div
          ref={panelRef}
          role="dialog"
          id="faq-assistant-dialog"
          aria-modal="true"
          aria-labelledby="faq-assistant-title"
          className="chatbot-panel"
        >
          {/* Header */}
          <header className="chatbot-panel__header">
            <div className="chatbot-panel__title-group">
              <span className="chatbot-panel__icon" aria-hidden="true">
                💬
              </span>
              <div>
                <h2 id="faq-assistant-title" className="chatbot-panel__title">
                  Помічник вітрини
                </h2>
                <span className="chatbot-panel__badge">
                  {aiEnabled ? "ШІ-помічник · Бета" : "Демо-довідка"}
                </span>
              </div>
            </div>
            <button
              type="button"
              data-chatbot-close="true"
              onClick={() => setIsOpen(false)}
              aria-label="Закрити помічника"
              className="chatbot-panel__close-btn"
            >
              ✕
            </button>
          </header>

          {aiEnabled && (
            <p className="chatbot-ai-disclaimer">
              Бета: ШІ-помічник працює на відкритих моделях і може помилятися —
              перевіряйте ціну та умови на сторінці позиції. Контакти тут не
              надаються. Провайдер моделі може зберігати запитання й навчати на
              них ШІ, тому не пишіть сюди особисті дані.
            </p>
          )}

          {/* Messages body */}
          <div
            ref={messagesBodyRef}
            className="chatbot-panel__body"
            aria-live="polite"
            aria-atomic="false"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`chatbot-msg chatbot-msg--${msg.sender}`}
              >
                <div className="chatbot-msg__bubble">
                  <p
                    className={`chatbot-msg__text${
                      aiEnabled && msg.sender === "bot"
                        ? " chatbot-ai-reply"
                        : ""
                    }`}
                  >
                    {msg.text}
                  </p>
                  {msg.link && (
                    <div className="chatbot-msg__action">
                      <Link
                        href={msg.link.href}
                        onClick={() => setIsOpen(false)}
                        className="chatbot-msg__link"
                      >
                        {msg.link.label}
                      </Link>
                    </div>
                  )}
                  {msg.suggestions && msg.suggestions.length > 0 && (
                    <div className="chatbot-ai-suggestions">
                      {msg.suggestions.map((suggestion) => (
                        <Link
                          key={suggestion.id}
                          href={`/catalog/${suggestion.category_slug}/${suggestion.id}`}
                          onClick={() => setIsOpen(false)}
                          className="chatbot-ai-suggestion"
                        >
                          <span className="chatbot-ai-suggestion__title">
                            {suggestion.title}
                          </span>
                          {suggestion.price_uah !== null && (
                            <span className="chatbot-ai-suggestion__price">
                              <data value={suggestion.price_uah}>
                                {formatHryvnia(suggestion.price_uah)}
                              </data>
                            </span>
                          )}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>

          {aiEnabled && (
            <div
              className="chatbot-ai-starters"
              aria-label="Поширені запитання ШІ-помічнику"
            >
              {AI_STARTER_QUESTIONS.map((question) => (
                <button
                  key={question}
                  type="button"
                  disabled={isSendingAi}
                  onClick={() => void sendAiMessage(question)}
                  className="chatbot-pill-btn chatbot-ai-starter-chip"
                >
                  {question}
                </button>
              ))}
            </div>
          )}

          {aiEnabled && (
            <form className="chatbot-ai-form" onSubmit={handleAiSubmit}>
              <input
                type="text"
                name="website"
                value={aiWebsite}
                onChange={(event) => setAiWebsite(event.target.value)}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                className="chatbot-ai-honeypot"
              />
              <textarea
                id="chatbot-ai-input"
                name="message"
                className="chatbot-ai-form__input"
                value={aiInput}
                onChange={(event) => setAiInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    submitAiInput();
                  }
                }}
                maxLength={500}
                rows={2}
                placeholder="Напишіть запитання…"
                aria-label="Запитання ШІ-помічнику"
              />
              <button
                type="submit"
                className="chatbot-ai-form__submit"
                disabled={isSendingAi || aiInput.trim() === ""}
              >
                {isSendingAi ? "Шукаємо відповідь…" : "Надіслати"}
              </button>
            </form>
          )}

          {/* Quick FAQ Pills — demo mode only; the AI mode already shows
              its starter questions above the input (one suggestion set). */}
          {!aiEnabled ? (
            <div className="chatbot-panel__pills">
              <span className="chatbot-panel__pills-label">Часті питання:</span>
              <div className="chatbot-panel__pills-list">
                {FAQ_TOPICS.map((topic) => (
                  <button
                    key={topic.id}
                    type="button"
                    onClick={() => handleSelectTopic(topic)}
                    className="chatbot-pill-btn"
                  >
                    {topic.question}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Footer */}
          <footer className="chatbot-panel__footer">
            <button
              type="button"
              onClick={handleReset}
              className="chatbot-panel__reset-btn"
            >
              🔄 Очистити діалог
            </button>
            <span className="chatbot-panel__disclaimer">
              {aiEnabled ? "ШІ-помічник · Бета" : "Демо-довідка"}
            </span>
          </footer>
        </div>
      )}

      {/* Floating Action Button (FAB) */}
      <button
        ref={openerRef}
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-controls="faq-assistant-dialog"
        aria-label={
          isOpen ? "Закрити помічника вітрини" : "Відкрити помічника вітрини"
        }
        className={`chatbot-fab ${isOpen ? "chatbot-fab--open" : ""}`}
      >
        <span className="chatbot-fab__icon" aria-hidden="true">
          {isOpen ? "✕" : "💬"}
        </span>
        <span className="chatbot-fab__label">Довідка</span>
      </button>
    </aside>
  );
}
