export type CompliancePriceVariant = {
  label: string;
  description?: string;
};

/**
 * Keep the model input deliberately narrow: prices, IDs and other stored fields
 * are never copied into the moderation request.
 */
export function parseCompliancePriceVariants(
  value: unknown,
): CompliancePriceVariant[] | null {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 10) return null;

  const variants: CompliancePriceVariant[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    if (typeof record.label !== "string") return null;
    const label = record.label.trim();
    if (!label || label.length > 60) return null;
    if (record.description != null && typeof record.description !== "string") {
      return null;
    }

    const description =
      typeof record.description === "string"
        ? record.description.trim()
        : undefined;
    if (description && description.length > 500) return null;
    variants.push({
      label,
      ...(description ? { description } : {}),
    });
  }
  return variants;
}

const HIGH_RISK_CLAIM_PATTERNS = [
  /(?<!\p{L})(?:ліку\p{L}*|виліков\p{L}*|зцілю\p{L}*|медичн\p{L}*\s+ефект\p{L}*|терапевтичн\p{L}*\s+ефект\p{L}*)(?!\p{L})/iu,
  /(?<!\p{L})допомага\p{L}*\s+(?:при|від)\s+(?:хвороб\p{L}*|захворюван\p{L}*|мігрен\p{L}*|артрит\p{L}*|депрес\p{L}*)(?!\p{L})/iu,
  /(?<!\p{L})(?:зменш\p{L}*|прибира\p{L}*|усува\p{L}*|зніма\p{L}*)\s+набряк\p{L}*(?!\p{L})/iu,
  /(?<!\p{L})покращ\p{L}*\s+(?:(?:робот|функц)\p{L}*\s+)?внутрішн\p{L}*\s+орган\p{L}*(?!\p{L})/iu,
  /(?<!\p{L})(?:відновлю\p{L}*|покращ\p{L}*)\s+(?:робот\p{L}*\s+)?функц\p{L}*\s+(?:печінк\p{L}*|нирк\p{L}*|серц\p{L}*)(?!\p{L})/iu,
  /(?<!\p{L})(?:полегш\p{L}*|зменш\p{L}*|позбав\p{L}*|усува\p{L}*|зніма\p{L}*)\s+(?:(?:менструальн\p{L}*|місячн\p{L}*)\s+)?(?:бол(?:ю|і|ем|ями|ів|ить|ять|ей)|біль)(?!\p{L})/iu,
  /(?<!\p{L})(?:зніма\p{L}*|полегш\p{L}*)\s+(?:менструальн\p{L}*|місячн\p{L}*)\s+спазм\p{L}*(?!\p{L})/iu,
  /(?<!\p{L})допомага\p{L}*\s+(?:позбутися|при|від)\s+(?:безсон\p{L}*|інсомні\p{L}*)(?!\p{L})/iu,
  /(?<!\p{L})гарант\p{L}*\s+нормаліз\p{L}*\s+(?:артеріальн\p{L}*\s+)?тиск\p{L}*(?!\p{L})/iu,
  /(?<!\p{L})(?:зменш\p{L}*|полегш\p{L}*|зніма\p{L}*)\s+(?:сильн\p{L}*\s+)?біль\s+(?:у|в)\s+(?:спин\p{L}*|голов\p{L}*|суглоб\p{L}*)(?!\p{L})/iu,
];

/** Returns safe, deterministic reasons before any external moderation call. */
export function findHighRiskComplianceReasons(input: {
  title: string;
  description: string;
  price_variants: CompliancePriceVariant[];
}): string[] {
  const reasons: string[] = [];
  const listingText = `${input.title}\n${input.description}`;
  if (HIGH_RISK_CLAIM_PATTERNS.some((pattern) => pattern.test(listingText))) {
    reasons.push(
      "Назва або опис містить медичне твердження; потрібна ручна перевірка.",
    );
  }

  input.price_variants.forEach((variant, index) => {
    const text = `${variant.label}\n${variant.description ?? ""}`;
    if (HIGH_RISK_CLAIM_PATTERNS.some((pattern) => pattern.test(text))) {
      reasons.push(
        `Варіант №${index + 1} містить медичне твердження; потрібна ручна перевірка.`,
      );
    }
  });

  return reasons.slice(0, 3);
}
