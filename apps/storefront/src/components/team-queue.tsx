"use client";

import type { ReactNode, RefObject } from "react";

import type { TeamNotice } from "@/lib/team-hooks";

const dateFormatter = new Intl.DateTimeFormat("uk-UA", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Europe/Kyiv",
});

export function formatTeamDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateFormatter.format(date);
}

export function TeamStatusPill({
  status,
  labels,
}: {
  status: string;
  labels: Record<string, string>;
}) {
  const modifier =
    status === "approved"
      ? "approved"
      : status === "changes_requested"
        ? "changes"
        : status === "rejected"
          ? "muted"
          : "review";
  return (
    <span
      className={`artisan-cabinet__status-pill artisan-cabinet__status-pill--${modifier}`}
    >
      {labels[status] ?? status}
    </span>
  );
}

export function TeamFilter<Value extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <div className="artisan-cabinet__filters" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="artisan-cabinet__filter"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Always mounted, so screen readers announce the text when it appears. */
export function TeamNoticeBar({
  notice,
  noticeRef,
  onDismiss,
}: {
  notice: TeamNotice | null;
  noticeRef: RefObject<HTMLDivElement | null>;
  onDismiss: () => void;
}) {
  return (
    <div
      ref={noticeRef}
      className="team-notice-slot"
      role="status"
      tabIndex={-1}
    >
      {notice ? (
        <div className={`team-notice team-notice--${notice.tone}`}>
          <p>{notice.text}</p>
          <button
            type="button"
            className="team-notice__close"
            aria-label="Закрити повідомлення"
            onClick={onDismiss}
          >
            ×
          </button>
        </div>
      ) : null}
    </div>
  );
}

type TeamQueueProps<Item> = {
  label: string;
  emptyText: string;
  status: "loading" | "error" | "ready";
  error: string | null;
  items: Item[];
  count: number;
  isLoadingMore: boolean;
  moreError: string | null;
  reload: () => Promise<void>;
  loadMore: () => Promise<void>;
  renderItem: (item: Item) => ReactNode;
};

export function TeamQueue<Item extends { id: string }>({
  label,
  emptyText,
  status,
  error,
  items,
  count,
  isLoadingMore,
  moreError,
  reload,
  loadMore,
  renderItem,
}: TeamQueueProps<Item>) {
  if (status === "loading") {
    return (
      <p className="team-state" role="status">
        Завантажуємо…
      </p>
    );
  }

  if (status === "error") {
    return (
      <div className="team-state" role="alert">
        <p>{error}</p>
        <button
          type="button"
          className="button button--primary"
          onClick={() => void reload()}
        >
          Спробувати ще раз
        </button>
      </div>
    );
  }

  const hasMore = items.length < count;

  return (
    <>
      {items.length === 0 && !hasMore ? (
        <p className="team-state">{emptyText}</p>
      ) : (
        <ul className="team-queue" aria-label={label}>
          {items.map((item) => (
            <li key={item.id}>{renderItem(item)}</li>
          ))}
        </ul>
      )}

      {moreError ? (
        <p className="notice notice--warning" role="alert">
          {moreError}
        </p>
      ) : null}
      {hasMore ? (
        <div className="team-queue__more">
          <p>
            Показано {items.length} з {count}
          </p>
          <button
            type="button"
            className="button button--secondary"
            disabled={isLoadingMore}
            aria-busy={isLoadingMore || undefined}
            onClick={() => void loadMore()}
          >
            {isLoadingMore ? "Завантажуємо…" : "Показати ще"}
          </button>
        </div>
      ) : null}
    </>
  );
}
