/**
 * Deterministic post-processing for AI listing help. It does not judge facts;
 * it only compares generated text with what the artisan wrote, using small,
 * explicit keyword lists that are covered by tests.
 */

export type RegulatedListingKind = "food" | "cosmetics";

const FOOD_CATEGORY = "yizha-i-smakolyky";
const COSMETICS_CATEGORY = "krasa-i-dohliad";

const FOOD_KEYWORDS =
  /(?<!\p{L})(?:ча(?:й|ю|ї|єм)|печив\p{L}*|мед(?:у|ом)?|варенн\p{L}*|джем\p{L}*|конфітюр\p{L}*|хліб\p{L}*|торт\p{L}*|цукерк\p{L}*|сироп\p{L}*|спеці(?:я|ї|й)|приправ\p{L}*|пастил\p{L}*|їстівн\p{L}*)(?!\p{L})/iu;
const COSMETICS_KEYWORDS =
  /(?<!\p{L})(?:мило|мильн\p{L}*|крем(?:у|ом|и)?|бальзам\p{L}*|скраб\p{L}*|шампун\p{L}*|лосьйон\p{L}*|дезодорант\p{L}*|косметик\p{L}*|косметичн\p{L}*)(?!\p{L})/iu;

type RequiredFact = { label: string; pattern: RegExp };

const REQUIRED_FACTS: Record<RegulatedListingKind, RequiredFact[]> = {
  food: [
    { label: "склад", pattern: /склад|інгредієнт/iu },
    {
      label: "алергени",
      pattern: /алерген|глютен|лактоз|горіх|арахіс/iu,
    },
    {
      label: "харчову цінність",
      pattern:
        /харчов\p{L}*\s+цінн|енергетичн\p{L}*\s+цінн|калорійн|ккал|кілокалор|білк\p{L}*,?\s+жир/iu,
    },
    { label: "умови зберігання", pattern: /зберіга|зберіганн/iu },
    {
      label: "термін придатності",
      pattern: /термін|строк|придатн|вжити\s+до|спожити\s+до|найкраще\s+до/iu,
    },
    {
      label: "виробника",
      pattern: /виробник|виготовлювач|вироблено|виготовлено|виготовля/iu,
    },
  ],
  cosmetics: [
    { label: "склад", pattern: /склад|інгредієнт|inci/iu },
    {
      label: "спосіб застосування",
      pattern:
        /застосуван|застосовуйте|застосовувати|наносити|нанесіть|наноси|використанн|використовуйте|як\s+користуватися/iu,
    },
    {
      label: "застереження",
      pattern:
        /застереж|протипоказ|обережн|уникайте|не\s+застосовувати|подразнен|алергічн/iu,
    },
  ],
};

/** Food or cosmetics by category; keywords are used only without a category. */
export function detectRegulatedListingKind(input: {
  type?: string;
  categorySlug: string | null | undefined;
  texts: string[];
}): RegulatedListingKind | null {
  if (input.type === "service") return null;
  if (input.categorySlug === FOOD_CATEGORY) return "food";
  if (input.categorySlug === COSMETICS_CATEGORY) return "cosmetics";
  if (input.categorySlug) return null;
  const text = input.texts.join("\n");
  if (FOOD_KEYWORDS.test(text)) return "food";
  if (COSMETICS_KEYWORDS.test(text)) return "cosmetics";
  return null;
}

/** Labels of mandatory facts that neither the artisan nor `alreadyAsked` mention. */
export function missingMandatoryFacts(
  kind: RegulatedListingKind,
  sourceText: string,
  alreadyAsked = "",
): string[] {
  return REQUIRED_FACTS[kind]
    .filter(
      ({ pattern }) => !pattern.test(sourceText) && !pattern.test(alreadyAsked),
    )
    .map(({ label }) => label);
}

export function mandatoryFactsNotice(
  kind: RegulatedListingKind,
  missing: string[],
): string {
  const subject =
    kind === "food" ? "Для харчового продукту" : "Для косметичного засобу";
  return `${subject} у картці потрібно вказати: ${missing.join(", ")}. Напишіть, будь ласка, ці відомості — я не вигадуватиму їх.`;
}

type HighRiskClaim = { label: string; pattern: RegExp };

// High-risk factual claims that must come from the artisan, never the model.
const HIGH_RISK_CLAIMS: HighRiskClaim[] = [
  { label: "сертифікація", pattern: /сертифік\p{L}*|сертифікат\p{L}*/iu },
  { label: "гіпоалергенність", pattern: /гіпоалерген\p{L}*/iu },
  {
    label: "органічність",
    pattern: /органічн\p{L}*|(?<!\p{L})organic(?!\p{L})/iu,
  },
  { label: "екологічна чистота", pattern: /екологічно\s+чист\p{L}*/iu },
  { label: "дерматологічне тестування", pattern: /дерматологічн\p{L}*/iu },
  {
    label: "придатність для посудомийної машини",
    pattern: /посудомийн\p{L}*/iu,
  },
  { label: "придатність для мікрохвильовки", pattern: /мікрохвильов\p{L}*/iu },
  {
    label: "безпечність для контакту з їжею",
    pattern:
      /харчов\p{L}*\s+(?:глин|глазур|фарб|лак|покритт|пластик|силікон)\p{L}*|контакт\p{L}*\s+з\s+(?:їжею|харчами|продуктами)/iu,
  },
  {
    label: "безпечність",
    pattern:
      /безпечн\p{L}*\s+для\s+(?:дітей|немовлят|вагітних|алергік\p{L}*|шкіри|здоров['’]?я)/iu,
  },
];

/** Claims present in `generated` that the artisan never stated in `source`. */
export function findUnsupportedClaims(
  generated: string,
  source: string,
): HighRiskClaim[] {
  return HIGH_RISK_CLAIMS.filter(
    ({ pattern }) => pattern.test(generated) && !pattern.test(source),
  );
}

/** Drops whole sentences that contain one of the given claims. */
export function stripClaimSentences(
  text: string,
  claims: HighRiskClaim[],
): string {
  if (!claims.length) return text;
  return text
    .split("\n")
    .map((line) =>
      (line.match(/[^.!?…]+(?:[.!?…]+|$)\s*/gu) ?? [])
        .filter((sentence) =>
          claims.every(({ pattern }) => !pattern.test(sentence)),
        )
        .join("")
        .trimEnd(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function unsupportedClaimsNotice(labels: string[]): string {
  return `Я прибрав непідтверджені твердження (${labels.join(", ")}): їх немає у ваших відомостях. Якщо це правда, підтвердіть, будь ласка, — тоді їх можна додати.`;
}

export function multiplePricesNotice(amounts: string[]): string {
  return `Ви назвали кілька цін (${amounts.map((amount) => `${amount} грн`).join(", ")}). Обирати одну не потрібно: якщо це ціни різних варіантів, натисніть «+ Додати варіант» і збережіть кожну ціну окремим варіантом із короткою назвою (розмір, об’єм, комплектація).`;
}

/** Appends notices while keeping the reply within `maxLength` characters. */
export function appendNotices(
  reply: string,
  notices: string[],
  maxLength: number,
): string {
  if (!notices.length) return reply;
  const tail = notices.join("\n\n");
  const room = maxLength - tail.length - 2;
  if (room <= 0) return tail.slice(0, maxLength);
  const head =
    reply.length <= room
      ? reply
      : `${reply.slice(0, Math.max(0, room - 1)).replace(/[\uD800-\uDBFF]$/, "")}…`;
  return `${head}\n\n${tail}`;
}
