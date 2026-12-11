"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { ArtisanApiError, registerArtisan } from "@/lib/artisan-api";
import {
  focusFirstInvalidField,
  VALIDATION_SUMMARY_MESSAGE,
} from "@/lib/form-validation-scroll";
import {
  artisanRegisterSchema,
  type ArtisanRegisterInput,
} from "@/schema/artisan-cabinet";

type RegisterFormState = {
  inviteCode: string;
  email: string;
  password: string;
  passwordConfirm: string;
  workshopName: string;
  displayName: string;
  handle: string;
  location: string;
  summary: string;
  acceptedTerms: boolean;
  acceptedPrivacy: boolean;
};

type RegisterFormErrors = Partial<Record<keyof RegisterFormState, string>>;

const REGISTER_FIELD_ORDER = [
  { field: "inviteCode", id: "artisan-register-invite-code" },
  { field: "email", id: "artisan-reg-email" },
  { field: "password", id: "artisan-reg-password" },
  { field: "passwordConfirm", id: "artisan-reg-password-confirm" },
  { field: "workshopName", id: "artisan-reg-workshop" },
  { field: "displayName", id: "artisan-reg-display-name" },
  { field: "handle", id: "artisan-reg-handle" },
  { field: "location", id: "artisan-reg-location" },
  { field: "summary", id: "artisan-reg-summary" },
  { field: "acceptedTerms", id: "artisan-reg-terms" },
  { field: "acceptedPrivacy", id: "artisan-reg-privacy" },
] as const;

const INITIAL_STATE: RegisterFormState = {
  inviteCode: "",
  email: "",
  password: "",
  passwordConfirm: "",
  workshopName: "",
  displayName: "",
  handle: "",
  location: "",
  summary: "",
  acceptedTerms: false,
  acceptedPrivacy: false,
};

export function ArtisanRegisterForm() {
  const router = useRouter();
  const [form, setForm] = useState<RegisterFormState>(INITIAL_STATE);
  const [errors, setErrors] = useState<RegisterFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const pendingRegistrationRef = useRef<{
    email: string;
    hasPendingRegistration: boolean;
  } | null>(null);

  useEffect(() => {
    return () => {
      pendingRegistrationRef.current = null;
    };
  }, []);

  function updateField<Field extends keyof RegisterFormState>(
    field: Field,
    value: RegisterFormState[Field],
  ) {
    if (field === "email") {
      pendingRegistrationRef.current = null;
    }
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

    const parsed = artisanRegisterSchema.safeParse(form);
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

    const parsedInput = parsed.data as ArtisanRegisterInput;
    const usePendingRegistration =
      pendingRegistrationRef.current?.email === parsedInput.email &&
      pendingRegistrationRef.current.hasPendingRegistration;

    try {
      await registerArtisan(parsedInput, { usePendingRegistration });
      pendingRegistrationRef.current = null;
      router.push("/artisan/cabinet");
    } catch (error) {
      if (error instanceof ArtisanApiError) {
        const canRetryStep2 =
          error.code === "invalid_invite_code" ||
          (error.code === "conflict" &&
            (error.status === 409 || error.status === 422));

        if (canRetryStep2) {
          pendingRegistrationRef.current = {
            email: parsedInput.email,
            hasPendingRegistration: true,
          };
        } else {
          pendingRegistrationRef.current = null;
        }
        setSubmitError(error.message);
      } else {
        pendingRegistrationRef.current = null;
        setSubmitError(
          "Не вдалося завершити реєстрацію. Спробуйте ще раз за хвилину.",
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="page-section page-section--spacious">
      <div className="page-shell artisan-auth">
        <header className="artisan-auth__intro">
          <p className="artisan-cabinet__eyebrow">Кабінет майстра</p>
          <h1>Реєстрація кабінету майстра</h1>
          <p className="artisan-auth__lead">
            Створіть власний простір майстерні на Life-MP, щоб керувати
            профілем, додавати вироби чи послуги та надсилати їх на дбайливу
            модерацію.
          </p>
        </header>

        <form
          className="artisan-auth__card artisan-auth__form"
          aria-label="Форма реєстрації кабінету майстра"
          noValidate
          onSubmit={handleSubmit}
        >
          <fieldset className="artisan-auth__fieldset">
            <legend className="artisan-auth__legend">Дані для входу</legend>
            <div className="artisan-auth__grid">
              <div className="form-group artisan-auth__full">
                <label
                  htmlFor="artisan-register-invite-code"
                  className="artisan-cabinet__label"
                >
                  Код запрошення (закрита бета){" "}
                  <span className="artisan-cabinet__required">*</span>
                </label>
                <input
                  id="artisan-register-invite-code"
                  type="text"
                  autoComplete="off"
                  required
                  maxLength={128}
                  className="artisan-cabinet__control"
                  placeholder="Наприклад, LIFE-BETA-2026"
                  value={form.inviteCode}
                  onChange={(e) => updateField("inviteCode", e.target.value)}
                  aria-invalid={errors.inviteCode ? "true" : undefined}
                  aria-describedby={
                    errors.inviteCode
                      ? "artisan-register-invite-code-error artisan-register-invite-code-hint"
                      : "artisan-register-invite-code-hint"
                  }
                />
                <p
                  id="artisan-register-invite-code-hint"
                  className="artisan-cabinet__hint"
                >
                  Реєстрація наразі відкрита за запрошеннями для майстрів першої
                  хвилі. Якщо у вас ще немає коду — подайте заявку на сторінці{" "}
                  <Link href="/join-as-artisan" className="text-link">
                    «Стати майстром»
                  </Link>
                  .
                </p>
                {errors.inviteCode ? (
                  <p
                    id="artisan-register-invite-code-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.inviteCode}
                  </p>
                ) : null}
              </div>

              <div className="form-group artisan-auth__full">
                <label
                  htmlFor="artisan-reg-email"
                  className="artisan-cabinet__label"
                >
                  Електронна пошта{" "}
                  <span className="artisan-cabinet__required">*</span>
                </label>
                <input
                  id="artisan-reg-email"
                  type="email"
                  autoComplete="email"
                  required
                  className="artisan-cabinet__control"
                  placeholder="master@example.ua"
                  value={form.email}
                  onChange={(e) => updateField("email", e.target.value)}
                  aria-invalid={errors.email ? "true" : undefined}
                  aria-describedby={
                    errors.email ? "artisan-reg-email-error" : undefined
                  }
                />
                {errors.email ? (
                  <p
                    id="artisan-reg-email-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.email}
                  </p>
                ) : null}
              </div>

              <div className="form-group">
                <label
                  htmlFor="artisan-reg-password"
                  className="artisan-cabinet__label"
                >
                  Пароль <span className="artisan-cabinet__required">*</span>
                </label>
                <input
                  id="artisan-reg-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  className="artisan-cabinet__control"
                  placeholder="Щонайменше 8 символів"
                  value={form.password}
                  onChange={(e) => updateField("password", e.target.value)}
                  aria-invalid={errors.password ? "true" : undefined}
                  aria-describedby={
                    errors.password ? "artisan-reg-password-error" : undefined
                  }
                />
                {errors.password ? (
                  <p
                    id="artisan-reg-password-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.password}
                  </p>
                ) : null}
              </div>

              <div className="form-group">
                <label
                  htmlFor="artisan-reg-password-confirm"
                  className="artisan-cabinet__label"
                >
                  Підтвердження пароля{" "}
                  <span className="artisan-cabinet__required">*</span>
                </label>
                <input
                  id="artisan-reg-password-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  className="artisan-cabinet__control"
                  placeholder="Повторіть пароль"
                  value={form.passwordConfirm}
                  onChange={(e) =>
                    updateField("passwordConfirm", e.target.value)
                  }
                  aria-invalid={errors.passwordConfirm ? "true" : undefined}
                  aria-describedby={
                    errors.passwordConfirm
                      ? "artisan-reg-password-confirm-error"
                      : undefined
                  }
                />
                {errors.passwordConfirm ? (
                  <p
                    id="artisan-reg-password-confirm-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.passwordConfirm}
                  </p>
                ) : null}
              </div>
            </div>
          </fieldset>

          <fieldset className="artisan-auth__fieldset">
            <legend className="artisan-auth__legend">Про майстерню</legend>
            <div className="artisan-auth__grid">
              <div className="form-group">
                <label
                  htmlFor="artisan-reg-workshop"
                  className="artisan-cabinet__label"
                >
                  Назва майстерні або бренду{" "}
                  <span className="artisan-cabinet__required">*</span>
                </label>
                <input
                  id="artisan-reg-workshop"
                  type="text"
                  required
                  maxLength={100}
                  className="artisan-cabinet__control"
                  placeholder="Майстерня «Глина та Світло»"
                  value={form.workshopName}
                  onChange={(e) => updateField("workshopName", e.target.value)}
                  aria-invalid={errors.workshopName ? "true" : undefined}
                  aria-describedby={
                    errors.workshopName
                      ? "artisan-reg-workshop-error"
                      : undefined
                  }
                />
                {errors.workshopName ? (
                  <p
                    id="artisan-reg-workshop-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.workshopName}
                  </p>
                ) : null}
              </div>

              <div className="form-group">
                <label
                  htmlFor="artisan-reg-display-name"
                  className="artisan-cabinet__label"
                >
                  Ім’я майстра{" "}
                  <span className="artisan-cabinet__required">*</span>
                </label>
                <input
                  id="artisan-reg-display-name"
                  type="text"
                  required
                  maxLength={100}
                  className="artisan-cabinet__control"
                  placeholder="Олена Ковальчук"
                  value={form.displayName}
                  onChange={(e) => updateField("displayName", e.target.value)}
                  aria-invalid={errors.displayName ? "true" : undefined}
                  aria-describedby={
                    errors.displayName
                      ? "artisan-reg-display-name-error"
                      : undefined
                  }
                />
                {errors.displayName ? (
                  <p
                    id="artisan-reg-display-name-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.displayName}
                  </p>
                ) : null}
              </div>

              <div className="form-group">
                <label
                  htmlFor="artisan-reg-handle"
                  className="artisan-cabinet__label"
                >
                  Коротка адреса майстерні (необов’язково)
                </label>
                <input
                  id="artisan-reg-handle"
                  type="text"
                  maxLength={60}
                  className="artisan-cabinet__control"
                  placeholder="hlyna-ta-svitlo"
                  value={form.handle}
                  onChange={(e) => updateField("handle", e.target.value)}
                  aria-invalid={errors.handle ? "true" : undefined}
                  aria-describedby={
                    errors.handle
                      ? "artisan-reg-handle-error"
                      : "artisan-reg-handle-hint"
                  }
                />
                <p
                  id="artisan-reg-handle-hint"
                  className="artisan-cabinet__hint"
                >
                  Латинські малі літери, цифри та дефіс. Якщо не вказати —
                  створиться автоматично.
                </p>
                {errors.handle ? (
                  <p
                    id="artisan-reg-handle-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.handle}
                  </p>
                ) : null}
              </div>

              <div className="form-group">
                <label
                  htmlFor="artisan-reg-location"
                  className="artisan-cabinet__label"
                >
                  Місто або регіон (необов’язково)
                </label>
                <input
                  id="artisan-reg-location"
                  type="text"
                  maxLength={120}
                  className="artisan-cabinet__control"
                  placeholder="Львів"
                  value={form.location}
                  onChange={(e) => updateField("location", e.target.value)}
                  aria-invalid={errors.location ? "true" : undefined}
                  aria-describedby={
                    errors.location ? "artisan-reg-location-error" : undefined
                  }
                />
                {errors.location ? (
                  <p
                    id="artisan-reg-location-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.location}
                  </p>
                ) : null}
              </div>

              <div className="form-group artisan-auth__full">
                <label
                  htmlFor="artisan-reg-summary"
                  className="artisan-cabinet__label"
                >
                  Коротко про ремесло та матеріали (необов’язково)
                </label>
                <textarea
                  id="artisan-reg-summary"
                  maxLength={1000}
                  rows={3}
                  className="artisan-cabinet__control artisan-cabinet__textarea"
                  placeholder="Розкажіть про ваші вироби, натуральні матеріали чи майстер-класи..."
                  value={form.summary}
                  onChange={(e) => updateField("summary", e.target.value)}
                  aria-invalid={errors.summary ? "true" : undefined}
                  aria-describedby={
                    errors.summary ? "artisan-reg-summary-error" : undefined
                  }
                />
                {errors.summary ? (
                  <p
                    id="artisan-reg-summary-error"
                    className="artisan-cabinet__field-error"
                  >
                    {errors.summary}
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
              Ваші реєстраційні дані (електронна пошта, ім’я майстра, інформація
              про майстерню) обробляються командою Life-MP виключно для надання
              доступу до кабінету майстра, модерації виробів та зв’язку щодо
              роботи платформи відповідно до Закону України «Про захист
              персональних даних». Усі нові вироби та послуги публікуються лише
              після перевірки.
            </p>
          </aside>

          <div className="artisan-auth__consents">
            <div className="form-group">
              <label
                htmlFor="artisan-reg-terms"
                className="artisan-cabinet__checkbox"
              >
                <input
                  id="artisan-reg-terms"
                  type="checkbox"
                  checked={form.acceptedTerms}
                  onChange={(e) =>
                    updateField("acceptedTerms", e.target.checked)
                  }
                  aria-invalid={errors.acceptedTerms ? "true" : undefined}
                  aria-describedby={
                    errors.acceptedTerms ? "artisan-reg-terms-error" : undefined
                  }
                />
                <span>
                  Я підтверджую дотримання правил спільноти майстрів Life-MP,
                  чесного складу та авторського походження виробів.{" "}
                  <span className="artisan-cabinet__required">*</span>
                </span>
              </label>
              {errors.acceptedTerms ? (
                <p
                  id="artisan-reg-terms-error"
                  className="artisan-cabinet__field-error"
                >
                  {errors.acceptedTerms}
                </p>
              ) : null}
            </div>

            <div className="form-group">
              <label
                htmlFor="artisan-reg-privacy"
                className="artisan-cabinet__checkbox"
              >
                <input
                  id="artisan-reg-privacy"
                  type="checkbox"
                  checked={form.acceptedPrivacy}
                  onChange={(e) =>
                    updateField("acceptedPrivacy", e.target.checked)
                  }
                  aria-invalid={errors.acceptedPrivacy ? "true" : undefined}
                  aria-describedby={
                    errors.acceptedPrivacy
                      ? "artisan-reg-privacy-error"
                      : undefined
                  }
                />
                <span>
                  Я надаю явну згоду на обробку моїх персональних даних для
                  створення та ведення кабінету майстра відповідно до Закону
                  України «Про захист персональних даних».{" "}
                  <span className="artisan-cabinet__required">*</span>
                </span>
              </label>
              {errors.acceptedPrivacy ? (
                <p
                  id="artisan-reg-privacy-error"
                  className="artisan-cabinet__field-error"
                >
                  {errors.acceptedPrivacy}
                </p>
              ) : null}
            </div>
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
              {isSubmitting
                ? "Створюємо кабінет..."
                : "Зареєструвати кабінет майстра"}
            </button>
          </div>

          <div className="artisan-auth__links">
            <p>
              Вже маєте кабінет?{" "}
              <Link href="/artisan/login" className="text-link">
                Увійти
              </Link>
            </p>
            <p>
              Хочете спершу подати ознайомчу анкету без створення кабінету?{" "}
              <Link href="/join-as-artisan" className="text-link">
                Стати майстром
              </Link>
            </p>
          </div>
        </form>
      </div>
    </section>
  );
}
