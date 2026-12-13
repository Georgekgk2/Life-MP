"use client";

import { useCallback, useState } from "react";

import { TeamDecisionDialog } from "@/components/team-decision-dialog";
import { TeamPhotoGallery } from "@/components/team-photo-gallery";
import {
  formatTeamDate,
  TeamFilter,
  TeamNoticeBar,
  TeamQueue,
  TeamStatusPill,
} from "@/components/team-queue";
import {
  formatListingParticipation,
  formatListingPrice,
  formatListingServiceFormats,
  formatListingVariantDetails,
} from "@/lib/artisan-listing-display";
import { parseModerationRationale } from "@/lib/moderation-variant";
import { getTeamListings, moderateTeamListing } from "@/lib/team-api";
import { useTeamDecision, useTeamList } from "@/lib/team-hooks";
import { getListingNotice } from "@/showcase/listing-notices";
import { artisanListingTypeLabels } from "@/schema/artisan-cabinet";
import {
  RATIONALE_MAX,
  teamListingActions,
  teamListingStateLabels,
  type TeamListing,
  type TeamListingFilterState,
  type TeamListingModerationResult,
  type TeamListingTargetState,
} from "@/schema/team-portal";
import { vendorCategoryOptions } from "@/schema/vendor-product";

type Filter = TeamListingFilterState | "all";

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: "submitted", label: "Нові" },
  { value: "under_review", label: "На розгляді" },
  { value: "changes_requested", label: "На доопрацюванні" },
  { value: "approved", label: "Схвалені" },
  { value: "all", label: "Усі" },
];

const ACTIONS: Record<
  TeamListingTargetState,
  {
    label: string;
    className: string;
    done: string;
    question: string;
    confirm: string;
  }
> = {
  under_review: {
    label: "Взяти в роботу",
    className: "button--secondary",
    done: "взято в роботу",
    question: "",
    confirm: "",
  },
  approved: {
    label: "Схвалити",
    className: "button--primary",
    done: "схвалено. Перевірте, чи позиція видима на вітрині",
    question: "Схвалити позицію?",
    confirm: "Так, схвалити",
  },
  changes_requested: {
    label: "Повернути на доопрацювання",
    className: "button--secondary",
    done: "повернуто на доопрацювання",
    question: "Повернути на доопрацювання?",
    confirm: "Повернути майстру",
  },
  rejected: {
    label: "Відхилити",
    className: "button--secondary team-button--reject",
    done: "відхилено",
    question: "Відхилити позицію?",
    confirm: "Так, відхилити",
  },
};

type TeamListingsPanelProps = {
  onUnauthorized: () => void;
  onChanged: () => void;
};

export function TeamListingsPanel({
  onUnauthorized,
  onChanged,
}: TeamListingsPanelProps) {
  const [filter, setFilter] = useState<Filter>("submitted");
  const loadPage = useCallback(
    (offset: number) =>
      getTeamListings(filter === "all" ? undefined : filter, offset),
    [filter],
  );
  const list = useTeamList(loadPage, onUnauthorized);

  const decision = useTeamDecision<
    TeamListing,
    TeamListingTargetState,
    TeamListingModerationResult
  >({
    submit: (listing, target, rationale) =>
      moderateTeamListing(listing.id, {
        target_state: target,
        expected_updated_at: listing.updated_at,
        ...(rationale ? { rationale } : {}),
      }),
    onDone: async (listing, target, _rationale, result) => {
      // Rejected listings leave the queue entirely, including the "all" view.
      const staysVisible =
        target === filter || (filter === "all" && target !== "rejected");
      list.updateItem(
        listing.id,
        staysVisible
          ? {
              ...listing,
              state: result.listing.state,
              updated_at: result.listing.updated_at,
            }
          : null,
      );
      await list.reload();
      onChanged();

      const done = `Позицію «${listing.title}» ${ACTIONS[target].done}.`;
      if (target === "under_review") {
        return {
          tone: "success",
          text: `${done} Вона у фільтрі «На розгляді».`,
        };
      }
      return result.notification === "queued"
        ? {
            tone: "success",
            text: `${done} Лист майстру поставлено в чергу на надсилання.`,
          }
        : {
            tone: "warning",
            text: `${done} Лист не надіслано — напишіть майстру особисто.`,
          };
    },
    onStale: () => {
      void list.reload();
      onChanged();
    },
    onUnauthorized,
  });

  const draft = decision.draft;
  const needsRationale =
    draft?.target === "changes_requested" || draft?.target === "rejected";

  return (
    <div className="team-panel">
      <div className="notice">
        <p>
          <strong>Схвалені позиції показуємо покупцям</strong> у каталозі —
          щойно відкрито вітрину.
        </p>
        <p>
          <strong>Перед схваленням перевірте обіцянки про здоров’я.</strong>{" "}
          Якщо в описі є «лікує», «знімає біль», «від безсоння» чи подібне,
          поверніть позицію на доопрацювання.
        </p>
      </div>

      <TeamFilter
        label="Фільтр позицій"
        options={FILTERS}
        value={filter}
        onChange={(next) => {
          decision.dismissNotice();
          setFilter(next);
        }}
      />
      <TeamNoticeBar
        notice={decision.notice}
        noticeRef={decision.noticeRef}
        onDismiss={decision.dismissNotice}
      />

      <TeamQueue
        {...list}
        label="Вироби та послуги"
        emptyText={
          filter === "submitted"
            ? "Нових позицій немає. Усе опрацьовано."
            : "Тут поки немає позицій."
        }
        renderItem={(listing) => (
          <ListingCard
            listing={listing}
            busy={decision.busyId !== null}
            onAction={(target, trigger) => {
              if (target === "under_review") {
                void decision.run(listing, target, "");
              } else {
                decision.open(listing, target, trigger);
              }
            }}
          />
        )}
      />

      {draft ? (
        <TeamDecisionDialog
          title={ACTIONS[draft.target].question}
          confirmLabel={ACTIONS[draft.target].confirm}
          danger={draft.target === "rejected"}
          busy={decision.busyId !== null}
          error={decision.dialogError}
          publicNotice={getListingNotice(draft.item)}
          field={
            needsRationale
              ? {
                  label: "Майстер побачить цей текст",
                  hint:
                    draft.target === "changes_requested"
                      ? "Обов’язково. Напишіть, що саме виправити."
                      : "Обов’язково. Поясніть причину відмови.",
                  maxLength: RATIONALE_MAX,
                  required: true,
                  initialValue: "",
                }
              : undefined
          }
          variants={
            draft.target === "changes_requested"
              ? (draft.item.price_variants ?? undefined)
              : undefined
          }
          onConfirm={(rationale) =>
            void decision.run(draft.item, draft.target, rationale)
          }
          onCancel={decision.cancel}
        >
          <p>
            <strong>{draft.item.title}</strong>
            {draft.item.vendor?.name ? `, ${draft.item.vendor.name}` : ""}.
            Майстру буде надіслано лист про це рішення.
          </p>
          {draft.target === "approved" ? (
            <p>
              Схвалену позицію побачать покупці. Переконайтеся, що в описі немає
              обіцянок про лікування чи здоров’я.
            </p>
          ) : null}
        </TeamDecisionDialog>
      ) : null}
    </div>
  );
}

function ListingCard({
  listing,
  busy,
  onAction,
}: {
  listing: TeamListing;
  busy: boolean;
  onAction: (target: TeamListingTargetState, trigger: HTMLElement) => void;
}) {
  const categoryLabel =
    vendorCategoryOptions.find(
      (option) => option.value === listing.category_slug,
    )?.label ?? "не вказано";
  const formats = formatListingServiceFormats(listing);
  const participation = formatListingParticipation(listing);
  const variants = formatListingVariantDetails(listing);
  const submitted = formatTeamDate(listing.submitted_at);
  const decided = formatTeamDate(listing.latest_decision?.created_at ?? null);
  const actions = teamListingActions(listing.state);

  return (
    <article className="team-card">
      <header className="team-card__header">
        <div className="team-card__title-row">
          <h3>{listing.title}</h3>
          <span
            className={`artisan-cabinet__type-badge artisan-cabinet__type-badge--${listing.listing_type}`}
          >
            {artisanListingTypeLabels[listing.listing_type]}
          </span>
          <TeamStatusPill
            status={listing.state}
            labels={teamListingStateLabels}
          />
        </div>
        <p className="team-card__meta">
          {listing.vendor?.name || "Майстерню не вказано"}
        </p>
        {submitted ? (
          <p className="team-card__meta">Надіслано: {submitted}</p>
        ) : null}
      </header>

      <TeamPhotoGallery
        listingId={listing.id}
        listingTitle={listing.title}
        media={listing.media}
      />

      <dl className="team-card__facts">
        <div>
          <dt>Ціна</dt>
          <dd>{formatListingPrice(listing) ?? "не вказано"}</dd>
        </div>
        <div>
          <dt>Категорія</dt>
          <dd>{categoryLabel}</dd>
        </div>
        {variants.length > 0 ? (
          <div>
            <dt>Варіанти</dt>
            <dd>
              <ul
                className="artisan-cabinet__variants"
                aria-label="Варіанти та ціни"
              >
                {variants.map((variant, index) => (
                  <li key={`${index}-${variant.priceText}`}>
                    {variant.priceText}
                    {variant.description ? (
                      <span className="artisan-cabinet__variant-description">
                        {variant.description}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        {listing.listing_type === "service" ? (
          <>
            <div>
              <dt>Формати проведення</dt>
              <dd>{formats || "не вказано"}</dd>
            </div>
            {participation ? (
              <div>
                <dt>Формат участі</dt>
                <dd>{participation}</dd>
              </div>
            ) : null}
            <div>
              <dt>Тривалість</dt>
              <dd>{listing.duration || "не вказано"}</dd>
            </div>
          </>
        ) : null}
      </dl>

      <p className="team-card__text team-card__description">
        {listing.description}
      </p>

      {listing.automated_flag ? (
        <aside
          className="team-card__note team-card__note--flag"
          aria-label="Автоматична перевірка"
        >
          <p className="team-card__note-title">
            Автоматична перевірка позначила позицію
          </p>
          {listing.automated_flag.reasons.length ? (
            <ul>
              {listing.automated_flag.reasons.map((reason, index) => (
                <li key={`${index}-${reason}`}>{reason}</li>
              ))}
            </ul>
          ) : (
            <p className="team-card__text">Причину не вказано.</p>
          )}
          <p className="team-card__meta">
            Це підказка, а не рішення. Остаточно вирішуєте ви.
          </p>
        </aside>
      ) : null}

      {listing.latest_decision ? (
        <div className="team-card__note">
          <p className="team-card__note-title">
            Останнє рішення:{" "}
            {teamListingStateLabels[listing.latest_decision.to_state] ??
              listing.latest_decision.to_state}
            {decided ? ` · ${decided}` : ""}
          </p>
          {listing.latest_decision.rationale ? (
            <RationaleText rationale={listing.latest_decision.rationale} />
          ) : null}
          {(listing.decision_history?.length ?? 0) > 1 ? (
            <details className="team-decision-history">
              <summary>
                Історія рішень ({listing.decision_history?.length})
              </summary>
              <ol>
                {listing.decision_history?.map((entry, index) => (
                  <li key={`${entry.created_at}-${index}`}>
                    <strong>
                      {teamListingStateLabels[entry.to_state] ?? entry.to_state}
                    </strong>
                    {entry.created_at
                      ? ` · ${formatTeamDate(entry.created_at)}`
                      : ""}
                    {entry.rationale ? (
                      <RationaleText rationale={entry.rationale} />
                    ) : null}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </div>
      ) : null}

      {actions.length > 0 ? (
        <div className="team-card__actions">
          {actions.map((target) => (
            <button
              key={target}
              type="button"
              className={`button ${ACTIONS[target].className}`}
              aria-label={`${ACTIONS[target].label}: ${listing.title}`}
              disabled={busy}
              onClick={(event) => onAction(target, event.currentTarget)}
            >
              {ACTIONS[target].label}
            </button>
          ))}
        </div>
      ) : listing.state === "changes_requested" ? (
        <p className="team-card__meta">Чекаємо на зміни від майстра.</p>
      ) : null}
    </article>
  );
}

/** Shows a variant-addressed note's first line apart from the explanation. */
export function RationaleText({ rationale }: { rationale: string }) {
  const parsed = parseModerationRationale(rationale);
  if (!parsed) return <p className="team-card__text">{rationale}</p>;
  return (
    <p className="team-card__text">
      <strong>{parsed.header}</strong>
      {parsed.body ? (
        <>
          <br />
          {parsed.body}
        </>
      ) : null}
    </p>
  );
}
