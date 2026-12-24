"use client";

import styles from "./artisan-listing-filters.module.css";
import {
  filterArtisanListings,
  type ListingFilters,
  type ListingTypeFilter,
} from "@/lib/artisan-listing-filters";
import type { VendorListing } from "@/lib/artisan-api";
import { vendorCategoryOptions } from "@/schema/vendor-product";

type Props = {
  listings: VendorListing[];
  statusFilteredListings: VendorListing[];
  filters: ListingFilters;
  onChange: (next: ListingFilters) => void;
  onClearAll: () => void;
  hasStatusFilter: boolean;
  resultCount: number;
};

const TYPES: { value: ListingTypeFilter; label: string }[] = [
  { value: "all", label: "Усі" },
  { value: "product", label: "Вироби" },
  { value: "service", label: "Послуги" },
];

export function ArtisanListingFilters({
  listings,
  statusFilteredListings,
  filters,
  onChange,
  onClearAll,
  hasStatusFilter,
  resultCount,
}: Props) {
  const categoryOptions = vendorCategoryOptions.filter(({ value }) =>
    listings.some((listing) => listing.category_slug === value),
  );
  return (
    <div className={styles["filters"]} aria-label="Фільтри позицій">
      <div className={styles["types"]} role="group" aria-label="Тип позиції">
        {TYPES.map((option) => (
          <button
            aria-pressed={filters.type === option.value}
            className={styles["typeButton"]}
            key={option.value}
            onClick={() => onChange({ ...filters, type: option.value })}
            type="button"
          >
            {option.label}{" "}
            <span className={styles["count"]}>
              {
                filterArtisanListings(statusFilteredListings, {
                  ...filters,
                  type: option.value,
                }).length
              }
            </span>
          </button>
        ))}
      </div>

      <div className={styles["refine"]}>
        <label className={styles["field"]}>
          <span>Фільтр за категорією</span>
          <select
            onChange={(event) =>
              onChange({ ...filters, category: event.currentTarget.value })
            }
            value={filters.category}
          >
            <option value="all">Усі категорії</option>
            {categoryOptions.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className={styles["field"]}>
          <span>Пошук за назвою</span>
          <input
            autoComplete="off"
            onChange={(event) =>
              onChange({ ...filters, query: event.currentTarget.value })
            }
            placeholder="Наприклад, керамічна чашка"
            type="search"
            value={filters.query}
          />
        </label>

        {hasStatusFilter ||
        filters.type !== "all" ||
        filters.category !== "all" ||
        filters.query ? (
          <button
            className={styles["clear"]}
            onClick={onClearAll}
            type="button"
          >
            Очистити фільтри
          </button>
        ) : null}
      </div>
      <p className={styles["result"]} aria-live="polite">
        Позицій за вибраними фільтрами: {resultCount}
      </p>
    </div>
  );
}
