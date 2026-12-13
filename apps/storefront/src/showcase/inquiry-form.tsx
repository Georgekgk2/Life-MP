"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import { formatHryvnia } from "@/formatters";
import {
  findUniqueVariantIndex,
  isInquiryQuote,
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
  invalid:
    "Перевірте ім’я, електронну пошту, повідомлення та обов’язкові поля.",
  limited: "Забагато запитів. Спробуйте ще раз за 15 хвилин.",
  failed:
    "Не вдалося надіслати запит. Перевірте з’єднання та спробуйте ще раз.",
};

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
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState("");
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);
  const [selectedVariant, setSelectedVariant] = useState(
    variants.length ? "0" : "none",
  );
  const [currentQuote, setCurrentQuote] = useState<Quote | null>(null);
  const [quoteOverride, setQuoteOverride] = useState<Quote | null>(null);
  const [mustRefresh, setMustRefresh] = useState(false);
  const [mustChooseVariant, setMustChooseVariant] = useState(false);
  const [mustConfirmRefreshedQuote, setMustConfirmRefreshedQuote] =
    useState(false);
  const [refreshDidNotChange, setRefreshDidNotChange] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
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
  // State updates too late to stop a fast double click.
  const sending = useRef(false);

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
        return variant && Number.isInteger(index)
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
            email: form.get("email"),
            message: form.get("message"),
            website: form.get("website"),
            accepted_privacy: form.get("accepted_privacy") === "on",
            quote: selectedQuote,
          }),
        },
      );
      if (response.ok) {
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

  if (status === "sent") {
    return (
      <div className="notice" role="status" aria-live="polite">
        <p className="notice__title">Запит надіслано</p>
        <p>Майстер відповість на вашу пошту.</p>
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
      <div className="form-group">
        <label htmlFor="inquiry-email">Електронна пошта для відповіді</label>
        <input
          id="inquiry-email"
          name="email"
          type="email"
          className="artisan-cabinet__control"
          autoComplete="email"
          maxLength={254}
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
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
          Погоджуюся, що ЛАЙФ передасть моє ім’я, пошту та повідомлення майстру
          для відповіді електронною поштою.
        </span>
      </label>
      {status === "changed" ? (
        <div className="notice notice--warning" role="alert">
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
        <p className="artisan-cabinet__field-error" role="alert">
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
