"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import {
  checkModerationRationale,
  moderationVariantHeader,
  moderationVariantPrefixLength,
  type ModerationVariantOption,
  type ModerationVariantTarget,
} from "@/lib/moderation-variant";
import type { ListingNotice } from "@/showcase/listing-notices";

type TeamDecisionDialogProps = {
  title: string;
  children: ReactNode;
  field?:
    | {
        label: string;
        hint: string;
        maxLength: number;
        required: boolean;
        initialValue: string;
      }
    | undefined;
  /**
   * Optional "which variant?" choice. The default is a general note. A chosen
   * variant becomes the first line of the text passed to `onConfirm`.
   */
  variants?: readonly ModerationVariantOption[] | undefined;
  confirmLabel: string;
  danger: boolean;
  busy: boolean;
  error: string | null;
  publicNotice?: ListingNotice | null;
  onConfirm: (text: string) => void;
  onCancel: () => void;
};

/** Mount to open, unmount to close. */
export function TeamDecisionDialog({
  title,
  children,
  field,
  variants,
  confirmLabel,
  danger,
  busy,
  error,
  publicNotice,
  onConfirm,
  onCancel,
}: TeamDecisionDialogProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [text, setText] = useState(field?.initialValue ?? "");
  const [textError, setTextError] = useState<string | null>(null);
  const [variantIndex, setVariantIndex] = useState<number | null>(null);

  const variantOptions = field && variants?.length ? variants : null;
  const target: ModerationVariantTarget | null =
    variantOptions && variantIndex !== null && variantOptions[variantIndex]
      ? { index: variantIndex, label: variantOptions[variantIndex].label }
      : null;
  const textMaxLength = field
    ? Math.max(0, field.maxLength - moderationVariantPrefixLength(target))
    : 0;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!field) {
      onConfirm("");
      return;
    }
    const checked = checkModerationRationale({
      text,
      required: field.required,
      target,
      maxLength: field.maxLength,
    });
    if (!checked.ok) {
      // Keep the text and the variant choice; nothing is sent.
      setTextError(checked.message);
      textareaRef.current?.focus();
      return;
    }
    onConfirm(checked.rationale);
  }

  return (
    <dialog
      ref={dialogRef}
      className="team-dialog"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        // Escape: the parent unmounts the dialog, and never mid-request.
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <form className="team-dialog__form" noValidate onSubmit={handleSubmit}>
        <h2 id={`${id}-title`} tabIndex={-1} autoFocus>
          {title}
        </h2>
        {children}

        {publicNotice !== undefined ? (
          <aside className="notice" aria-label="Застереження для покупця">
            <p>
              <strong>Застереження для покупця</strong>
            </p>
            {publicNotice ? (
              <p>
                {publicNotice.text.split("112")[0]}
                {publicNotice.emergencyNumber ? (
                  <>
                    <a
                      aria-label="Зателефонувати 112"
                      className="text-link"
                      href="tel:112"
                    >
                      112
                    </a>
                    .
                  </>
                ) : null}
              </p>
            ) : (
              <p>Додаткове застереження покупцю не показується.</p>
            )}
          </aside>
        ) : null}

        {field && variantOptions ? (
          <div className="form-group">
            <label htmlFor={`${id}-variant`}>До якого варіанта?</label>
            <select
              id={`${id}-variant`}
              className="artisan-cabinet__control"
              value={variantIndex === null ? "" : String(variantIndex)}
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value;
                setVariantIndex(next === "" ? null : Number(next));
                setTextError(null);
              }}
              aria-describedby={`${id}-variant-hint`}
            >
              <option value="">Загальна примітка до позиції</option>
              {variantOptions.map((variant, index) => (
                <option key={index} value={String(index)}>
                  {`${index + 1}. ${variant.label.trim() || "Без назви"}`}
                </option>
              ))}
            </select>
            <p id={`${id}-variant-hint`} className="team-dialog__hint">
              {target
                ? `Першим рядком майстер побачить «${moderationVariantHeader(target)}».`
                : "Необов’язково. Без вибору примітка стосується всієї позиції."}
            </p>
          </div>
        ) : null}

        {field ? (
          <div className="form-group">
            <label htmlFor={`${id}-text`}>{field.label}</label>
            <textarea
              ref={textareaRef}
              id={`${id}-text`}
              rows={4}
              maxLength={textMaxLength}
              required={field.required}
              className="artisan-cabinet__control artisan-cabinet__textarea"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setTextError(null);
              }}
              aria-invalid={textError ? "true" : undefined}
              aria-describedby={`${id}-hint${textError ? ` ${id}-error` : ""}`}
            />
            {textError ? (
              <p
                id={`${id}-error`}
                className="artisan-cabinet__field-error"
                role="alert"
              >
                {textError}
              </p>
            ) : null}
            <p id={`${id}-hint`} className="team-dialog__hint">
              {field.hint}
            </p>
          </div>
        ) : null}

        {error ? (
          <div className="notice notice--warning" role="alert">
            <p>{error}</p>
          </div>
        ) : null}

        <div className="team-dialog__actions">
          <button
            type="submit"
            className={`button ${danger ? "button--danger" : "button--primary"}`}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            {busy ? "Зберігаємо…" : confirmLabel}
          </button>
          <button
            type="button"
            className="button button--secondary"
            disabled={busy}
            onClick={onCancel}
          >
            Скасувати
          </button>
        </div>
      </form>
    </dialog>
  );
}
