"use client";

import Link from "next/link";

type CatalogSearchProps = Readonly<{
  query?: string;
  clearHref: string;
  type?: "product" | "service" | undefined;
}>;

export function CatalogSearch({
  query = "",
  clearHref,
  type,
}: CatalogSearchProps) {
  return (
    <form
      action=""
      method="get"
      role="search"
      className="catalog-search-wrapper"
    >
      {type ? <input type="hidden" name="type" value={type} /> : null}
      <label
        htmlFor="showcase-catalog-search"
        className="catalog-control-label"
      >
        Пошук у каталозі
      </label>
      <div className="catalog-search-input-box">
        <input
          id="showcase-catalog-search"
          name="q"
          type="search"
          className="catalog-search-input"
          placeholder="Назва позиції або майстерня"
          defaultValue={query}
        />
        <div className="catalog-search-actions">
          <button className="button button--primary button--sm" type="submit">
            Знайти
          </button>
          {query ? (
            <Link
              className="button button--secondary button--sm"
              href={clearHref}
            >
              Очистити
            </Link>
          ) : null}
        </div>
      </div>
      <p className="catalog-search-hint">
        Пошук: лише реальні оголошення (без демо-прикладів).
      </p>
    </form>
  );
}
