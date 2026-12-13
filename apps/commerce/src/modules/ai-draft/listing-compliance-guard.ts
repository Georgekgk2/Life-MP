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

// Fail-closed disclaimer allow-list. A sentence is ignored by the lexical
// medical-claim checks only when the whole sentence is:
//   [allowed subject ]не <allowed negated phrase>[ <1–3 allowed nouns>]
// with single spaces, letters only and no question mark. Anything else —
// other words, punctuation, hyphens, apostrophes, conjunctions — is kept.
// An allowed subject is a bare demonstrative, an allowed noun, a demonstrative
// directly followed by an allowed noun, or a fixed possessive phrase. No other
// word may stand between the demonstrative and the noun.
const DISCLAIMER_DEMONSTRATIVES = ["це", "цей", "ця", "ці"];
const DISCLAIMER_NOUNS = [
  "мило",
  "крем",
  "бальзам",
  "чай",
  "продукт",
  "засіб",
  "виріб",
];
const DISCLAIMER_SUBJECTS = [
  ...DISCLAIMER_DEMONSTRATIVES,
  ...DISCLAIMER_NOUNS,
  ...DISCLAIMER_DEMONSTRATIVES.flatMap((demonstrative) =>
    DISCLAIMER_NOUNS.map((noun) => `${demonstrative} ${noun}`),
  ),
  "наш продукт",
  "наш засіб",
  "наше мило",
  "наш чай",
  "наш крем",
];
const DISCLAIMER_NEGATIONS = [
  "не лікує",
  "не є ліками",
  "не є ліки",
  "не ліки",
  "не є лікувальним засобом",
  "не є лікарським засобом",
  "не замінює лікування",
  "не замінює консультацію лікаря",
  "не має лікувального ефекту",
];
// Usual forms of conditions a disclaimer may name, e.g. «не лікує дерматит».
const DISCLAIMER_TAIL_WORDS = new Set([
  "захворювання",
  "захворювань",
  "хвороби",
  "хвороб",
  "хворобу",
  "дерматит",
  "дерматиту",
  "екзему",
  "екзема",
  "екземи",
  "акне",
  "алергію",
  "алергії",
  "псоріаз",
  "псоріазу",
  "симптоми",
  "симптомів",
  "недуги",
  "недуг",
  "шкірних",
  "хронічних",
]);
const PLAIN_MEDICAL_DISCLAIMER_PATTERN = new RegExp(
  `^(?:(?:${DISCLAIMER_SUBJECTS.join("|")}) )?(?:${DISCLAIMER_NEGATIONS.join("|")})(?<tail>(?: \\p{L}+){0,3})$`,
  "iu",
);
// Delimiter runs are kept with the sentence so «?!» marks the whole sentence.
const SENTENCE_PATTERN = /[^.!?;\n]+[.!?;\n]*|[.!?;\n]+/gu;

function isPlainMedicalDisclaimer(sentence: string): boolean {
  const delimiters = /[.!?;\n]*$/u.exec(sentence)?.[0] ?? "";
  if (delimiters.includes("?")) return false;
  const body = sentence.slice(0, sentence.length - delimiters.length).trim();
  const match = PLAIN_MEDICAL_DISCLAIMER_PATTERN.exec(body);
  if (!match) return false;
  return (match.groups?.tail ?? "")
    .split(" ")
    .filter(Boolean)
    .every((word) => DISCLAIMER_TAIL_WORDS.has(word.toLowerCase()));
}

/**
 * Removes whole sentences that are plain medical disclaimers before lexical
 * claim detection. Any other sentence, including every sentence with a
 * negation in a comparison, question or second clause, stays as written.
 */
export function stripNegatedMedicalClaims(text: string): string {
  return (text.match(SENTENCE_PATTERN) ?? [])
    .map((sentence) => (isPlainMedicalDisclaimer(sentence) ? " " : sentence))
    .join("");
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
