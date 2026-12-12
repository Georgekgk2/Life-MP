export function normalizeCatalogSearchTerm(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("uk-UA")
    .replace(/[ʼ‘’`]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim();
}

export function catalogCategoryHref(
  category: string | undefined,
  query: string,
) {
  const path = category ? `/catalog/${category}` : "/catalog";
  const normalizedQuery = query.trim();
  return normalizedQuery
    ? `${path}?q=${encodeURIComponent(normalizedQuery)}`
    : path;
}

export function catalogReturnHref(value: string | undefined, category: string) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) {
    return `/catalog/${category}`;
  }

  const [path = "", queryString = ""] = value.split("?", 2);
  if (path !== "/catalog" && path !== `/catalog/${category}`) {
    return `/catalog/${category}`;
  }

  const query = new URLSearchParams(queryString).get("q")?.trim();
  return query ? `${path}?q=${encodeURIComponent(query)}` : path;
}
