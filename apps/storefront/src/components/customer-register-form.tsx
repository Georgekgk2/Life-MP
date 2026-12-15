"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";

import { registerCustomer } from "@/lib/customer-api";
import {
  focusFirstInvalidField,
  VALIDATION_SUMMARY_MESSAGE,
} from "@/lib/form-validation-scroll";

const customerRegisterSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, "Вкажіть електронну пошту")
      .max(254, "Електронна пошта занадто довга")
      .email("Вкажіть коректну адресу електронної пошти"),
    password: z
      .string()
      .min(8, "Пароль має містити щонайменше 8 символів")
      .max(128, "Пароль занадто довгий (максимум 128 символів)"),
    passwordConfirm: z.string().min(1, "Повторіть пароль"),
    first_name: z
      .string()
      .trim()
      .max(100, "Ім’я занадто довге (максимум 100 символів)"),
    last_name: z
      .string()
      .trim()
      .max(100, "Прізвище занадто довге (максимум 100 символів)"),
    phone: z
      .string()
      .trim()
      .max(32, "Номер телефону занадто довгий (максимум 32 символи)"),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    message: "Паролі не збігаються",
    path: ["passwordConfirm"],
  });

type RegisterFormState = {
  email: string;
  password: string;
  passwordConfirm: string;
  first_name: string;
  last_name: string;
  phone: string;
};

type RegisterFormErrors = Partial<Record<keyof RegisterFormState, string>>;

const REGISTER_FIELD_ORDER = [
  { field: "email", id: "customer-reg-email" },
  { field: "password", id: "customer-reg-password" },
  { field: "passwordConfirm", id: "customer-reg-password-confirm" },
  { field: "first_name", id: "customer-reg-first-name" },
  { field: "last_name", id: "customer-reg-last-name" },
  { field: "phone", id: "customer-reg-phone" },
] as const;

const INITIAL_STATE: RegisterFormState = {
  email: "",
  password: "",
  passwordConfirm: "",
  first_name: "",
  last_name: "",
  phone: "",
};

export function CustomerRegisterForm() {
  const router = useRouter();
  const [form, setForm] = useState<RegisterFormState>(INITIAL_STATE);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<RegisterFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function updateField<Field extends keyof RegisterFormState>(
    field: Field,
    value: RegisterFormState[Field],
  ) {
    if (submitError === VALIDATION_SUMMARY_MESSAGE) {
      setSubmitError(null);
    }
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

    const parsed = customerRegisterSchema.safeParse(form);
    if (!parsed.success) {
      const nextErrors: RegisterFormErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof RegisterFormState | undefined;
        if (field && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setErrors(nextErrors);
      setSubmitError(VALIDATION_SUMMARY_MESSAGE);
      focusFirstInvalidField(
        event.currentTarget,
        nextErrors,
        REGISTER_FIELD_ORDER,
      );
      return;
    }

    setErrors({});
    setIsSubmitting(true);

    try {
      await registerCustomer({
        email: parsed.data.email,
        password: parsed.data.password,
        ...(parsed.data.first_name
          ? { first_name: parsed.data.first_name }
          : {}),
        ...(parsed.data.last_name ? { last_name: parsed.data.last_name } : {}),
        ...(parsed.data.phone ? { phone: parsed.data.phone } : {}),
      });
      router.push("/account");
      router.refresh();
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : "Не вдалося створити кабінет покупця. Спробуйте ще раз за хвилину.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="page-section page-section--spacious">
      <div className="page-shell artisan-auth">
        <header className="artisan-auth__intro">
          <p className="artisan-cabinet__eyebrow">Кабінет покупця</p>
          <h1>Реєстрація кабінету покупця</h1>
          <p className="artisan-auth__lead">
            Створіть кабінет покупця, щоб зберігати адреси доставки, стежити за
            замовленнями та швидко повертатися до вибраного.
          </p>
        </header>

        <form
          className="artisan-auth__card artisan-auth__form"
          aria-label="Форма реєстрації кабінету покупця"
          noValidate
          onSubmit={handleSubmit}
        >
          <fieldset className="artisan-auth__fieldset">
            <legend className="artisan-auth__legend">Дані для входу</legend>
            <div className="artisan-auth__grid">
              <div className="form-group artisan-auth__full">
                <label
                  htmlFor="customer-reg-email"
                  className="artisan-cabinet__label"
                >
                  Електронна пошта{" "}
                  <span className="artisan-cabinet__required">*</span>
                </label>
                <input
                  id="customer-reg-email"
                  type="email"
                  autoComplete="email"
                  required
                  className="artisan-cabinet__control"
                  placeholder="buyer@example.ua"
                  value={form.email}
                  onChange={(e) => updateField("email", e.target.value)}
                  aria-invalid={errors.email ? "true" : undefined}
                  aria-describedby={
                    errors.email ? "customer-reg-email-error" : undefined
                  }
                />
                {errors.email ? (
                  <p
                    id="customer-reg-email-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.email}
                  </p>
                ) : null}
              </div>

              <div className="form-group artisan-auth__full">
                <label
                  htmlFor="customer-reg-password"
                  className="artisan-cabinet__label"
                >
                  Пароль <span className="artisan-cabinet__required">*</span>
                </label>
                <div className="artisan-password-field artisan-password-field--overlay">
                  <input
                    id="customer-reg-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    maxLength={128}
                    className="artisan-cabinet__control"
                    placeholder="Щонайменше 8 символів"
                    value={form.password}
                    onChange={(e) => updateField("password", e.target.value)}
                    aria-invalid={errors.password ? "true" : undefined}
                    aria-describedby={
                      errors.password
                        ? "customer-reg-password-error customer-reg-password-hint"
                        : "customer-reg-password-hint"
                    }
                  />
                  <button
                    type="button"
                    className="button button--secondary button--sm artisan-password-field__toggle"
                    aria-controls="customer-reg-password"
                    aria-label={
                      showPassword ? "Сховати пароль" : "Показати пароль"
                    }
                    onClick={() => setShowPassword((current) => !current)}
                  >
                    {showPassword ? "Сховати" : "Показати"}
                  </button>
                </div>
                <p
                  id="customer-reg-password-hint"
                  className="artisan-cabinet__hint"
                >
                  Від 8 до 128 символів.
                </p>
                {errors.password ? (
                  <p
                    id="customer-reg-password-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.password}
                  </p>
                ) : null}
              </div>

              <div className="form-group artisan-auth__full">
                <label
                  htmlFor="customer-reg-password-confirm"
                  className="artisan-cabinet__label"
                >
                  Повторіть пароль{" "}
                  <span className="artisan-cabinet__required">*</span>
                </label>
                <input
                  id="customer-reg-password-confirm"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  maxLength={128}
                  className="artisan-cabinet__control"
                  placeholder="Повторіть пароль"
                  value={form.passwordConfirm}
                  onChange={(e) =>
                    updateField("passwordConfirm", e.target.value)
                  }
                  aria-invalid={errors.passwordConfirm ? "true" : undefined}
                  aria-describedby={
                    errors.passwordConfirm
                      ? "customer-reg-password-confirm-error"
                      : undefined
                  }
                />
                {errors.passwordConfirm ? (
                  <p
                    id="customer-reg-password-confirm-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.passwordConfirm}
                  </p>
                ) : null}
              </div>
            </div>
          </fieldset>

          <fieldset className="artisan-auth__fieldset">
            <legend className="artisan-auth__legend">Ваші дані</legend>
            <div className="artisan-auth__grid">
              <div className="form-group">
                <label
                  htmlFor="customer-reg-first-name"
                  className="artisan-cabinet__label"
                >
                  Ім’я
                </label>
                <input
                  id="customer-reg-first-name"
                  type="text"
                  autoComplete="given-name"
                  maxLength={100}
                  className="artisan-cabinet__control"
                  placeholder="Олена"
                  value={form.first_name}
                  onChange={(e) => updateField("first_name", e.target.value)}
                  aria-invalid={errors.first_name ? "true" : undefined}
                  aria-describedby={
                    errors.first_name
                      ? "customer-reg-first-name-error"
                      : undefined
                  }
                />
                {errors.first_name ? (
                  <p
                    id="customer-reg-first-name-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.first_name}
                  </p>
                ) : null}
              </div>

              <div className="form-group">
                <label
                  htmlFor="customer-reg-last-name"
                  className="artisan-cabinet__label"
                >
                  Прізвище
                </label>
                <input
                  id="customer-reg-last-name"
                  type="text"
                  autoComplete="family-name"
                  maxLength={100}
                  className="artisan-cabinet__control"
                  placeholder="Ковальчук"
                  value={form.last_name}
                  onChange={(e) => updateField("last_name", e.target.value)}
                  aria-invalid={errors.last_name ? "true" : undefined}
                  aria-describedby={
                    errors.last_name
                      ? "customer-reg-last-name-error"
                      : undefined
                  }
                />
                {errors.last_name ? (
                  <p
                    id="customer-reg-last-name-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.last_name}
                  </p>
                ) : null}
              </div>

              <div className="form-group artisan-auth__full">
                <label
                  htmlFor="customer-reg-phone"
                  className="artisan-cabinet__label"
                >
                  Телефон (необов’язково)
                </label>
                <input
                  id="customer-reg-phone"
                  type="tel"
                  autoComplete="tel"
                  maxLength={32}
                  className="artisan-cabinet__control"
                  placeholder="+380 ..."
                  value={form.phone}
                  onChange={(e) => updateField("phone", e.target.value)}
                  aria-invalid={errors.phone ? "true" : undefined}
                  aria-describedby={
                    errors.phone ? "customer-reg-phone-error" : undefined
                  }
                />
                {errors.phone ? (
                  <p
                    id="customer-reg-phone-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.phone}
                  </p>
                ) : null}
              </div>
            </div>
          </fieldset>

          <aside
            className="notice artisan-auth__notice"
            aria-label="Повідомлення про обробку персональних даних"
          >
            <h2 className="notice__title">Обробка персональних даних</h2>
            <p>
              Ваші реєстраційні дані (електронна пошта, ім’я, телефон)
              обробляються командою ЛАЙФ виключно для надання доступу до
              кабінету покупця, оформлення замовлень та зв’язку щодо покупок
              відповідно до Закону України «Про захист персональних даних».
              Детальніше —{" "}
              <Link href="/privacy" className="text-link">
                Політика конфіденційності та обробники даних
              </Link>
              .
            </p>
          </aside>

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
              {isSubmitting ? "Створюємо кабінет..." : "Зареєструвати кабінет"}
            </button>
          </div>

          <div className="artisan-auth__links">
            <p>
              Вже маєте кабінет покупця?{" "}
              <Link href="/account/login" className="text-link">
                Увійти
              </Link>
            </p>
          </div>
        </form>
      </div>
    </section>
  );
}
