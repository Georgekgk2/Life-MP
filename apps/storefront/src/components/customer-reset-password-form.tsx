"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { z } from "zod";

import { confirmCustomerPasswordReset } from "@/lib/customer-api";

const newPasswordSchema = z
  .string()
  .min(8, "Пароль має містити щонайменше 8 символів")
  .max(128, "Пароль занадто довгий (максимум 128 символів)");

const customerResetPasswordSchema = z
  .object({
    password: newPasswordSchema,
    passwordConfirm: z.string().min(1, "Повторіть новий пароль"),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    message: "Паролі не збігаються",
    path: ["passwordConfirm"],
  });

type ResetFormState = {
  password: string;
  passwordConfirm: string;
};

type ResetFormErrors = Partial<Record<keyof ResetFormState, string>>;

type Stage = "reading" | "form" | "missing" | "expired" | "done";

const EMPTY_FORM: ResetFormState = { password: "", passwordConfirm: "" };

const STAGE_MESSAGES = {
  missing: {
    title: "Посилання неповне",
    text: "Відкрийте посилання з листа ще раз — скопіюйте його повністю. Якщо не допоможе, надішліть собі нове.",
  },
  expired: {
    title: "Посилання вже не діє",
    text: "Його термін минув або ним уже скористалися. Надішліть собі нове — це займе хвилину.",
  },
  done: {
    title: "Пароль змінено",
    text: "Тепер увійдіть у кабінет покупця з новим паролем.",
  },
} as const;

/** Removes the secret fragment from the address bar and history entry. */
function stripFragment() {
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, "", pathname + search);
}

function isInvalidTokenError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "invalid_token";
}

export function CustomerResetPasswordForm() {
  // The one-time token lives only in memory: never in storage or the URL.
  const tokenRef = useRef<string | null>(null);
  const messageHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const [stage, setStage] = useState<Stage>("reading");
  const [form, setForm] = useState<ResetFormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<ResetFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    function readToken() {
      const token = new URLSearchParams(window.location.hash.slice(1)).get(
        "token",
      );
      if (token) {
        tokenRef.current = token;
        stripFragment();
        setSubmitError(null);
      }
      setStage(tokenRef.current ? "form" : "missing");
    }

    // Opening another emailed link in this tab only changes the fragment.
    function handleHashChange() {
      if (window.location.hash) readToken();
    }

    readToken();
    // The router starts with the original URL and patches `history` after
    // this effect. A second call lets it forget the fragment as well.
    const routerSync = window.setTimeout(() => {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
    }, 0);

    window.addEventListener("hashchange", handleHashChange);
    return () => {
      window.clearTimeout(routerSync);
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  useEffect(() => {
    if (stage === "expired" || stage === "done") {
      messageHeadingRef.current?.focus();
    }
  }, [stage]);

  function updateField(field: keyof ResetFormState, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);

    const parsed = customerResetPasswordSchema.safeParse(form);
    if (!parsed.success) {
      const nextErrors: ResetFormErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof ResetFormState | undefined;
        if (field && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setErrors(nextErrors);
      return;
    }

    const token = tokenRef.current;
    if (!token) {
      setStage("missing");
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    try {
      await confirmCustomerPasswordReset({
        token,
        password: parsed.data.password,
      });
      tokenRef.current = null;
      setForm(EMPTY_FORM);
      setStage("done");
    } catch (error) {
      if (isInvalidTokenError(error)) {
        tokenRef.current = null;
        setForm(EMPTY_FORM);
        setStage("expired");
      } else {
        setSubmitError(
          error instanceof Error
            ? error.message
            : "Не вдалося змінити пароль. Спробуйте ще раз за хвилину.",
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="page-section page-section--spacious">
      <div className="page-shell artisan-auth artisan-auth--compact">
        <header className="artisan-auth__intro">
          <p className="artisan-cabinet__eyebrow">Кабінет покупця</p>
          <h1>Новий пароль</h1>
          {stage === "form" ? (
            <p className="artisan-auth__lead">
              Придумайте новий пароль для входу в кабінет покупця.
            </p>
          ) : null}
        </header>

        {stage === "reading" ? (
          <div className="artisan-auth__card">
            <p>Перевіряємо посилання...</p>
          </div>
        ) : stage === "form" ? (
          <form
            className="artisan-auth__card artisan-auth__form"
            aria-label="Форма нового пароля кабінету покупця"
            noValidate
            onSubmit={handleSubmit}
          >
            <PasswordField
              id="customer-reset-password"
              label="Новий пароль"
              hint="Від 8 до 128 символів."
              value={form.password}
              error={errors.password}
              onChange={(value) => updateField("password", value)}
            />
            <PasswordField
              id="customer-reset-password-confirm"
              label="Повторіть пароль"
              value={form.passwordConfirm}
              error={errors.passwordConfirm}
              onChange={(value) => updateField("passwordConfirm", value)}
            />

            {submitError ? (
              <div role="alert" className="notice notice--warning">
                <p>{submitError}</p>
              </div>
            ) : null}

            <div className="artisan-auth__actions">
              <button
                type="submit"
                className="button button--primary button--lg"
                disabled={isSubmitting}
                aria-busy={isSubmitting || undefined}
              >
                {isSubmitting ? "Зберігаємо..." : "Зберегти новий пароль"}
              </button>
            </div>
          </form>
        ) : (
          <div className="artisan-auth__card artisan-auth__form">
            <div className="artisan-auth__message">
              <h2 ref={messageHeadingRef} tabIndex={-1}>
                {STAGE_MESSAGES[stage].title}
              </h2>
              <p>{STAGE_MESSAGES[stage].text}</p>
            </div>
            <div className="artisan-auth__actions">
              {stage === "done" ? (
                <Link
                  href="/account/login"
                  className="button button--primary button--lg"
                >
                  Увійти в кабінет
                </Link>
              ) : (
                <Link
                  href="/account/forgot-password"
                  className="button button--primary button--lg"
                >
                  Надіслати нове посилання
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

type PasswordFieldProps = {
  id: string;
  label: string;
  hint?: string;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
};

function PasswordField({
  id,
  label,
  hint,
  value,
  error,
  onChange,
}: PasswordFieldProps) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="form-group">
      <label htmlFor={id} className="artisan-cabinet__label">
        {label} <span className="artisan-cabinet__required">*</span>
      </label>
      <input
        id={id}
        type="password"
        autoComplete="new-password"
        required
        maxLength={128}
        className="artisan-cabinet__control"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={describedBy || undefined}
      />
      {hint ? (
        <p id={`${id}-hint`} className="artisan-cabinet__hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="artisan-cabinet__field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
