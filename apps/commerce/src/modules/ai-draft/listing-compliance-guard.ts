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

const CAUTIOUS_SERVICE_CLAIM_PATTERN =
  /(?<!\p{L})(?:(?:100\s*%\s*)?(?:може\s+сприяти|можуть\s+сприяти|сприяє|сприяють)\s+(?:зменшенню\s+набряків|полегшенню\s+менструального\s+болю|зменшенню\s+менструального\s+болю)(?:\s+на\s+100\s*%)?)(?!\p{L})/giu;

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

const NEGATED_GUARANTEE_PATTERN =
  /(?:без\s+гаранті\p{L}*(?:\s+результат\p{L}*)?|не\s+гарант\p{L}*(?:\s+\p{L}+){0,2}|гаранті\p{L}*(?:\s+\p{L}+){0,3}\s+не\s+(?:нада\p{L}*|обіця\p{L}*))/giu;
const POSITIVE_GUARANTEE_PATTERN = /гарант\p{L}*/iu;

// Narrow, explicit negations of a medical effect («не лікує», «не є ліками»,
// «не замінює лікування»). A negation is ignored when the same sentence turns
// to a contrast («не лікує, а …»), so mixed wording keeps the review flag.
const NEGATED_MEDICAL_CLAIM_PATTERN =
  /(?<!\p{L})не\s+(?:(?:ліку(?:є|ють|ємо|ю)|виліков(?:ує|ують|уємо|ую)|зціл(?:ює|юють|юємо|юю))|є\s+(?:ліками|лік(?:ом)?|(?:лікарськ|лікувальн|медичн)\p{L}*\s+засоб\p{L}*)|замін(?:ює|юють)\s+(?:лікування|лікаря|(?:консультаці\p{L}*|візит\p{L}*)\s+(?:до\s+)?лікаря)|призначен\p{L}*\s+для\s+лікування|(?:має|мають|дає|дають)\s+(?:лікувальн|медичн|терапевтичн)\p{L}*\s+(?:ефект|дії|дію|властивост)\p{L}*)(?!\p{L})/giu;
const CONTRAST_AFTER_NEGATION_PATTERN =
  /(?<!\p{L})(?:а|натомість|зате|проте|однак)(?!\p{L})/iu;

/**
 * Removes simple negated medical phrases before lexical claim detection.
 * Positive claims elsewhere in the text are untouched and still match.
 */
export function stripNegatedMedicalClaims(text: string): string {
  return text.replace(
    NEGATED_MEDICAL_CLAIM_PATTERN,
    (match: string, offset: number, whole: string) => {
      const rest = whole.slice(offset + match.length);
      const sentenceEnd = rest.search(/[.!?;\n]/u);
      const sentenceRest =
        sentenceEnd === -1 ? rest : rest.slice(0, sentenceEnd);
      return CONTRAST_AFTER_NEGATION_PATTERN.test(sentenceRest) ? match : " ";
    },
  );
}

function removeCautiousServiceClaims(text: string): string {
  return text.replace(CAUTIOUS_SERVICE_CLAIM_PATTERN, " ");
}

function hasPositiveGuaranteeContext(fields: string[]): boolean {
  const text = fields.join("\n").replace(NEGATED_GUARANTEE_PATTERN, " ");
  const quantifiedClaim =
    text
      .match(CAUTIOUS_SERVICE_CLAIM_PATTERN)
      ?.some((match) => match.includes("%")) ?? false;
  return quantifiedClaim || POSITIVE_GUARANTEE_PATTERN.test(text);
}

/** Returns safe, deterministic reasons before any external moderation call. */
export function findHighRiskComplianceReasons(input: {
  title: string;
  description: string;
  price_variants: CompliancePriceVariant[];
  listing_type?: string;
}): string[] {
  const reasons: string[] = [];
  const listingFields = [input.title, input.description];
  const variantFields = input.price_variants.map((variant) => [
    variant.label,
    variant.description ?? "",
  ]);
  const allowCautiousServiceWording =
    input.listing_type === "service" &&
    !hasPositiveGuaranteeContext([...listingFields, ...variantFields.flat()]);
  const hasHighRisk = (fields: string[]) => {
    const affirmativeFields = fields.map(stripNegatedMedicalClaims);
    const reviewText = allowCautiousServiceWording
      ? affirmativeFields.map(removeCautiousServiceClaims).join("\n")
      : affirmativeFields.join("\n");
    return HIGH_RISK_CLAIM_PATTERNS.some((pattern) => pattern.test(reviewText));
  };

  if (hasHighRisk(listingFields)) {
    reasons.push(
      "Назва або опис містить медичне твердження; потрібна ручна перевірка.",
    );
  }

  variantFields.forEach((fields, index) => {
    if (hasHighRisk(fields)) {
      reasons.push(
        `Варіант №${index + 1} містить медичне твердження; потрібна ручна перевірка.`,
      );
    }
  });

  return reasons.slice(0, 3);
}
