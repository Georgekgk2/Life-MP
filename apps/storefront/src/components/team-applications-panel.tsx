"use client";

import { useCallback, useState } from "react";

import { TeamDecisionDialog } from "@/components/team-decision-dialog";
import {
  formatTeamDate,
  TeamFilter,
  TeamNoticeBar,
  TeamQueue,
  TeamStatusPill,
} from "@/components/team-queue";
import { getTeamApplications, reviewTeamApplication } from "@/lib/team-api";
import { useTeamDecision, useTeamList } from "@/lib/team-hooks";
import { categoryOptions } from "@/schema/artisan-application";
import {
  REVIEWER_NOTES_MAX,
  teamApplicationActions,
  teamApplicationStatusLabels,
  toSafeHttpUrl,
  type TeamApplication,
  type TeamApplicationStatus,
  type TeamApplicationTargetStatus,
} from "@/schema/team-portal";

type Filter = TeamApplicationStatus | "all";

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: "pending", label: "Нові" },
  { value: "under_review", label: "На розгляді" },
  { value: "approved", label: "Схвалені" },
  { value: "rejected", label: "Відхилені" },
  { value: "all", label: "Усі" },
];

const ACTIONS: Record<
  TeamApplicationTargetStatus,
  { label: string; className: string; done: string }
> = {
  under_review: {
    label: "Взяти в роботу",
    className: "button--secondary",
    done: "взято в роботу",
  },
  approved: {
    label: "Схвалити",
    className: "button--primary",
    done: "схвалено",
  },
  rejected: {
    label: "Відхилити",
    className: "button--secondary team-button--reject",
    done: "відхилено",
  },
};

type TeamApplicationsPanelProps = {
  onUnauthorized: () => void;
  onChanged: () => void;
};

export function TeamApplicationsPanel({
  onUnauthorized,
  onChanged,
}: TeamApplicationsPanelProps) {
  const [filter, setFilter] = useState<Filter>("pending");
  const loadPage = useCallback(
    (offset: number) =>
      getTeamApplications(filter === "all" ? undefined : filter, offset),
    [filter],
  );
  const list = useTeamList(loadPage, onUnauthorized);

  const decision = useTeamDecision<
    TeamApplication,
    TeamApplicationTargetStatus
  >({
    submit: (application, status, notes) =>
      reviewTeamApplication(application.id, {
        status,
        ...(notes ? { reviewer_notes: notes } : {}),
      }),
    onDone: (application, status, notes, notification) => {
      list.updateItem(
        application.id,
        filter === "all" || filter === status
          ? { ...application, status, reviewer_notes: notes || null }
          : null,
      );
      onChanged();

      const done = `Заявку «${application.workshop_name}» ${ACTIONS[status].done}.`;
      if (status === "under_review") {
        return {
          tone: "success",
          text: `${done} Вона у фільтрі «На розгляді».`,
        };
      }
      return notification === "queued"
        ? {
            tone: "success",
            text: `${done} Лист майстру поставлено в чергу на надсилання.`,
          }
        : {
            tone: "warning",
            text: `${done} Лист не надіслано — напишіть майстру особисто${application.email ? `: ${application.email}` : ""}.`,
          };
    },
    onStale: () => {
      void list.reload();
      onChanged();
    },
    onUnauthorized,
  });

  const draft = decision.draft;

  return (
    <div className="team-panel">
      <TeamFilter
        label="Фільтр заявок"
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
        label="Заявки майстрів"
        emptyText={
          filter === "pending"
            ? "Нових заявок немає. Усе опрацьовано."
            : "Тут поки немає заявок."
        }
        renderItem={(application) => (
          <ApplicationCard
            application={application}
            busy={decision.busyId !== null}
            onAction={(status, trigger) => {
              if (status === "under_review") {
                // No letter is sent here, so there is nothing to confirm. The
                // existing note goes along: omitting it would erase it.
                void decision.run(
                  application,
                  status,
                  application.reviewer_notes ?? "",
                );
              } else {
                decision.open(application, status, trigger);
              }
            }}
          />
        )}
      />

      {draft ? (
        <TeamDecisionDialog
          title={
            draft.target === "approved"
              ? "Схвалити заявку?"
              : "Відхилити заявку?"
          }
          confirmLabel={
            draft.target === "approved" ? "Так, схвалити" : "Так, відхилити"
          }
          danger={draft.target === "rejected"}
          busy={decision.busyId !== null}
          error={decision.dialogError}
          field={{
            label: "Внутрішня нотатка — майстер її не побачить",
            hint: "Необов’язково. Нотатку бачить лише команда.",
            maxLength: REVIEWER_NOTES_MAX,
            required: false,
            initialValue: draft.item.reviewer_notes ?? "",
          }}
          onConfirm={(notes) =>
            void decision.run(draft.item, draft.target, notes)
          }
          onCancel={decision.cancel}
        >
          <p>
            <strong>{draft.item.workshop_name}</strong>, {draft.item.name}.
            Майстру буде надіслано лист про це рішення
            {draft.item.email ? ` на ${draft.item.email}` : ""}.
          </p>
        </TeamDecisionDialog>
      ) : null}
    </div>
  );
}

function ApplicationCard({
  application,
  busy,
  onAction,
}: {
  application: TeamApplication;
  busy: boolean;
  onAction: (status: TeamApplicationTargetStatus, trigger: HTMLElement) => void;
}) {
  const categoryLabel =
    categoryOptions.find((option) => option.value === application.category)
      ?.label ?? application.category;
  const portfolioHref = toSafeHttpUrl(application.portfolio_url);
  // Characters such as ? or & would smuggle extra headers into a mailto: link.
  const emailHref = /^[^\s@?&#%]+@[^\s@?&#%]+$/.test(application.email)
    ? `mailto:${application.email}`
    : null;
  const phoneDigits = application.phone.replace(/[^+\d]/g, "");
  const submitted = formatTeamDate(application.created_at);
  const actions = teamApplicationActions(application.status);

  return (
    <article className="team-card">
      <header className="team-card__header">
        <div className="team-card__title-row">
          <h3>{application.workshop_name}</h3>
          <TeamStatusPill
            status={application.status}
            labels={teamApplicationStatusLabels}
          />
        </div>
        <p className="team-card__meta">
          {application.name}
          {categoryLabel ? ` · ${categoryLabel}` : ""}
        </p>
        {submitted ? (
          <p className="team-card__meta">Подано: {submitted}</p>
        ) : null}
      </header>

      <p className="team-card__text">{application.description}</p>

      <dl className="team-card__facts">
        <div>
          <dt>Пошта</dt>
          <dd>
            {emailHref ? (
              <a className="team-link" href={emailHref}>
                {application.email}
              </a>
            ) : (
              application.email || "не вказано"
            )}
          </dd>
        </div>
        <div>
          <dt>Телефон</dt>
          <dd>
            {phoneDigits ? (
              <a className="team-link" href={`tel:${phoneDigits}`}>
                {application.phone}
              </a>
            ) : (
              "не вказано"
            )}
          </dd>
        </div>
        {application.portfolio_url ? (
          <div>
            <dt>Портфоліо</dt>
            <dd>
              {portfolioHref ? (
                <a
                  className="team-link"
                  href={portfolioHref}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                >
                  {application.portfolio_url}
                </a>
              ) : (
                application.portfolio_url
              )}
            </dd>
          </div>
        ) : null}
      </dl>

      {application.reviewer_notes ? (
        <div className="team-card__note">
          <p className="team-card__note-title">Внутрішня нотатка</p>
          <p className="team-card__text">{application.reviewer_notes}</p>
        </div>
      ) : null}

      {actions.length > 0 ? (
        <div className="team-card__actions">
          {actions.map((status) => (
            <button
              key={status}
              type="button"
              className={`button ${ACTIONS[status].className}`}
              aria-label={`${ACTIONS[status].label}: ${application.workshop_name}`}
              disabled={busy}
              onClick={(event) => onAction(status, event.currentTarget)}
            >
              {ACTIONS[status].label}
            </button>
          ))}
        </div>
      ) : null}
    </article>
  );
}
