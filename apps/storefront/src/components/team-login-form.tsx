"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { loginTeam, TeamApiError } from "@/lib/team-api";
import { teamLoginSchema } from "@/schema/team-portal";

type LoginField = "email" | "password";

type TeamLoginFormProps = {
  sessionExpired: boolean;
  /** Retry /team once: this page was reached through a cross-site link. */
  resume: boolean;
};

export function TeamLoginForm({ sessionExpired, resume }: TeamLoginFormProps) {
  const router = useRouter();
  const [errors, setErrors] = useState<Partial<Record<LoginField, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (resume) router.replace("/team");
  }, [resume, router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setSubmitError(null);

    const parsed = teamLoginSchema.safeParse({
      email: data.get("email"),
      password: data.get("password"),
    });
    if (!parsed.success) {
      const next: Partial<Record<LoginField, string>> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as LoginField;
        next[field] ??= issue.message;
      }
      setErrors(next);
      const firstInvalid: LoginField = next.email ? "email" : "password";
      form.querySelector<HTMLElement>(`[name="${firstInvalid}"]`)?.focus();
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    try {
      await loginTeam(parsed.data);
      router.replace("/team");
    } catch (error) {
      setSubmitError(
        error instanceof TeamApiError
          ? error.message
          : "Не вдалося увійти. Спробуйте ще раз за хвилину.",
      );
      setIsSubmitting(false);
    }
  }

  return (
    <section className="page-section">
      <div className="page-shell artisan-auth artisan-auth--compact">
        <header className="artisan-auth__intro">
          <p className="artisan-cabinet__eyebrow">Команда Life-MP</p>
          <h1>Вхід для команди</h1>
          <p className="artisan-auth__lead">
            Тут команда перевіряє заявки майстрів, вироби та послуги.
          </p>
        </header>

        {sessionExpired ? (
          <p className="notice notice--warning" role="status">
            Сесія завершилася. Увійдіть ще раз.
          </p>
        ) : null}

        <form
          className="team-card artisan-auth__form"
          aria-label="Вхід для команди"
          method="post"
          noValidate
          onSubmit={handleSubmit}
        >
          <div className="form-group">
            <label htmlFor="team-login-email">Електронна пошта</label>
            <input
              id="team-login-email"
              name="email"
              type="email"
              autoComplete="username"
              required
              className="artisan-cabinet__control"
              aria-invalid={errors.email ? "true" : undefined}
              aria-describedby={
                errors.email ? "team-login-email-error" : undefined
              }
            />
            {errors.email ? (
              <p
                id="team-login-email-error"
                className="artisan-cabinet__field-error"
              >
                {errors.email}
              </p>
            ) : null}
          </div>

          <div className="form-group">
            <label htmlFor="team-login-password">Пароль</label>
            <input
              id="team-login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="artisan-cabinet__control"
              aria-invalid={errors.password ? "true" : undefined}
              aria-describedby={
                errors.password ? "team-login-password-error" : undefined
              }
            />
            {errors.password ? (
              <p
                id="team-login-password-error"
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
              {isSubmitting ? "Входимо…" : "Увійти"}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
