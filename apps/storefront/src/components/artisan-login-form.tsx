"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { ArtisanApiError, loginArtisan } from "@/lib/artisan-api";
import { artisanLoginSchema } from "@/schema/artisan-cabinet";

type LoginFormState = {
  email: string;
  password: string;
};

type LoginFormErrors = Partial<Record<keyof LoginFormState, string>>;

export function ArtisanLoginForm() {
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

    const parsed = artisanLoginSchema.safeParse(form);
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
      await loginArtisan(parsed.data);
      router.push("/artisan/cabinet");
    } catch (error) {
      if (error instanceof ArtisanApiError) {
        setSubmitError(error.message);
      } else {
        setSubmitError(
          "Не вдалося увійти в кабінет. Спробуйте ще раз за хвилину.",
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
          <p className="artisan-cabinet__eyebrow">Кабінет майстра</p>
          <h1>Вхід для майстрів</h1>
          <p className="artisan-auth__lead">
            Увійдіть до свого кабінету, щоб оновити профіль майстерні, створити
            чернетки виробів або надіслати позиції на перевірку.
          </p>
        </header>

        <form
          className="artisan-auth__card artisan-auth__form"
          aria-label="Форма входу в кабінет майстра"
          noValidate
          onSubmit={handleSubmit}
        >
          <div className="form-group">
            <label
              htmlFor="artisan-login-email"
              className="artisan-cabinet__label"
            >
              Електронна пошта{" "}
              <span className="artisan-cabinet__required">*</span>
            </label>
            <input
              id="artisan-login-email"
              type="email"
              autoComplete="email"
              required
              className="artisan-cabinet__control"
              placeholder="master@example.ua"
              value={form.email}
              onChange={(e) => updateField("email", e.target.value)}
              aria-invalid={errors.email ? "true" : undefined}
              aria-describedby={
                errors.email ? "artisan-login-email-error" : undefined
              }
            />
            {errors.email ? (
              <p
                id="artisan-login-email-error"
                className="artisan-cabinet__field-error"
              >
                {errors.email}
              </p>
            ) : null}
          </div>

          <div className="form-group">
            <label
              htmlFor="artisan-login-password"
              className="artisan-cabinet__label"
            >
              Пароль <span className="artisan-cabinet__required">*</span>
            </label>
            <input
              id="artisan-login-password"
              type="password"
              autoComplete="current-password"
              required
              className="artisan-cabinet__control"
              placeholder="Введіть пароль"
              value={form.password}
              onChange={(e) => updateField("password", e.target.value)}
              aria-invalid={errors.password ? "true" : undefined}
              aria-describedby={
                errors.password ? "artisan-login-password-error" : undefined
              }
            />
            {errors.password ? (
              <p
                id="artisan-login-password-error"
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
              <Link href="/artisan/forgot-password" className="text-link">
                Забули пароль?
              </Link>
            </p>
            <p>
              Ще не маєте кабінету?{" "}
              <Link href="/artisan/register" className="text-link">
                Зареєструватися
              </Link>
            </p>
          </div>
        </form>
      </div>
    </section>
  );
}
