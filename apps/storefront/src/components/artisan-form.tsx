"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import {
  focusFirstInvalidField,
  VALIDATION_SUMMARY_MESSAGE,
} from "../lib/form-validation-scroll";
import {
  artisanApplicationSchema,
  categoryOptions,
  type ArtisanApplicationInput,
  type ArtisanCategory,
} from "../schema/artisan-application";

type FormErrors = Partial<Record<keyof ArtisanApplicationInput, string>>;

const APPLICATION_FIELD_ORDER = [
  { field: "name", id: "artisan-name" },
  { field: "workshopName", id: "artisan-workshop" },
  { field: "category", id: "artisan-category" },
  { field: "description", id: "artisan-desc" },
  { field: "email", id: "artisan-email" },
  { field: "phone", id: "artisan-phone" },
  { field: "portfolioUrl", id: "artisan-portfolio" },
  { field: "acceptedTerms", id: "artisan-terms" },
  { field: "acceptedPrivacy", id: "artisan-privacy" },
] as const;

export function ArtisanForm() {
  const [formData, setFormData] = useState<{
    name: string;
    workshopName: string;
    category: ArtisanCategory | "";
    description: string;
    email: string;
    phone: string;
    portfolioUrl: string;
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
  }>({
    name: "",
    workshopName: "",
    category: "",
    description: "",
    email: "",
    phone: "",
    portfolioUrl: "",
    acceptedTerms: false,
    acceptedPrivacy: false,
  });

  const [errors, setErrors] = useState<FormErrors>({});
  const [submittedState, setSubmittedState] = useState<{
    data: ArtisanApplicationInput;
    applicationId: string | null;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const handleChange = (
    field: keyof typeof formData,
    value: string | boolean,
  ) => {
    if (submitError === VALIDATION_SUMMARY_MESSAGE) {
      setSubmitError(null);
    }
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitError(null);

    const result = artisanApplicationSchema.safeParse(formData);

    if (!result.success) {
      const fieldErrors: FormErrors = {};
      for (const issue of result.error.issues) {
        const fieldName = issue.path[0] as keyof ArtisanApplicationInput;
        if (fieldName && !fieldErrors[fieldName]) {
          fieldErrors[fieldName] = issue.message;
        }
      }
      setErrors(fieldErrors);
      setSubmitError(VALIDATION_SUMMARY_MESSAGE);
      focusFirstInvalidField(
        e.currentTarget,
        fieldErrors,
        APPLICATION_FIELD_ORDER,
      );
      return;
    }

    setErrors({});
    setIsSubmitting(true);

    try {
      const medusaUrl = (
        process.env["NEXT_PUBLIC_MEDUSA_API_URL"] || "/api"
      ).replace(/\/+$/, "");
      const payload = {
        name: result.data.name,
        workshop_name: result.data.workshopName,
        category: result.data.category,
        description: result.data.description,
        email: result.data.email,
        phone: result.data.phone,
        portfolio_url: result.data.portfolioUrl || null,
        accepted_terms: true,
        accepted_privacy_policy: true,
      };

      const res = await fetch(`${medusaUrl}/public/artisan-applications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });

      if (res.status === 201) {
        const responseData = (await res.json().catch(() => null)) as {
          artisan_application?: { id?: string };
        } | null;
        setSubmittedState({
          data: result.data,
          applicationId: responseData?.artisan_application?.id ?? null,
        });
      } else if (res.status === 400) {
        setSubmitError(
          "Перевірте правильність заповнення полів анкети та спробуйте ще раз.",
        );
      } else if (res.status === 429) {
        setSubmitError(
          "Забагато спроб надсилання. Будь ласка, зачекайте кілька хвилин і спробуйте знову.",
        );
      } else {
        setSubmitError(
          "Не вдалося надіслати заявку через тимчасову помилку сервера. Будь ласка, спробуйте ще раз за хвилину.",
        );
      }
    } catch {
      setSubmitError(
        "Не вдалося з'єднатися із сервером для збереження заявки. Перевірте інтернет-з'єднання та спробуйте ще раз.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };
  const handleReset = () => {
    setFormData({
      name: "",
      workshopName: "",
      category: "",
      description: "",
      email: "",
      phone: "",
      portfolioUrl: "",
      acceptedTerms: false,
      acceptedPrivacy: false,
    });
    setErrors({});
    setSubmitError(null);
    setSubmittedState(null);
  };

  if (submittedState) {
    const { data: submittedData, applicationId } = submittedState;
    const selectedCategoryLabel =
      categoryOptions.find((c) => c.value === submittedData.category)?.label ??
      submittedData.category;
    return (
      <div className="artisan-form-success card" style={{ padding: "2rem" }}>
        <div style={{ textAlign: "center", marginBottom: "1.5rem" }}>
          <span style={{ fontSize: "3rem" }} role="img" aria-label="Успіх">
            🎉
          </span>
          <h2
            style={{
              fontSize: "1.5rem",
              marginTop: "0.75rem",
              marginBottom: "0.5rem",
              color: "var(--color-primary-strong)",
            }}
          >
            Заявку успішно прийнято на модерацію!
          </h2>
          <p
            style={{
              color: "var(--color-ink-muted)",
              maxWidth: "36rem",
              margin: "0 auto",
            }}
          >
            Дякуємо за прагнення стати частиною спільноти українських майстерень
            ЛАЙФ. Ми ознайомимося з вашими роботами та зв&apos;яжемося з вами.
          </p>
        </div>

        <div
          style={{
            backgroundColor: "var(--color-canvas)",
            border: "1px solid var(--color-border)",
            borderRadius: "var(--radius-sm)",
            padding: "1.25rem",
            marginBottom: "1.5rem",
          }}
        >
          <h3
            style={{
              fontSize: "1.1rem",
              marginBottom: "0.75rem",
              color: "var(--color-ink)",
            }}
          >
            Підсумок вашої заявки:
          </h3>
          <dl className="data-list">
            {applicationId && (
              <div className="data-list__item">
                <dt className="data-list__label">Номер заявки</dt>
                <dd className="data-list__value">{applicationId}</dd>
              </div>
            )}
            <div className="data-list__item">
              <dt className="data-list__label">Майстер</dt>
              <dd className="data-list__value">{submittedData.name}</dd>
            </div>
            <div className="data-list__item">
              <dt className="data-list__label">Майстерня / Бренд</dt>
              <dd className="data-list__value">{submittedData.workshopName}</dd>
            </div>
            <div className="data-list__item">
              <dt className="data-list__label">Категорія</dt>
              <dd className="data-list__value">{selectedCategoryLabel}</dd>
            </div>
            <div className="data-list__item">
              <dt className="data-list__label">Email для зв&apos;язку</dt>
              <dd className="data-list__value">{submittedData.email}</dd>
            </div>
            <div className="data-list__item">
              <dt className="data-list__label">Телефон</dt>
              <dd className="data-list__value">{submittedData.phone}</dd>
            </div>
            {submittedData.portfolioUrl && (
              <div className="data-list__item">
                <dt className="data-list__label">Портфоліо / Соцмережі</dt>
                <dd className="data-list__value">
                  {submittedData.portfolioUrl}
                </dd>
              </div>
            )}
          </dl>
        </div>

        <aside className="notice" style={{ marginBottom: "1.5rem" }}>
          <h4 className="notice__title">Заявку передано на модерацію</h4>
          <p>
            Заявку зареєстровано в черзі перевірки команди ЛАЙФ зі статусом
            «Очікує розгляду». Контактні дані використовуються виключно для
            зв&apos;язку щодо модерації; жодні вироби не публікуються в каталозі
            автоматично до завершення ручної перевірки.
          </p>
        </aside>
        <div
          style={{
            display: "flex",
            gap: "1rem",
            flexWrap: "wrap",
            justifyContent: "center",
          }}
        >
          <button
            type="button"
            onClick={handleReset}
            className="button button--secondary"
          >
            Подати ще одну заявку
          </button>
          <Link href="/catalog" className="button button--primary">
            Перейти до каталогу
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form
      method="post"
      onSubmit={handleSubmit}
      noValidate
      className="card artisan-form"
      style={{
        padding: "2rem",
        display: "flex",
        flexDirection: "column",
        gap: "1.5rem",
      }}
      aria-label="Форма реєстрації майстерні"
    >
      <div>
        <h2
          style={{
            fontSize: "1.25rem",
            marginBottom: "0.25rem",
            color: "var(--color-ink)",
          }}
        >
          Анкета майстерні
        </h2>
        <p style={{ color: "var(--color-ink-muted)", fontSize: "0.9rem" }}>
          Заповніть інформацію про ваше ремесло для проходження модерації та
          знайомства зі спільнотою.
        </p>
      </div>

      {/* Name */}
      <div className="form-group">
        <label
          htmlFor="artisan-name"
          style={{
            display: "block",
            fontWeight: "600",
            marginBottom: "0.35rem",
            fontSize: "0.9rem",
          }}
        >
          Ім&apos;я та прізвище майстра{" "}
          <span style={{ color: "var(--color-critical, #b3261e)" }}>*</span>
        </label>
        <input
          id="artisan-name"
          type="text"
          value={formData.name}
          onChange={(e) => handleChange("name", e.target.value)}
          placeholder="Олена Ковальчук"
          className="artisan-form__input"
          aria-invalid={Boolean(errors.name)}
          aria-describedby={errors.name ? "name-error" : undefined}
        />
        {errors.name && (
          <p
            id="name-error"
            style={{
              color: "var(--color-critical, #b3261e)",
              fontSize: "0.85rem",
              marginTop: "0.25rem",
            }}
          >
            {errors.name}
          </p>
        )}
      </div>

      {/* Workshop Name */}
      <div className="form-group">
        <label
          htmlFor="artisan-workshop"
          style={{
            display: "block",
            fontWeight: "600",
            marginBottom: "0.35rem",
            fontSize: "0.9rem",
          }}
        >
          Назва майстерні чи бренду{" "}
          <span style={{ color: "var(--color-critical, #b3261e)" }}>*</span>
        </label>
        <input
          id="artisan-workshop"
          type="text"
          value={formData.workshopName}
          onChange={(e) => handleChange("workshopName", e.target.value)}
          placeholder="Майстерня «Глина та Світло»"
          className="artisan-form__input"
          aria-invalid={Boolean(errors.workshopName)}
          aria-describedby={errors.workshopName ? "workshop-error" : undefined}
        />
        {errors.workshopName && (
          <p
            id="workshop-error"
            style={{
              color: "var(--color-critical, #b3261e)",
              fontSize: "0.85rem",
              marginTop: "0.25rem",
            }}
          >
            {errors.workshopName}
          </p>
        )}
      </div>

      {/* Category */}
      <div className="form-group">
        <label
          htmlFor="artisan-category"
          style={{
            display: "block",
            fontWeight: "600",
            marginBottom: "0.35rem",
            fontSize: "0.9rem",
          }}
        >
          Основна категорія виробів або послуг{" "}
          <span style={{ color: "var(--color-critical, #b3261e)" }}>*</span>
        </label>
        <select
          id="artisan-category"
          value={formData.category}
          onChange={(e) =>
            handleChange("category", e.target.value as ArtisanCategory)
          }
          className="artisan-form__input"
          aria-invalid={Boolean(errors.category)}
          aria-describedby={errors.category ? "category-error" : undefined}
        >
          <option value="">-- Оберіть категорію --</option>
          {categoryOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {errors.category && (
          <p
            id="category-error"
            style={{
              color: "var(--color-critical, #b3261e)",
              fontSize: "0.85rem",
              marginTop: "0.25rem",
            }}
          >
            {errors.category}
          </p>
        )}
      </div>

      {/* Description */}
      <div className="form-group">
        <label
          htmlFor="artisan-desc"
          style={{
            display: "block",
            fontWeight: "600",
            marginBottom: "0.35rem",
            fontSize: "0.9rem",
          }}
        >
          Опис виробів, послуг, техніки та матеріалів{" "}
          <span style={{ color: "var(--color-critical, #b3261e)" }}>*</span>
        </label>
        <textarea
          id="artisan-desc"
          value={formData.description}
          onChange={(e) => handleChange("description", e.target.value)}
          placeholder="Створюємо авторську кераміку з карпатської глини або проводимо практичні майстер-класи з гончарства..."
          rows={4}
          className="artisan-form__input"
          style={{ resize: "vertical", fontFamily: "inherit" }}
          aria-invalid={Boolean(errors.description)}
          aria-describedby={errors.description ? "desc-error" : undefined}
        />
        {errors.description && (
          <p
            id="desc-error"
            style={{
              color: "var(--color-critical, #b3261e)",
              fontSize: "0.85rem",
              marginTop: "0.25rem",
            }}
          >
            {errors.description}
          </p>
        )}
      </div>

      {/* Contacts Grid */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(14rem, 1fr))",
          gap: "1rem",
        }}
      >
        {/* Email */}
        <div className="form-group">
          <label
            htmlFor="artisan-email"
            style={{
              display: "block",
              fontWeight: "600",
              marginBottom: "0.35rem",
              fontSize: "0.9rem",
            }}
          >
            Контактний Email{" "}
            <span style={{ color: "var(--color-critical, #b3261e)" }}>*</span>
          </label>
          <input
            id="artisan-email"
            type="email"
            value={formData.email}
            onChange={(e) => handleChange("email", e.target.value)}
            placeholder="master@example.ua"
            className="artisan-form__input"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "email-error" : undefined}
          />
          {errors.email && (
            <p
              id="email-error"
              style={{
                color: "var(--color-critical, #b3261e)",
                fontSize: "0.85rem",
                marginTop: "0.25rem",
              }}
            >
              {errors.email}
            </p>
          )}
        </div>

        {/* Phone */}
        <div className="form-group">
          <label
            htmlFor="artisan-phone"
            style={{
              display: "block",
              fontWeight: "600",
              marginBottom: "0.35rem",
              fontSize: "0.9rem",
            }}
          >
            Телефон{" "}
            <span style={{ color: "var(--color-critical, #b3261e)" }}>*</span>
          </label>
          <input
            id="artisan-phone"
            type="tel"
            value={formData.phone}
            onChange={(e) => handleChange("phone", e.target.value)}
            placeholder="+380 67 123 45 67"
            className="artisan-form__input"
            aria-invalid={Boolean(errors.phone)}
            aria-describedby={errors.phone ? "phone-error" : undefined}
          />
          {errors.phone && (
            <p
              id="phone-error"
              style={{
                color: "var(--color-critical, #b3261e)",
                fontSize: "0.85rem",
                marginTop: "0.25rem",
              }}
            >
              {errors.phone}
            </p>
          )}
        </div>
      </div>

      {/* Portfolio URL */}
      <div className="form-group">
        <label
          htmlFor="artisan-portfolio"
          style={{
            display: "block",
            fontWeight: "600",
            marginBottom: "0.35rem",
            fontSize: "0.9rem",
          }}
        >
          Посилання на портфоліо чи соцмережі (необов&apos;язково)
        </label>
        <input
          id="artisan-portfolio"
          type="text"
          value={formData.portfolioUrl}
          onChange={(e) => handleChange("portfolioUrl", e.target.value)}
          placeholder="https://instagram.com/craft_workshop або @craft_workshop"
          className="artisan-form__input"
          aria-invalid={Boolean(errors.portfolioUrl)}
          aria-describedby={errors.portfolioUrl ? "portfolio-error" : undefined}
        />
        {errors.portfolioUrl && (
          <p
            id="portfolio-error"
            style={{
              color: "var(--color-critical, #b3261e)",
              fontSize: "0.85rem",
              marginTop: "0.25rem",
            }}
          >
            {errors.portfolioUrl}
          </p>
        )}
      </div>

      {/* Terms Checkbox */}
      <div className="form-group" style={{ marginTop: "0.5rem" }}>
        <label
          htmlFor="artisan-terms"
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: "0.6rem",
            cursor: "pointer",
            fontSize: "0.9rem",
            color: "var(--color-ink)",
          }}
        >
          <input
            id="artisan-terms"
            type="checkbox"
            checked={formData.acceptedTerms}
            onChange={(e) => handleChange("acceptedTerms", e.target.checked)}
            style={{ marginTop: "0.2rem" }}
            aria-invalid={Boolean(errors.acceptedTerms)}
            aria-describedby={errors.acceptedTerms ? "terms-error" : undefined}
          />
          <span>
            Я підтверджую, що всі вироби виготовляються в Україні з дотриманням
            принципів натуральності, чесного складу та авторського ремесла.{" "}
            <span style={{ color: "var(--color-critical, #b3261e)" }}>*</span>
          </span>
        </label>
        {errors.acceptedTerms && (
          <p
            id="terms-error"
            style={{
              color: "var(--color-critical, #b3261e)",
              fontSize: "0.85rem",
              marginTop: "0.25rem",
              marginLeft: "1.6rem",
            }}
          >
            {errors.acceptedTerms}
          </p>
        )}
      </div>

      {/* Personal Data Notice & Privacy Consent */}
      <aside
        className="notice"
        aria-label="Повідомлення про обробку персональних даних"
        style={{ margin: 0 }}
      >
        <h3 className="notice__title" style={{ fontSize: "0.95rem" }}>
          Обробка персональних даних
        </h3>
        <p style={{ fontSize: "0.88rem", margin: 0 }}>
          Зазначені у формі контактні дані (ім&apos;я та прізвище, email, номер
          телефону, опис майстерні та посилання на портфоліо) разом із фактом і
          часом надання згоди зберігаються на сервері ЛАЙФ у черзі модерації
          виключно для розгляду заявки та зворотного зв&apos;язку щодо
          онбордингу. Дані не публікуються у відкритому каталозі автоматично.
          Детальніше —{" "}
          <Link href="/privacy">
            Політика конфіденційності та обробники даних
          </Link>
          .
        </p>
      </aside>

      <div className="form-group">
        <label
          htmlFor="artisan-privacy"
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: "0.6rem",
            cursor: "pointer",
            fontSize: "0.9rem",
            color: "var(--color-ink)",
          }}
        >
          <input
            id="artisan-privacy"
            type="checkbox"
            checked={formData.acceptedPrivacy}
            onChange={(e) => handleChange("acceptedPrivacy", e.target.checked)}
            style={{ marginTop: "0.2rem" }}
            aria-invalid={Boolean(errors.acceptedPrivacy)}
            aria-describedby={
              errors.acceptedPrivacy ? "privacy-error" : undefined
            }
          />
          <span>
            Я надаю явну згоду на обробку зазначених персональних даних
            (ім&apos;я, email, телефон) для розгляду моєї заявки майстра
            командою ЛАЙФ відповідно до Закону України «Про захист персональних
            даних».{" "}
            <span style={{ color: "var(--color-critical, #b3261e)" }}>*</span>
          </span>
        </label>
        {errors.acceptedPrivacy && (
          <p
            id="privacy-error"
            style={{
              color: "var(--color-critical, #b3261e)",
              fontSize: "0.85rem",
              marginTop: "0.25rem",
              marginLeft: "1.6rem",
            }}
          >
            {errors.acceptedPrivacy}
          </p>
        )}
      </div>

      {submitError && (
        <aside
          role="alert"
          className="notice notice--warning"
          style={{ margin: 0 }}
        >
          <p>{submitError}</p>
        </aside>
      )}
      {/* Submit Button */}
      <div style={{ marginTop: "0.75rem" }}>
        <button
          type="submit"
          disabled={isSubmitting}
          className="button button--primary"
          style={{
            width: "100%",
            padding: "0.85rem",
            fontSize: "1rem",
            opacity: isSubmitting ? 0.7 : 1,
          }}
        >
          {isSubmitting ? "Відправка заявки..." : "Подати заявку на модерацію"}
        </button>
      </div>
    </form>
  );
}
