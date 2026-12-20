export type InquiryQuote = Readonly<{
  variant_index: number | null;
  label: string | null;
  price_uah: number | null;
}>;

export type InquiryVariant = Readonly<{ label: string }>;

/** Select the first lowest-priced variant without changing its source index. */
export function lowestPricedVariantIndex(
  variants: readonly { price_uah?: number | null }[],
): number | null {
  let lowestIndex: number | null = null;
  let lowestPrice = Number.POSITIVE_INFINITY;

  variants.forEach((variant, index) => {
    const price = variant.price_uah;
    if (
      typeof price !== "number" ||
      !Number.isInteger(price) ||
      price < 0 ||
      price > 100_000 ||
      price >= lowestPrice
    ) {
      return;
    }
    lowestIndex = index;
    lowestPrice = price;
  });

  return lowestIndex;
}

export function isInquiryQuote(value: unknown): value is InquiryQuote {
  if (!value || typeof value !== "object") return false;
  const quote = value as Partial<InquiryQuote>;
  const index = quote.variant_index;
  const label = quote.label;
  const price = quote.price_uah;
  return (
    (index === null ||
      (typeof index === "number" &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < 100)) &&
    (label === null ||
      (typeof label === "string" &&
        label.trim().length > 0 &&
        label.trim().length <= 60)) &&
    (price === null ||
      (typeof price === "number" &&
        Number.isInteger(price) &&
        price >= 0 &&
        price <= 100_000)) &&
    (index === null) === (label === null)
  );
}

/** Resolve a saved variant by its canonical trimmed label, only if unique. */
export function findUniqueVariantIndex(
  label: string | null | undefined,
  variants: readonly InquiryVariant[],
): number | null {
  const normalizedLabel = label?.trim();
  if (!normalizedLabel) return null;
  const matches = variants.flatMap((variant, index) =>
    variant.label.trim() === normalizedLabel ? [index] : [],
  );
  return matches.length === 1 ? matches[0]! : null;
}
