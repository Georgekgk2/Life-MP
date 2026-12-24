import type { CatalogSort } from "./catalog-navigation";

type CatalogSearchProps = Readonly<{
  query?: string;
  type?: "product" | "service" | undefined;
  sort: CatalogSort;
}>;

export function CatalogSearch({ query = "", type, sort }: CatalogSearchProps) {
  return (
    <form
      action=""
      method="get"
      role="search"
      className="catalog-search-wrapper"
    >
      {type ? <input type="hidden" name="type" value={type} /> : null}
      {sort === "new" ? null : <input type="hidden" name="sort" value={sort} />}
      <label htmlFor="showcase-catalog-search" className="visually-hidden">
        Пошук у каталозі
      </label>
      <div className="catalog-search-input-box">
        <input
          id="showcase-catalog-search"
          name="q"
          type="search"
          className="catalog-search-input"
          placeholder="Виріб, послуга або майстерня"
          defaultValue={query}
        />
        <div className="catalog-search-actions">
          <button className="button button--primary button--sm" type="submit">
            Знайти
          </button>
        </div>
      </div>
    </form>
  );
}
