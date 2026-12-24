"use client";

import { useRouter } from "next/navigation";
import type { CatalogSort } from "./catalog-navigation";

export function CatalogSortSelect({
  current,
  options,
}: {
  current: CatalogSort;
  options: readonly { value: CatalogSort; label: string; href: string }[];
}) {
  const router = useRouter();
  return (
    <select
      // Remounts after navigation, so Back also shows the right option.
      key={current}
      className="showcase-catalog__sort"
      aria-label="Сортування"
      defaultValue={current}
      onChange={(event) => {
        const next = options.find(({ value }) => value === event.target.value);
        if (next) router.push(next.href);
      }}
    >
      {options.map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
}
