"use client";

import { useCallback, useEffect, useState } from "react";

import {
  formatTeamDate,
  TeamFilter,
  TeamStatusPill,
} from "@/components/team-queue";
import { TeamApiError } from "@/lib/team-api";
import {
  fetchTeamServiceReviews,
  moderateTeamServiceReview,
  type AdminServiceReview,
  type ServiceReviewModerationStatus,
} from "@/lib/team-reviews-api";

const FILTERS: readonly {
  value: ServiceReviewModerationStatus;
  label: string;
}[] = [
  { value: "pending", label: "На перевірці" },
  { value: "approved", label: "Схвалені" },
  { value: "hidden", label: "Приховані" },
];

const STATUS_LABELS: Record<ServiceReviewModerationStatus, string> = {
  pending: "На перевірці",
  approved: "Схвалений",
  hidden: "Прихований",
};

type TeamServiceReviewsPanelProps = {
  onUnauthorized: () => void;
  onChanged?: () => void;
};

export function TeamServiceReviewsPanel({
  onUnauthorized,
  onChanged,
}: TeamServiceReviewsPanelProps) {
  const [filter, setFilter] =
    useState<ServiceReviewModerationStatus>("pending");
  const [reviews, setReviews] = useState<AdminServiceReview[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [rationales, setRationales] = useState<Record<string, string>>({});
  const [rationaleErrors, setRationaleErrors] = useState<
    Record<string, string>
  >({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    async (status: ServiceReviewModerationStatus) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const loaded = await fetchTeamServiceReviews(status);
        setReviews(loaded);
      } catch (error: unknown) {
        if (error instanceof TeamApiError && error.status === 401) {
          onUnauthorized();
          return;
        }
        setLoadError(
          error instanceof TeamApiError
            ? error.message
            : "Не вдалося завантажити відгуки. Спробуйте ще раз.",
        );
      } finally {
        setIsLoading(false);
      }
    },
    [onUnauthorized],
  );

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  async function handleModerate(
    review: AdminServiceReview,
    target: "approved" | "hidden",
  ) {
    if (busyId) return;
    const rationale = (rationales[review.id] ?? "").trim();
    if (rationale.length < 3 || rationale.length > 1000) {
      setRationaleErrors((prev) => ({
        ...prev,
        [review.id]: "Напишіть обґрунтування щонайменше 3 символи (до 1000).",
      }));
      return;
    }
    setRationaleErrors((prev) => {
      const next = { ...prev };
      delete next[review.id];
      return next;
    });
    setBusyId(review.id);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await moderateTeamServiceReview(review.id, {
        target_status: target,
        rationale,
      });
      setReviews((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setRationales((prev) => {
        const next = { ...prev };
        delete next[review.id];
        return next;
      });
      setNotice(
        target === "approved"
          ? "Відгук схвалено та опубліковано."
          : "Відгук приховано.",
      );
      onChanged?.();
      // Refresh so a review that leaves the current filter disappears cleanly.
      await load(filter);
    } catch (error: unknown) {
      if (error instanceof TeamApiError && error.status === 401) {
        onUnauthorized();
        return;
      }
      setActionError(
        error instanceof TeamApiError
          ? error.message
          : "Не вдалося застосувати рішення. Спробуйте ще раз.",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="team-panel team-reviews">
      <div className="notice">
        <p>
          <strong>Відгуки покупців про послуги</strong> публікуємо лише після
          перевірки. Контакти автора не відображаються.
        </p>
      </div>

      <TeamFilter
        label="Фільтр відгуків про послуги"
        options={FILTERS}
        value={filter}
        onChange={(next) => {
          setFilter(next);
          setNotice(null);
          setActionError(null);
        }}
      />

      {notice ? (
        <div className="team-reviews__notice" role="status">
          <p>{notice}</p>
        </div>
      ) : null}
      {actionError ? (
        <p className="notice notice--critical" role="alert">
          {actionError}
        </p>
      ) : null}

      {isLoading ? (
        <p className="team-state" role="status">
          Завантажуємо відгуки…
        </p>
      ) : loadError ? (
        <div className="team-state" role="alert">
          <p>{loadError}</p>
          <button
            type="button"
            className="button button--primary"
            onClick={() => void load(filter)}
          >
            Спробувати ще раз
          </button>
        </div>
      ) : reviews.length === 0 ? (
        <p className="team-state">
          {filter === "pending"
            ? "Нових відгуків на перевірці немає."
            : "Тут поки немає відгуків."}
        </p>
      ) : (
        <ul className="team-reviews__list" aria-label="Відгуки про послуги">
          {reviews.map((review) => {
            const flags = review.compliance_flags ?? [];
            const rationaleId = `team-review-rationale-${review.id}`;
            const errorId = `team-review-rationale-error-${review.id}`;
            const created = formatTeamDate(review.created_at);
            const busy = busyId === review.id;
            return (
              <li key={review.id}>
                <article className="team-card team-reviews__card">
                  <header className="team-card__header">
                    <div className="team-card__title-row">
                      <h3>{review.listing_title || "Послуга"}</h3>
                      <TeamStatusPill
                        status={review.moderation_status}
                        labels={STATUS_LABELS}
                      />
                    </div>
                    <p className="team-card__meta">
                      {review.vendor_name || "Майстерню не вказано"}
                      {created ? ` · ${created}` : ""}
                    </p>
                  </header>

                  {flags.length > 0 ? (
                    <div
                      className="team-reviews__compliance"
                      role="status"
                      aria-label="Позначки комплаєнсу"
                    >
                      <p className="team-reviews__compliance-title">
                        Увага: позначки комплаєнсу
                      </p>
                      <ul className="team-reviews__flag-list">
                        {flags.map((flag) => (
                          <li key={flag} className="team-reviews__flag-pill">
                            {flag}
                          </li>
                        ))}
                      </ul>
                      <p className="team-card__meta">
                        Перевірте текст перед рішенням.
                      </p>
                    </div>
                  ) : null}

                  <p
                    className="service-review__stars"
                    role="img"
                    aria-label={`Оцінка ${review.rating} з 5`}
                  >
                    <span aria-hidden="true">
                      {"★".repeat(review.rating)}
                      {"☆".repeat(Math.max(0, 5 - review.rating))}
                    </span>
                  </p>
                  <p className="team-reviews__body service-review__body">
                    {review.body}
                  </p>
                  <p className="team-card__meta">
                    {review.author_display_name}
                  </p>

                  {review.moderation_reason ? (
                    <p className="team-card__meta">
                      Останнє обґрунтування: {review.moderation_reason}
                    </p>
                  ) : null}

                  {review.moderation_status === "pending" ? (
                    <>
                      <div className="team-reviews__field">
                        <label
                          htmlFor={rationaleId}
                          className="team-reviews__label"
                        >
                          Обґрунтування рішення
                        </label>
                        <textarea
                          id={rationaleId}
                          className="team-reviews__textarea"
                          rows={3}
                          value={rationales[review.id] ?? ""}
                          onChange={(event) =>
                            setRationales((prev) => ({
                              ...prev,
                              [review.id]: event.target.value,
                            }))
                          }
                          placeholder="Чому схвалюєте або приховуєте цей відгук…"
                          minLength={3}
                          maxLength={1000}
                          required
                          aria-invalid={
                            rationaleErrors[review.id] ? true : undefined
                          }
                          aria-describedby={
                            rationaleErrors[review.id] ? errorId : undefined
                          }
                          disabled={busy}
                        />
                        <div className="team-reviews__field-footer">
                          <span>
                            {(rationales[review.id] ?? "").length} / 1000
                          </span>
                        </div>
                        {rationaleErrors[review.id] ? (
                          <p
                            id={errorId}
                            className="team-reviews__error"
                            role="alert"
                          >
                            {rationaleErrors[review.id]}
                          </p>
                        ) : null}
                      </div>

                      <div className="team-card__actions team-reviews__actions">
                        <button
                          type="button"
                          className="button button--primary"
                          disabled={busy}
                          onClick={() =>
                            void handleModerate(review, "approved")
                          }
                        >
                          {busy ? "Застосовуємо…" : "Схвалити"}
                        </button>
                        <button
                          type="button"
                          className="button button--secondary"
                          disabled={busy}
                          onClick={() => void handleModerate(review, "hidden")}
                        >
                          Приховати
                        </button>
                      </div>
                    </>
                  ) : null}
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
