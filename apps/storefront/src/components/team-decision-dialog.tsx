"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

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
  confirmLabel: string;
  danger: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: (text: string) => void;
  onCancel: () => void;
};

/** Mount to open, unmount to close. */
export function TeamDecisionDialog({
  title,
  children,
  field,
  confirmLabel,
  danger,
  busy,
  error,
  onConfirm,
  onCancel,
}: TeamDecisionDialogProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [text, setText] = useState(field?.initialValue ?? "");
  const [textError, setTextError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const value = text.trim();
    if (field?.required && value === "") {
      setTextError("Напишіть пояснення для майстра.");
      textareaRef.current?.focus();
      return;
    }
    onConfirm(value);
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

        {field ? (
          <div className="form-group">
            <label htmlFor={`${id}-text`}>{field.label}</label>
            <textarea
              ref={textareaRef}
              id={`${id}-text`}
              rows={4}
              maxLength={field.maxLength}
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
