"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { z } from "zod";

import { requestCustomerPasswordReset } from "@/lib/customer-api";

const customerForgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Вкажіть електронну пошту")
    .max(254, "Електронна пошта занадто довга")
    .email("Вкажіть коректну адресу електронної пошти"),
});

export function CustomerForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const sentHeadingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (sentTo) sentHeadingRef.current?.focus();
  }, [sentTo]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);

    const parsed = customerForgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? null);
      return;
    }

    setFieldError(null);
    setIsSubmitting(true);
    try {
      await requestCustomerPasswordReset(parsed.data.email);
      setSentTo(parsed.data.email);
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : "Не вдалося надіслати запит. Спробуйте ще раз за хвилину.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="page-section page-section--spacious">
      <div className="page-shell artisan-auth artisan-auth--compact">
        <header className="artisan-auth__intro">
          <p className="artisan-cabinet__eyebrow">Кабінет покупця</p>
          <h1>Відновлення пароля</h1>
          {sentTo ? null : (
            <p className="artisan-auth__lead">
              Вкажіть електронну пошту, з якою реєстрували кабінет покупця. Ми
              надішлемо посилання, щоб створити новий пароль.
            </p>
          )}
        </header>

        {sentTo ? (
          <div className="artisan-auth__card artisan-auth__form">
            <div className="artisan-auth__message">
              <h2 ref={sentHeadingRef} tabIndex={-1}>
                Перевірте пошту
              </h2>
              <p>
                Якщо такий кабінет існує, ми надіслали лист із посиланням для
                нового пароля на адресу <strong>{sentTo}</strong>.
              </p>
              <p>
                Лист може йти кілька хвилин. Якщо його немає — перегляньте папку
                «Спам». Посилання діє обмежений час.
              </p>
            </div>
            <div className="artisan-auth__actions">
              <Link
                href="/account/login"
                className="button button--primary button--lg"
              >
                Повернутися до входу
              </Link>
            </div>
            <div className="artisan-auth__links">
              <p>
                Помилилися в адресі?{" "}
                <button
                  type="button"
                  className="text-link artisan-auth__link-button"
                  onClick={() => setSentTo(null)}
                >
                  Ввести іншу
                </button>
              </p>
            </div>
          </div>
        ) : (
          <form
            className="artisan-auth__card artisan-auth__form"
            aria-label="Форма відновлення пароля кабінету покупця"
            noValidate
            onSubmit={handleSubmit}
          >
            <div className="form-group">
              <label
                htmlFor="customer-forgot-email"
                className="artisan-cabinet__label"
              >
                Електронна пошта{" "}
                <span className="artisan-cabinet__required">*</span>
              </label>
              <input
                id="customer-forgot-email"
                type="email"
                autoComplete="email"
                required
                className="artisan-cabinet__control"
                placeholder="buyer@example.ua"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setFieldError(null);
                }}
                aria-invalid={fieldError ? "true" : undefined}
                aria-describedby={
                  fieldError ? "customer-forgot-email-error" : undefined
                }
              />
              {fieldError ? (
                <p
                  id="customer-forgot-email-error"
                  className="artisan-cabinet__field-error"
                >
                  {fieldError}
                </p>
              ) : null}
            </div>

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
                {isSubmitting ? "Надсилаємо..." : "Надіслати посилання"}
              </button>
            </div>

            <div className="artisan-auth__links">
              <p>
                Згадали пароль?{" "}
                <Link href="/account/login" className="text-link">
                  Увійти
                </Link>
              </p>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
