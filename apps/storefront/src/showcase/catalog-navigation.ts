export function normalizeCatalogSearchTerm(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("uk-UA")
    .replace(/[ʼ‘’`]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim();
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

export function catalogCategoryHref(
  category: string | undefined,
  query: string,
  type?: "product" | "service" | undefined,
) {
  const path = category ? `/catalog/${category}` : "/catalog";
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  if (type) params.set("type", type);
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

  const query = new URLSearchParams(queryString).get("q")?.trim();
  const type = new URLSearchParams(queryString).get("type");
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (type === "product" || type === "service") params.set("type", type);
  const suffix = params.toString().replace(/\+/gu, "%20");
  return suffix ? `${path}?${suffix}` : path;
}
