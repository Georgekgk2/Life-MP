import { createHash } from "node:crypto";
import { z } from "zod";
import type { MarketplaceServiceType } from "../../types/service-types.js";
import { listShowcaseListings } from "../marketplace/showcase.js";
import { redactContacts } from "./assistant-contract.js";
import {
  detectRegulatedListingKind,
  missingMandatoryFacts,
} from "./listing-fact-guard.js";

export const VENDOR_INSIGHT_DAILY_LIMIT = 6;
export const MARKET_MEDIAN_MIN_SAMPLE = 5;

export type VendorMetricsV1 = {
  window_days: 30;
  profile: {
    summary_missing: boolean;
    location_missing: boolean;
    public_contacts_missing: boolean;
    profile_photo_missing: boolean;
  };
  listings: {
    total: number;
    by_type: { product: number; service: number };
    by_state: Record<string, number>;
    approved_public: number;
    with_price_uah: number;
    approved_without_media: number;
    mandatory_facts_missing: {
      food_listings: number;
      cosmetics_listings: number;
    };
  };
  media: {
    total: number;
    avg_per_approved_1dp: number;
  };
  price_position: Array<{
    category_slug: string;
    sample_size: number;
    median_uah: number | null;
    own_price_uah: number | null;
    ratio_1dp: number | null;
    insufficient_data: boolean;
  }>;
  inquiries_30d: {
    new_threads: number;
    buyer_messages: number;
    vendor_messages: number;
    unread_threads: number;
    unread_buyer_messages: number;
    completed_threads: number;
  };
  reviews: {
    average_rating: number | null;
    review_count: number;
  };
  audit_30d: {
    media_added: number;
    media_removed: number;
    submitted: number;
    edited_from_approved: number;
    archived_or_withdrawn: number;
    restored: number;
  };
};

export type VendorInsightCard = {
  title: string;
  why: string;
  action: string;
  priority: "high" | "medium" | "low";
  metric_label: string;
};

export type VendorInsightAdvice = {
  summary: string;
  cards: VendorInsightCard[];
};

/** Recursive key-sorted JSON: stable regardless of object key insertion order. */
export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function fingerprintMetrics(metrics: VendorMetricsV1): string {
  return createHash("sha256").update(stableStringify(metrics)).digest("hex");
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  const lower = sorted[middle - 1];
  const upper = sorted[middle];
  if (lower === undefined || upper === undefined) return null;
  return (lower + upper) / 2;
}

function numericPrice(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isBlank(value: unknown): boolean {
  return typeof value !== "string" || value.trim().length === 0;
}

function contactsMissing(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return true;
  return !Object.values(value as Record<string, unknown>).some(
    (item) => typeof item === "string" && item.trim().length > 0,
  );
}

const zeroInquiries = {
  new_threads: 0,
  buyer_messages: 0,
  vendor_messages: 0,
  unread_threads: 0,
  unread_buyer_messages: 0,
  completed_threads: 0,
};

const zeroAudit = {
  media_added: 0,
  media_removed: 0,
  submitted: 0,
  edited_from_approved: 0,
  archived_or_withdrawn: 0,
  restored: 0,
};

function toCount(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

export async function buildVendorMetricsSnapshot(
  service: MarketplaceServiceType,
  vendorId: string,
  now: Date = new Date(),
): Promise<VendorMetricsV1> {
  const sinceIso = new Date(
    now.getTime() - 30 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [profiles, listings, medias] = await Promise.all([
    service.listVendorProfiles({ vendor_id: vendorId }),
    service.listCatalogListings({ vendor_id: vendorId }),
    service.listListingMedias({ vendor_id: vendorId }),
  ]);
  const profile = profiles?.[0] ?? null;

  const ratingSummary =
    typeof service.getApprovedRatingSummaryByVendorId === "function"
      ? await service.getApprovedRatingSummaryByVendorId(vendorId)
      : null;

  const aggregates =
    typeof service.getVendorInsightAggregates === "function"
      ? await service.getVendorInsightAggregates(vendorId, sinceIso)
      : null;
  const aggregatesRecord = (
    aggregates && typeof aggregates === "object" ? aggregates : {}
  ) as Record<string, unknown>;
  const inquirySource = (aggregatesRecord["inquiries_30d"] ??
    aggregatesRecord["inquiries"] ??
    {}) as Record<string, unknown>;
  const auditSource = (aggregatesRecord["audit_30d"] ??
    aggregatesRecord["audit"] ??
    {}) as Record<string, unknown>;

  const showcase = await listShowcaseListings(service);

  const byType = { product: 0, service: 0 };
  const byState: Record<string, number> = {};
  let withPrice = 0;
  let approvedPublic = 0;
  let foodMissing = 0;
  let cosmeticsMissing = 0;

  for (const listing of listings ?? []) {
    const type = String(listing["listing_type"] ?? "");
    if (type === "product") byType.product += 1;
    else if (type === "service") byType.service += 1;

    const state =
      typeof listing["state"] === "string" && listing["state"] !== ""
        ? listing["state"]
        : "draft";
    byState[state] = (byState[state] ?? 0) + 1;
    if (state === "approved") approvedPublic += 1;
    if (numericPrice(listing["price_uah"]) !== null) withPrice += 1;

    const title = typeof listing["title"] === "string" ? listing["title"] : "";
    const description =
      typeof listing["description"] === "string" ? listing["description"] : "";
    const kind = detectRegulatedListingKind({
      type,
      categorySlug:
        typeof listing["category_slug"] === "string"
          ? listing["category_slug"]
          : null,
      texts: [title, description],
    });
    if (kind) {
      const missing = missingMandatoryFacts(kind, `${title}\n${description}`);
      if (missing.length > 0) {
        if (kind === "food") foodMissing += 1;
        else cosmeticsMissing += 1;
      }
    }
  }

  const sortedByState: Record<string, number> = {};
  for (const key of Object.keys(byState).sort()) {
    sortedByState[key] = byState[key] ?? 0;
  }

  const mediaListingIds = new Set<string>();
  for (const media of medias ?? []) {
    if (typeof media["listing_id"] === "string") {
      mediaListingIds.add(media["listing_id"]);
    }
  }
  let approvedWithoutMedia = 0;
  for (const listing of listings ?? []) {
    if (listing["state"] !== "approved") continue;
    const id = typeof listing["id"] === "string" ? listing["id"] : "";
    if (!mediaListingIds.has(id)) approvedWithoutMedia += 1;
  }

  const mediaTotal = (medias ?? []).length;
  const avgPerApproved =
    approvedPublic > 0
      ? Math.round((mediaTotal / approvedPublic) * 10) / 10
      : 0;

  const categories = [
    ...new Set(
      (listings ?? [])
        .map((listing) =>
          typeof listing["category_slug"] === "string" &&
          listing["category_slug"] !== ""
            ? listing["category_slug"]
            : null,
        )
        .filter((category): category is string => category !== null),
    ),
  ].sort();

  const pricePosition: VendorMetricsV1["price_position"] = categories.map(
    (category) => {
      const marketPrices = showcase
        .map((entry) => entry.listing)
        .filter((listing) => listing.category_slug === category)
        .map((listing) => numericPrice(listing.price_uah))
        .filter((price): price is number => price !== null);

      const ownApprovedPrices = (listings ?? [])
        .filter(
          (listing) =>
            listing["category_slug"] === category &&
            listing["state"] === "approved",
        )
        .map((listing) => numericPrice(listing["price_uah"]))
        .filter((price): price is number => price !== null);
      const ownAllPrices = (listings ?? [])
        .filter((listing) => listing["category_slug"] === category)
        .map((listing) => numericPrice(listing["price_uah"]))
        .filter((price): price is number => price !== null);
      const ownMedian = median(ownApprovedPrices) ?? median(ownAllPrices);

      const sampleSize = marketPrices.length;
      if (sampleSize < MARKET_MEDIAN_MIN_SAMPLE) {
        return {
          category_slug: category,
          sample_size: sampleSize,
          median_uah: null,
          own_price_uah: ownMedian,
          ratio_1dp: null,
          insufficient_data: true,
        };
      }
      const marketMedian = median(marketPrices);
      const ratio =
        marketMedian !== null &&
        marketMedian > 0 &&
        ownMedian !== null &&
        ownMedian > 0
          ? Math.round((ownMedian / marketMedian) * 10) / 10
          : null;
      return {
        category_slug: category,
        sample_size: sampleSize,
        median_uah: marketMedian,
        own_price_uah: ownMedian,
        ratio_1dp: ratio,
        insufficient_data: false,
      };
    },
  );

  return {
    window_days: 30,
    profile: {
      summary_missing: isBlank(profile?.["summary"]),
      location_missing: isBlank(profile?.["location"]),
      public_contacts_missing: contactsMissing(profile?.["public_contacts"]),
      profile_photo_missing: isBlank(profile?.["photo_id"]),
    },
    listings: {
      total: (listings ?? []).length,
      by_type: byType,
      by_state: sortedByState,
      approved_public: approvedPublic,
      with_price_uah: withPrice,
      approved_without_media: approvedWithoutMedia,
      mandatory_facts_missing: {
        food_listings: foodMissing,
        cosmetics_listings: cosmeticsMissing,
      },
    },
    media: {
      total: mediaTotal,
      avg_per_approved_1dp: avgPerApproved,
    },
    price_position: pricePosition,
    inquiries_30d: {
      ...zeroInquiries,
      new_threads: toCount(inquirySource["new_threads"]),
      buyer_messages: toCount(inquirySource["buyer_messages"]),
      vendor_messages: toCount(inquirySource["vendor_messages"]),
      unread_threads: toCount(inquirySource["unread_threads"]),
      unread_buyer_messages: toCount(inquirySource["unread_buyer_messages"]),
      completed_threads: toCount(inquirySource["completed_threads"]),
    },
    reviews: {
      average_rating:
        ratingSummary &&
        typeof ratingSummary.average_rating === "number" &&
        Number.isFinite(ratingSummary.average_rating)
          ? ratingSummary.average_rating
          : null,
      review_count: toCount(ratingSummary?.review_count),
    },
    audit_30d: {
      ...zeroAudit,
      media_added: toCount(auditSource["media_added"]),
      media_removed: toCount(auditSource["media_removed"]),
      submitted: toCount(auditSource["submitted"]),
      edited_from_approved: toCount(auditSource["edited_from_approved"]),
      archived_or_withdrawn: toCount(auditSource["archived_or_withdrawn"]),
      restored: toCount(auditSource["restored"]),
    },
  };
}

export const VENDOR_INSIGHTS_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string", minLength: 10, maxLength: 320 },
    cards: {
      type: "array",
      minItems: 3,
      maxItems: 5,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string", minLength: 1, maxLength: 80 },
          why: { type: "string", minLength: 1, maxLength: 240 },
          action: { type: "string", minLength: 1, maxLength: 240 },
          priority: { type: "string", enum: ["high", "medium", "low"] },
          metric_label: { type: "string", minLength: 1, maxLength: 80 },
        },
        required: ["title", "why", "action", "priority", "metric_label"],
      },
    },
  },
  required: ["summary", "cards"],
} as const;

export const PROFILE_PHOTO_TRUST_CARD: VendorInsightCard = {
  title: "Додайте реальне фото майстра в профіль",
  why: "У профілі ще немає вашого фото (profile.profile_photo_missing). Без фото самого майстра рівень довіри покупців до майстра та його пропозицій нижчий.",
  action:
    "Завантажте реальне фото профілю в розділі «Профіль майстерні» — воно показуватиметься на сторінці «Майстри».",
  priority: "high",
  metric_label: "profile.profile_photo_missing",
};

export function ensureProfilePhotoWarningCard(
  advice: VendorInsightAdvice,
  metrics: VendorMetricsV1,
): VendorInsightAdvice {
  if (!metrics.profile.profile_photo_missing) return advice;
  const alreadyHasWarning = advice.cards.some(
    (card) => card.metric_label === "profile.profile_photo_missing",
  );
  if (alreadyHasWarning) return advice;
  return {
    ...advice,
    cards: [PROFILE_PHOTO_TRUST_CARD, ...advice.cards].slice(0, 5),
  };
}

export function buildVendorInsightsPrompt(metrics: VendorMetricsV1): string {
  const hasInsufficientPrice = metrics.price_position.some(
    (entry) => entry.insufficient_data,
  );
  const insufficientNote = hasInsufficientPrice
    ? " Деякі категорії мають insufficient_data: для них чесно скажи, що даних ринку замало, і не роби висновків про цінову позицію."
    : "";
  const profilePhotoRule = metrics.profile.profile_photo_missing
    ? ' Оскільки profile.profile_photo_missing є true, ОБОВ’ЯЗКОВО додай окрему картку з priority="high" і metric_label="profile.profile_photo_missing": попередь майстра, що не варто залишати профіль без фото самого майстра, оскільки це напряму впливає на рівень довіри до майстра та до його пропозицій з боку користувачів, і порадь завантажити реальне фото в профілі кабінету.'
    : "";
  return `Ти — аналітик кабінету майстра українського маркетплейсу ЛАЙФ. За переданими реальними агрегованими показниками (metrics) підготуй короткі практичні поради для власника кабінету українською мовою.

Кожна картка ОБОВ'ЯЗКОВО посилається на реальний показник із metrics у полі why і називає цей показник у полі metric_label (наприклад: profile.profile_photo_missing, listings.approved_without_media, inquiries_30d.unread_threads, reviews.review_count, price_position.ratio_1dp). Не вигадуй цифр, яких немає в metrics.

Якщо insufficient_data є правдивим для категорії, або review_count === 0, або inquiries_30d.new_threads === 0, чесно скажи про це у відповідних картках і НЕ стверджуй ринкові тренди, назви конкурентів чи вигадані числа.${insufficientNote}${profilePhotoRule} Поле audit_30d описуй як «зафіксовані дії» — це лише дії, які система зафіксувала в журналі; редагування чернеток у цей журнал не потрапляє, тож не припускай повну активність автора за audit_30d.

summary: 10–320 символів, стислий висновок лише на основі metrics. cards: від 3 до 5 карток; title до 80 символів, why до 240 символів, action до 240 символів, metric_label до 80 символів; priority — лише high, medium або low.

Лише звичайний текст без HTML. Не додавай контактів, імен, посилань чи персональних даних. Не роби медичних чи лікувальних тверджень і не обіцяй результатів для здоров'я. Не передавай назви, описи товарів чи інші ідентифікатори інших майстрів — у metrics їх немає, і вигадувати їх не можна.`;
}

const insightCardSchema = z
  .object({
    title: z.string(),
    why: z.string(),
    action: z.string(),
    priority: z.enum(["high", "medium", "low"]),
    metric_label: z.string(),
  })
  .strict();

const insightResponseLooseSchema = z
  .object({
    summary: z.string(),
    cards: z.array(z.record(z.string(), z.unknown())),
  })
  .strict();

function hasControlChar(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159);
  });
}

function cleanText(value: string): string {
  return redactContacts(value).trim();
}

export function validateVendorInsightsResponse(
  raw: unknown,
): VendorInsightAdvice {
  const parsed = insightResponseLooseSchema.safeParse(raw);
  if (!parsed.success) throw new Error("Invalid insights response");

  const summary = cleanText(parsed.data.summary);
  if (
    summary.length < 10 ||
    summary.length > 320 ||
    hasControlChar(summary) ||
    /[<>]/.test(summary)
  ) {
    throw new Error("Invalid insights response");
  }

  const cards: VendorInsightCard[] = [];
  for (const rawCard of parsed.data.cards) {
    const cardParsed = insightCardSchema.safeParse(rawCard);
    if (!cardParsed.success) continue;
    const card: VendorInsightCard = {
      title: cleanText(cardParsed.data.title),
      why: cleanText(cardParsed.data.why),
      action: cleanText(cardParsed.data.action),
      priority: cardParsed.data.priority,
      metric_label: cleanText(cardParsed.data.metric_label),
    };
    if (
      card.title.length === 0 ||
      card.title.length > 80 ||
      card.why.length === 0 ||
      card.why.length > 240 ||
      card.action.length === 0 ||
      card.action.length > 240 ||
      card.metric_label.length === 0 ||
      card.metric_label.length > 80
    ) {
      continue;
    }
    const texts = [card.title, card.why, card.action, card.metric_label];
    if (texts.some((text) => hasControlChar(text) || /[<>]/.test(text))) {
      continue;
    }
    cards.push(card);
    if (cards.length >= 5) break;
  }

  if (cards.length === 0) throw new Error("Invalid insights response");
  return { summary, cards };
}
