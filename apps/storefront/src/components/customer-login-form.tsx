"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";

import { loginCustomer } from "@/lib/customer-api";

const customerLoginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Вкажіть електронну пошту")
    .max(254, "Електронна пошта занадто довга")
    .email("Вкажіть коректну адресу електронної пошти"),
  password: z.string().min(1, "Вкажіть пароль"),
});

type LoginFormState = {
  email: string;
  password: string;
};

type LoginFormErrors = Partial<Record<keyof LoginFormState, string>>;

export function CustomerLoginForm() {
  const router = useRouter();
  const [form, setForm] = useState<LoginFormState>({
    email: "",
    password: "",
  });
  const [errors, setErrors] = useState<LoginFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function updateField<Field extends keyof LoginFormState>(
    field: Field,
    value: LoginFormState[Field],
  ) {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);

    const parsed = customerLoginSchema.safeParse(form);
    if (!parsed.success) {
      const nextErrors: LoginFormErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof LoginFormState | undefined;
        if (field && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setIsSubmitting(true);

    try {
      await loginCustomer(parsed.data);
      router.push("/account");
      router.refresh();
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : "Не вдалося увійти в кабінет покупця. Спробуйте ще раз за хвилину.",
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
          <h1>Вхід у кабінет покупця</h1>
          <p className="artisan-auth__lead">
            Увійдіть, щоб переглядати замовлення, керувати адресами доставки та
            тримати збережене і звернення до майстрів в одному місці.
          </p>
        </header>

        <form
          className="artisan-auth__card artisan-auth__form"
          aria-label="Форма входу в кабінет покупця"
          noValidate
          onSubmit={handleSubmit}
        >
          <div className="form-group">
            <label
              htmlFor="customer-login-email"
              className="artisan-cabinet__label"
            >
              Електронна пошта{" "}
              <span className="artisan-cabinet__required">*</span>
            </label>
            <input
              id="customer-login-email"
              type="email"
              autoComplete="email"
              required
              className="artisan-cabinet__control"
              placeholder="buyer@example.ua"
              value={form.email}
              onChange={(e) => updateField("email", e.target.value)}
              aria-invalid={errors.email ? "true" : undefined}
              aria-describedby={
                errors.email ? "customer-login-email-error" : undefined
              }
            />
            {errors.email ? (
              <p
                id="customer-login-email-error"
                className="artisan-cabinet__field-error"
              >
                {errors.email}
              </p>
            ) : null}
          </div>

          <div className="form-group">
            <label
              htmlFor="customer-login-password"
              className="artisan-cabinet__label"
            >
              Пароль <span className="artisan-cabinet__required">*</span>
            </label>
            <input
              id="customer-login-password"
              type="password"
              autoComplete="current-password"
              required
              className="artisan-cabinet__control"
              placeholder="Введіть пароль"
              value={form.password}
              onChange={(e) => updateField("password", e.target.value)}
              aria-invalid={errors.password ? "true" : undefined}
              aria-describedby={
                errors.password ? "customer-login-password-error" : undefined
              }
            />
            {errors.password ? (
              <p
                id="customer-login-password-error"
                className="artisan-cabinet__field-error"
              >
                {errors.password}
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
              {isSubmitting ? "Входимо..." : "Увійти в кабінет"}
            </button>
          </div>

          <div className="artisan-auth__links">
            <p>
              <Link href="/account/forgot-password" className="text-link">
                Забули пароль?
              </Link>
            </p>
            <p>
              Ще не маєте кабінету покупця?{" "}
              <Link href="/account/register" className="text-link">
                Зареєструватися
              </Link>
            </p>
          </div>
        </form>
      </div>
    </section>
  );
}
