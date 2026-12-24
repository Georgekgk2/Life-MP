import type { MouseEvent, ReactNode } from "react";

import cabinetStyles from "@/components/artisan-cabinet-v3.module.css";
import type { VendorListing } from "@/lib/artisan-api";
import {
  matchesFilter,
  type CabinetFilter,
  type TodayTask,
} from "@/lib/artisan-today";

/** `null` until the list of inquiries has been requested once. */
export type InquiryChatState = "enabled" | "disabled" | "failed" | null;

const METRICS: { filter: CabinetFilter; label: string; hint: string }[] = [
  {
    filter: "approved",
    label: "На вітрині",
    hint: "Схвалені позиції, включно з чернетками оновлення",
  },
  {
    filter: "review",
    label: "На перевірці",
    hint: "Очікують рішення модератора",
  },
  {
    filter: "changes_requested",
    label: "Потрібні зміни",
    hint: "Перегляньте коментар модератора",
  },
];

export function ArtisanToday({
  tasks,
  listings,
  chatState,
  createButton,
  onOpenTask,
  onShowListings,
}: {
  tasks: TodayTask[];
  listings: VendorListing[];
  chatState: InquiryChatState;
  createButton: ReactNode;
  onOpenTask: (task: TodayTask, event: MouseEvent<HTMLButtonElement>) => void;
  onShowListings: (filter: CabinetFilter) => void;
}) {
  const inquiryTotal = listings.reduce(
    (total, listing) => total + (listing.inquiry_count ?? 0),
    0,
  );

  return (
    <section
      className="artisan-cabinet__workspace"
      aria-labelledby="artisan-today-heading"
    >
      <div className="artisan-cabinet__workspace-heading">
        <h2 id="artisan-today-heading" tabIndex={-1}>
          Сьогодні
        </h2>
        {createButton}
      </div>

      {tasks.length > 0 ? (
        <ul className={cabinetStyles["tasks"]} aria-label="Що зробити зараз">
          {tasks.map((task) => (
            <li key={task.id} className={cabinetStyles["task"]}>
              <div>
                <h3>{task.title}</h3>
                <p>{task.detail}</p>
              </div>
              <button
                type="button"
                className="button button--secondary button--sm"
                onClick={(event) => onOpenTask(task, event)}
              >
                {task.actionLabel}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {chatState === "failed" ? (
        <p className={cabinetStyles["todayNote"]}>
          Не вдалося перевірити звернення.{" "}
          <a href="#inquiries">Відкрити звернення</a>
        </p>
      ) : tasks.length === 0 ? (
        <p className={cabinetStyles["todayNote"]}>
          {chatState === null
            ? "Перевіряємо звернення…"
            : "На сьогодні все зроблено."}
        </p>
      ) : null}

      <h3 className={cabinetStyles["metricsHeading"]}>Огляд майстерні</h3>
      <div className={cabinetStyles["metrics"]}>
        {METRICS.map(({ filter, label, hint }) => (
          <a
            key={filter}
            href="#listings"
            className={cabinetStyles["metric"]}
            onClick={() => onShowListings(filter)}
          >
            <span>{label}</span>{" "}
            <strong>
              {
                listings.filter((listing) => matchesFilter(listing, filter))
                  .length
              }
            </strong>{" "}
            <small>{hint}</small>
          </a>
        ))}
        {chatState === "enabled" ? (
          <a href="#inquiries" className={cabinetStyles["metric"]}>
            <span>Звернення</span> <strong>{inquiryTotal}</strong>{" "}
            <small>Переглянути та відповісти в діалозі</small>
          </a>
        ) : (
          <div className={cabinetStyles["metric"]}>
            <span>Звернення</span> <strong>{inquiryTotal}</strong>{" "}
            <small>Усього до позицій · контакти тут не зберігаються</small>
          </div>
        )}
      </div>
    </section>
  );
}
