export function normalizeCatalogSearchTerm(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("uk-UA")
    .replace(/[ʼ‘’`]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim();
}

/** A repeated URL parameter arrives as an array; the first value counts. */
export function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Every word must match the combined listing, description, or artisan text. */
export function matchesCatalogSearch(query: string, searchableText: string) {
  const normalizedQuery = normalizeCatalogSearchTerm(query);
  if (!normalizedQuery) return true;
  const stem = (word: string) => {
    const endings = [
      "уваннями",
      "юваннями",
      "уваннях",
      "юваннях",
      "уванням",
      "юванням",
      "ування",
      "ювання",
      "остями",
      "істями",
      "аннями",
      "еннями",
      "ями",
      "ами",
      "ями",
      "ах",
      "ях",
      "ями",
      "ами",
      "ів",
      "їв",
      "ові",
      "еві",
      "єві",
      "ого",
      "ому",
      "ими",
      "ими",
      "ою",
      "ею",
      "єю",
      "ами",
      "ями",
      "ий",
      "ій",
      "ої",
      "ому",
      "ими",
      "их",
      "их",
      "ям",
      "ем",
      "ом",
      "ою",
      "ею",
      "а",
      "я",
      "и",
      "і",
      "у",
      "ю",
    ];
    const ending = endings.find(
      (suffix) => word.length - suffix.length >= 3 && word.endsWith(suffix),
    );
    return ending ? word.slice(0, -ending.length) : word;
  };
  const queryWords = normalizedQuery.match(/[\p{L}\p{N}]+/gu) ?? [];
  const textWords =
    normalizeCatalogSearchTerm(searchableText).match(/[\p{L}\p{N}]+/gu) ?? [];
  const stems = textWords.map(stem);
  return queryWords.every((word) => stems.includes(stem(word)));
}

export const catalogSortOptions = [
  { value: "new", label: "Спочатку нові" },
  { value: "cheap", label: "Спочатку дешевші" },
  { value: "expensive", label: "Спочатку дорожчі" },
  { value: "rating", label: "За оцінкою" },
] as const;
export type CatalogSort = (typeof catalogSortOptions)[number]["value"];

export function parseCatalogSort(
  value: string | string[] | null | undefined,
): CatalogSort {
  return (
    catalogSortOptions.find((option) => option.value === value)?.value ?? "new"
  );
}

/**
 * Listings arrive newest first, so "new" keeps the order and ties stay newest
 * first. Listings without a price or a rating always go last.
 */
export function sortCatalogListings<T>(
  listings: readonly T[],
  sort: CatalogSort,
  read: {
    price: (item: T) => number | null;
    rating: (item: T) => number | null;
  },
): T[] {
  if (sort === "new") return [...listings];
  const value = sort === "rating" ? read.rating : read.price;
  const direction = sort === "cheap" ? 1 : -1;
  return [...listings].sort((left, right) => {
    const a = value(left);
    const b = value(right);
    if (a === null || b === null)
      return Number(a === null) - Number(b === null);
    return (a - b) * direction;
  });
}

export function catalogCategoryHref(
  category: string | undefined,
  query: string,
  type?: "product" | "service" | undefined,
  sort: CatalogSort = "new",
) {
  const path = category ? `/catalog/${category}` : "/catalog";
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  if (type) params.set("type", type);
  if (sort !== "new") params.set("sort", sort);
  const suffix = params.toString().replace(/\+/gu, "%20");
  return suffix ? `${path}?${suffix}` : path;
}

export function catalogReturnHref(value: string | undefined, category: string) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) {
    return `/catalog/${category}`;
  }

  const [path = "", queryString = ""] = value.split("?", 2);
  if (path !== "/catalog" && path !== `/catalog/${category}`) {
    return `/catalog/${category}`;
  }

  const params = new URLSearchParams(queryString);
  const type = params.get("type");
  return catalogCategoryHref(
    path === "/catalog" ? undefined : category,
    params.get("q") ?? "",
    type === "product" || type === "service" ? type : undefined,
    parseCatalogSort(params.get("sort")),
  );
}
