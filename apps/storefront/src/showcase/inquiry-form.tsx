"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { normalizeBuyerContact } from "@life/types";
import { formatHryvnia } from "@/formatters";
import {
  findUniqueVariantIndex,
  isInquiryQuote,
  lowestPricedVariantIndex,
  type InquiryQuote as Quote,
} from "./buyer-state";
type Variant = Readonly<{
  label: string;
  price_uah: number;
  description?: string | null | undefined;
}>;
type Status =
  "idle" | "sending" | "sent" | "invalid" | "limited" | "failed" | "changed";

const errorMessages: Partial<Record<Status, string>> = {
  invalid: "Перевірте ім’я, обраний контакт, повідомлення та обов’язкові поля.",
  limited: "Забагато запитів. Спробуйте ще раз за 15 хвилин.",
  failed:
    "Не вдалося надіслати запит. Перевірте з’єднання та спробуйте ще раз.",
};

const replyChannels = [
  {
    value: "email",
    label: "Електронна пошта",
    inputLabel: "Електронна пошта для відповіді",
    placeholder: "name@example.com",
    hint: "Вкажіть адресу електронної пошти.",
    invalid: "Введіть коректну адресу електронної пошти.",
    type: "email",
    autoComplete: "email",
    inputMode: "email",
  },
  {
    value: "phone",
    label: "Телефон",
    inputLabel: "Номер телефону для відповіді",
    placeholder: "+380 50 123 45 67 або 050 123 45 67",
    hint: "Вкажіть міжнародний номер із +кодом країни або український номер у форматі 0…",
    invalid:
      "Введіть міжнародний номер із +кодом країни або український номер у форматі 0…",
    type: "tel",
    autoComplete: "tel",
    inputMode: "tel",
  },
  {
    value: "telegram",
    label: "Telegram",
    inputLabel: "Telegram для відповіді",
    placeholder: "@username або t.me/username",
    hint: "Вкажіть username, @username або посилання t.me/username.",
    invalid:
      "Введіть username Telegram, @username або посилання t.me/username.",
    type: "text",
    autoComplete: "username",
    inputMode: "text",
  },
  {
    value: "viber",
    label: "Viber",
    inputLabel: "Номер телефону для Viber",
    placeholder: "+380 50 123 45 67 або 050 123 45 67",
    hint: "Вкажіть номер телефону, зареєстрований у Viber.",
    invalid: "Введіть коректний номер телефону для Viber.",
    type: "tel",
    autoComplete: "tel",
    inputMode: "tel",
  },
  {
    value: "whatsapp",
    label: "WhatsApp",
    inputLabel: "Номер телефону для WhatsApp",
    placeholder: "+380 50 123 45 67 або 050 123 45 67",
    hint: "Вкажіть номер телефону, зареєстрований у WhatsApp.",
    invalid: "Введіть коректний номер телефону для WhatsApp.",
    type: "tel",
    autoComplete: "tel",
    inputMode: "tel",
  },
  {
    value: "messenger",
    label: "Facebook Messenger",
    inputLabel: "Facebook Messenger для відповіді",
    placeholder: "username або m.me/username",
    hint: "Вкажіть username або посилання m.me/username.",
    invalid: "Введіть username Messenger або посилання m.me/username.",
    type: "text",
    autoComplete: "username",
    inputMode: "text",
  },
] as const;
type ReplyChannel = (typeof replyChannels)[number]["value"];

export function InquiryForm({
  listingId,
  priceUah,
  variants,
}: {
  listingId: string;
  priceUah: number | null;
  variants: readonly Variant[];
}) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>("idle");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [replyChannel, setReplyChannel] = useState<ReplyChannel>("email");
  const [otherContacts, setOtherContacts] = useState<
    Partial<Record<Exclude<ReplyChannel, "email">, string>>
  >({});
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState("");
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);
  const [selectedVariant, setSelectedVariant] = useState(() => {
    const index = lowestPricedVariantIndex(variants);
    return index === null ? (variants.length ? "" : "none") : String(index);
  });
  const [currentQuote, setCurrentQuote] = useState<Quote | null>(null);
  const [quoteOverride, setQuoteOverride] = useState<Quote | null>(null);
  const [mustRefresh, setMustRefresh] = useState(false);
  const [mustChooseVariant, setMustChooseVariant] = useState(
    () => variants.length > 0 && lowestPricedVariantIndex(variants) === null,
  );
  const [mustConfirmRefreshedQuote, setMustConfirmRefreshedQuote] =
    useState(false);
  const [refreshDidNotChange, setRefreshDidNotChange] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const [threadUrl, setThreadUrl] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const fingerprint = JSON.stringify({
    priceUah,
    variants: variants.map((variant) => ({
      label: variant.label.trim(),
      price_uah: variant.price_uah,
    })),
  });
  const previousFingerprint = useRef(fingerprint);
  const previousVariants = useRef(variants);
  const refreshBaseline = useRef<string | null>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  // State updates too late to stop a fast double click.
  const sending = useRef(false);

  useEffect(() => {
    if (
      status !== "sent" &&
      status !== "invalid" &&
      status !== "limited" &&
      status !== "failed" &&
      status !== "changed"
    ) {
      return;
    }

    const feedback = feedbackRef.current;
    if (!feedback) return;
    feedback.focus({ preventScroll: true });
    feedback.scrollIntoView({ block: "start", behavior: "auto" });
  }, [status]);

  useEffect(() => {
    const changed = previousFingerprint.current !== fingerprint;
    const refreshFinished =
      mustRefresh && !changed && !isRefreshing && refreshBaseline.current;
    if (!changed && !refreshFinished) return;

    const oldIndex = Number(selectedVariant);
    const oldLabel = previousVariants.current[oldIndex]?.label.trim();
    const matchingIndex = findUniqueVariantIndex(oldLabel, variants);
    const hasVariants = variants.length > 0;
    const selectionStillAvailable = matchingIndex !== null;
    const noOpRefresh = Boolean(refreshFinished);
    if (changed) previousFingerprint.current = fingerprint;
    setSelectedVariant(
      hasVariants
        ? selectionStillAvailable && !noOpRefresh
          ? String(matchingIndex)
          : ""
        : "none",
    );
    setQuoteOverride(null);
    setCurrentQuote(null);
    setMustChooseVariant(
      hasVariants && (!selectionStillAvailable || noOpRefresh),
    );
    setMustConfirmRefreshedQuote(
      !hasVariants || (selectionStillAvailable && !noOpRefresh),
    );
    setRefreshDidNotChange(noOpRefresh);
    setStatus("changed");
    if (mustRefresh) {
      setMustRefresh(false);
      refreshBaseline.current = null;
    }
    previousVariants.current = variants;
  }, [fingerprint, isRefreshing, mustRefresh, selectedVariant, variants]);

  const selectedQuote: Quote =
    quoteOverride ??
    (() => {
      if (variants.length) {
        const index = Number(selectedVariant);
        const variant = variants[index];
        return selectedVariant !== "" && variant && Number.isInteger(index)
          ? {
              variant_index: index,
              label: variant.label.trim(),
              price_uah: variant.price_uah,
            }
          : { variant_index: null, label: null, price_uah: null };
      }
      return { variant_index: null, label: null, price_uah: priceUah };
    })();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    if (
      mustRefresh ||
      mustChooseVariant ||
      (variants.length > 0 && !selectedQuote.label)
    ) {
      setStatus("changed");
      return;
    }
    const rawReplyContact =
      replyChannel === "email" ? email : otherContacts[replyChannel];
    const replyContact = normalizeBuyerContact(
      replyChannel,
      rawReplyContact ?? "",
    );
    if (!replyContact) {
      setStatus("invalid");
      return;
    }
    sending.current = true;
    const form = new FormData(event.currentTarget);
    setStatus("sending");
    try {
      const response = await fetch(
        `/showcase/api/listings/${listingId}/inquiry`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: form.get("name"),
            ...(replyChannel === "email"
              ? { email: replyContact }
              : {
                  reply_contact: { channel: replyChannel, value: replyContact },
                }),
            message: form.get("message"),
            website: form.get("website"),
            accepted_privacy: form.get("accepted_privacy") === "on",
            quote: selectedQuote,
          }),
        },
      );
      if (response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const thread =
          body &&
          typeof body === "object" &&
          "thread_url" in body &&
          typeof (body as { thread_url?: unknown }).thread_url === "string"
            ? (body as { thread_url: string }).thread_url
            : null;
        setThreadUrl(thread);
        setStatus("sent");
      } else if (response.status === 400) {
        setStatus("invalid");
      } else if (response.status === 429) {
        setStatus("limited");
      } else if (response.status === 409) {
        const body: unknown = await response.json().catch(() => null);
        const quote =
          body && typeof body === "object"
            ? (body as { current_quote?: unknown }).current_quote
            : undefined;
        setCurrentQuote(isInquiryQuote(quote) ? quote : null);
        setMustRefresh(!isInquiryQuote(quote));
        setStatus("changed");
      } else {
        setStatus("failed");
      }
    } catch {
      setStatus("failed");
    } finally {
      sending.current = false;
    }
  }

  const selectedReplyChannel = replyChannels.find(
    (channel) => channel.value === replyChannel,
  )!;
  const rawReplyContact =
    replyChannel === "email" ? email : (otherContacts[replyChannel] ?? "");
  const hasInvalidReplyContact =
    status === "invalid" &&
    !normalizeBuyerContact(replyChannel, rawReplyContact);

  if (status === "sent") {
    return (
      <div
        ref={feedbackRef}
        className="notice showcase-inquiry__feedback"
        role="status"
        aria-live="polite"
        tabIndex={-1}
      >
        <p className="notice__title">Запит прийнято</p>
        <p>Спосіб зв’язку для відповіді — {selectedReplyChannel.label}.</p>
        <p>Ми не можемо підтвердити, що майстер уже отримав повідомлення.</p>
        <p>
          Якщо в профілі є інші опубліковані контакти, ви знайдете їх вище й
          можете скористатися ними.
        </p>
        {threadUrl ? (
          <div className="inquiry-thread-card">
            <h3 className="inquiry-thread-card__title">Діалог із майстром</h3>
            <p className="inquiry-thread-card__text">
              Ви можете перейти до прямого діалогу або скопіювати посилання для
              повернення пізніше.
            </p>
            {replyChannel !== "email" ? (
              <p className="inquiry-thread-card__warning">
                Збережіть це посилання, щоб не загубити діалог. Ми не надсилаємо
                посилання у месенджери чи SMS — відкрити листування можна лише
                за цим збереженим посиланням.
              </p>
            ) : null}
            <div className="inquiry-thread-card__actions">
              <a href={threadUrl} className="button button--primary button--sm">
                Відкрити діалог із майстром
              </a>
              <button
                type="button"
                className="button button--secondary button--sm"
                onClick={async () => {
                  try {
                    const fullUrl =
                      typeof window !== "undefined"
                        ? new URL(threadUrl, window.location.origin).toString()
                        : threadUrl;
                    await navigator.clipboard.writeText(fullUrl);
                    setCopiedLink(true);
                  } catch {
                    setCopiedLink(true);
                  }
                }}
              >
                {copiedLink
                  ? "Посилання скопійовано"
                  : "Скопіювати посилання на діалог"}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  const error = errorMessages[status];
  const currentLocalVariantIndex = currentQuote?.label
    ? (findUniqueVariantIndex(currentQuote.label, variants) ?? -1)
    : -1;
  const currentQuoteAvailable =
    currentQuote && currentQuote.variant_index !== null
      ? currentLocalVariantIndex >= 0 &&
        variants.filter(
          (variant) => variant.label.trim() === currentQuote.label?.trim(),
        ).length === 1
      : currentQuote?.variant_index === null && variants.length === 0;

  return (
    <form
      className="artisan-auth__card showcase-stack showcase-inquiry"
      aria-labelledby="inquiry-title"
      onSubmit={handleSubmit}
    >
      <h2 id="inquiry-title">Запит майстру</h2>
      {variants.length > 0 ? (
        <fieldset
          className="showcase-variant-picker"
          disabled={status === "sending"}
        >
          <legend>Оберіть варіант</legend>
          <div className="showcase-variant-picker__options">
            {variants.map((variant, index) => (
              <label
                className="showcase-variant-option"
                key={`${index}:${variant.label}`}
              >
                <input
                  type="radio"
                  name="variant-index"
                  value={index}
                  checked={selectedVariant === String(index)}
                  disabled={status === "sending"}
                  onChange={() => {
                    setSelectedVariant(String(index));
                    setMustChooseVariant(false);
                    setMustConfirmRefreshedQuote(false);
                    setRefreshDidNotChange(false);
                    setQuoteOverride(null);
                    setCurrentQuote(null);
                    setMustRefresh(false);
                    if (status === "changed") setStatus("idle");
                  }}
                />
                <span className="showcase-variant-option__copy">
                  <strong>{variant.label.trim()}</strong>
                  {variant.description?.trim() ? (
                    <span>{variant.description.trim()}</span>
                  ) : null}
                </span>
                <strong className="showcase-variant-option__price">
                  {formatQuotePrice(
                    currentQuoteAvailable &&
                      currentQuote?.label?.trim() === variant.label.trim()
                      ? currentQuote.price_uah
                      : variant.price_uah,
                  )}
                </strong>
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <p className="showcase-inquiry__price">
          {formatQuotePrice(selectedQuote.price_uah)}
        </p>
      )}
      <p className="showcase-inquiry__quote">
        {mustChooseVariant
          ? "Виберіть актуальний варіант після оновлення каталогу."
          : mustConfirmRefreshedQuote
            ? `Поточна пропозиція після оновлення: ${selectedQuote.label ? `${selectedQuote.label} · ` : ""}${formatQuotePrice(selectedQuote.price_uah)}. Підтвердіть її, щоб продовжити.`
            : status === "changed" && currentQuoteAvailable && currentQuote
              ? `Актуальна ціна: ${formatQuotePrice(currentQuote.price_uah)}. Потрібне ваше підтвердження.`
              : selectedQuote.price_uah === null
                ? "Ціну потрібно уточнити з майстром."
                : `У запиті буде зафіксовано ${formatQuotePrice(selectedQuote.price_uah)}.`}
      </p>
      <div className="form-group">
        <label htmlFor="inquiry-name">Ваше ім’я</label>
        <input
          id="inquiry-name"
          name="name"
          className="artisan-cabinet__control"
          autoComplete="name"
          minLength={2}
          maxLength={100}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <fieldset
        className="showcase-reply-channel"
        disabled={status === "sending"}
      >
        <legend>Як майстру зв’язатися з вами?</legend>
        <div className="showcase-reply-channel__options">
          {replyChannels.map((channel) => (
            <label
              className="showcase-reply-channel__option"
              key={channel.value}
            >
              <input
                type="radio"
                name="reply-channel"
                value={channel.value}
                checked={replyChannel === channel.value}
                onChange={() => setReplyChannel(channel.value)}
              />
              <span>{channel.label}</span>
            </label>
          ))}
        </div>
        <div className="form-group showcase-reply-channel__contact">
          <label htmlFor="inquiry-reply-contact">
            {selectedReplyChannel.inputLabel}
          </label>
          <input
            id="inquiry-reply-contact"
            name="reply-contact"
            type={selectedReplyChannel.type}
            inputMode={selectedReplyChannel.inputMode}
            className="artisan-cabinet__control"
            autoComplete={selectedReplyChannel.autoComplete}
            placeholder={selectedReplyChannel.placeholder}
            aria-describedby={`inquiry-reply-contact-hint${hasInvalidReplyContact ? " inquiry-reply-contact-error" : ""}`}
            aria-invalid={hasInvalidReplyContact || undefined}
            maxLength={254}
            required
            value={
              replyChannel === "email"
                ? email
                : (otherContacts[replyChannel] ?? "")
            }
            onChange={(event) => {
              if (replyChannel === "email") setEmail(event.target.value);
              else
                setOtherContacts((current) => ({
                  ...current,
                  [replyChannel]: event.target.value,
                }));
            }}
          />
        </div>
        <p
          id="inquiry-reply-contact-hint"
          className="showcase-reply-channel__privacy"
        >
          {selectedReplyChannel.hint}
        </p>
        {hasInvalidReplyContact ? (
          <p
            id="inquiry-reply-contact-error"
            className="artisan-cabinet__field-error"
            role="alert"
          >
            {selectedReplyChannel.invalid}
          </p>
        ) : null}
        <p className="showcase-reply-channel__privacy">
          Контакт і повідомлення надсилаються майстру та команді ЛАЙФ
          електронною поштою. Повідомлення у вибраному месенджері автоматично не
          надсилається. Детальніше —{" "}
          <Link href="/privacy">Політика конфіденційності</Link>.
        </p>
      </fieldset>
      <div className="form-group">
        <label htmlFor="inquiry-message">Повідомлення майстру</label>
        <textarea
          id="inquiry-message"
          name="message"
          className="artisan-cabinet__control"
          rows={5}
          minLength={10}
          maxLength={2000}
          required
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
      </div>
      <div className="showcase-honeypot" aria-hidden="true">
        <label htmlFor="inquiry-website">Не заповнюйте це поле</label>
        <input
          id="inquiry-website"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(event) => setWebsite(event.target.value)}
        />
      </div>
      <label className="showcase-consent">
        <input
          type="checkbox"
          name="accepted_privacy"
          required
          checked={acceptedPrivacy}
          onChange={(event) => setAcceptedPrivacy(event.target.checked)}
        />
        <span>
          Погоджуюся, що ЛАЙФ надішле моє ім’я, обраний контакт і повідомлення
          майстру та команді ЛАЙФ електронною поштою.
        </span>
      </label>
      {status === "changed" ? (
        <div
          ref={feedbackRef}
          className="notice notice--warning showcase-inquiry__feedback"
          role="alert"
          tabIndex={-1}
        >
          <p className="notice__title">Варіант або ціна змінилися</p>
          {mustChooseVariant ? (
            <p>
              {refreshDidNotChange
                ? "Не вдалося оновити список варіантів. Дані запиту збережено. Оберіть варіант ще раз або напишіть майстру через контакти на цій сторінці."
                : "Каталог оновлено. Оберіть актуальний варіант, щоб продовжити. Дані запиту збережено."}
            </p>
          ) : mustConfirmRefreshedQuote ? (
            <>
              <p>
                {refreshDidNotChange
                  ? "Не вдалося оновити список варіантів. Дані запиту збережено. Перевірте актуальний варіант або напишіть майстру через контакти на цій сторінці."
                  : "Каталог оновлено."}{" "}
                Поточна пропозиція:{" "}
                {selectedQuote.label ? `${selectedQuote.label} · ` : ""}
                {formatQuotePrice(selectedQuote.price_uah)}. Дані запиту
                збережено.
              </p>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => {
                  setQuoteOverride(selectedQuote);
                  setMustConfirmRefreshedQuote(false);
                  setRefreshDidNotChange(false);
                  setStatus("idle");
                }}
              >
                Підтвердити актуальний варіант і ціну
              </button>
            </>
          ) : currentQuoteAvailable && currentQuote ? (
            <>
              <p>
                Тепер доступно:{" "}
                {currentQuote.label ? `${currentQuote.label} · ` : ""}
                {formatQuotePrice(currentQuote.price_uah)}. Текст запиту
                збережено.
              </p>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => {
                  if (currentQuote.variant_index === null)
                    setSelectedVariant("none");
                  else setSelectedVariant(String(currentLocalVariantIndex));
                  setQuoteOverride(currentQuote);
                  setMustChooseVariant(false);
                  setMustConfirmRefreshedQuote(false);
                  setMustRefresh(false);
                  setStatus("idle");
                }}
              >
                Підтвердити новий варіант і ціну
              </button>
            </>
          ) : (
            <>
              <p>
                Цей варіант більше недоступний. Дані запиту збережено. Оновіть
                каталог і оберіть актуальний варіант.
              </p>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => {
                  refreshBaseline.current = fingerprint;
                  setRefreshDidNotChange(false);
                  setMustRefresh(true);
                  startRefresh(() => router.refresh());
                }}
              >
                Оновити список варіантів
              </button>
            </>
          )}
        </div>
      ) : null}
      {error ? (
        <p
          ref={feedbackRef}
          className="artisan-cabinet__field-error showcase-inquiry__feedback"
          role="alert"
          tabIndex={-1}
        >
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        className="button button--primary"
        disabled={
          status === "sending" ||
          mustRefresh ||
          mustChooseVariant ||
          mustConfirmRefreshedQuote ||
          status === "changed"
        }
      >
        {status === "sending" ? "Надсилаємо…" : "Надіслати запит"}
      </button>
    </form>
  );
}

function formatQuotePrice(price: number | null) {
  return price === null
    ? "Ціна за запитом"
    : price === 0
      ? "Безкоштовно"
      : formatHryvnia(price);
}
