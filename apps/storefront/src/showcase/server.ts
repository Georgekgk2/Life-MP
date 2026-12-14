import { cache } from "react";
import { isPublicContacts, type PublicContacts } from "@life/types";
import { z } from "zod";

import {
  fetchCommerce,
  getCommerceBackendUrl,
  safeParseJson,
} from "@/lib/artisan-bff";
import {
  artisanListingMediaSchema,
  normalizeArtisanListingDetails,
} from "@/schema/artisan-cabinet";
import {
  publicServiceReviewSchema,
  ratingSummarySchema,
  type PublicServiceReview,
  type RatingSummary,
} from "@/schema/inquiry-chat";
import {
  vendorCategoryOptions,
  vendorCategorySlugSchema,
} from "@/schema/vendor-product";

/** Public showcase of real approved listings. Off unless exactly "true". */
export function isShowcaseEnabled(): boolean {
  return process.env["SHOWCASE_ENABLED"] === "true";
}

/** Public marketplace AI assistant (beta). Off unless exactly "true". */
export function isPublicAiAssistantEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env["PUBLIC_AI_ASSISTANT_ENABLED"] === "true";
}

const showcaseListingSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  title: z.string().min(1),
  description: z.string(),
  listing_type: z.enum(["product", "service"]),
  category_slug: vendorCategorySlugSchema,
  price_uah: z.number().nullable().catch(null),
  duration: z.string().nullable().catch(null),
  media: z.array(artisanListingMediaSchema).catch([]),
  rating_summary: ratingSummarySchema.nullable().catch(null),
  artisan: z.object({
    public_contacts: z
      .custom<PublicContacts>(isPublicContacts)
      .optional()
      .catch(undefined),
    handle: z.string().min(1),
    name: z.string().min(1),
    summary: z.string().nullable().catch(null),
    location: z.string().nullable().catch(null),
    photo: z
      .object({
        id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
        width: z.number().nullable().catch(null),
        height: z.number().nullable().catch(null),
      })
      .nullable()
      .catch(null),
    rating_summary: ratingSummarySchema.nullable().catch(null),
  }),
});

function toRatingSummary(value: unknown): RatingSummary | null {
  const parsed = ratingSummarySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function parseListing(raw: unknown) {
  const parsed = showcaseListingSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const ratingSummary = toRatingSummary(parsed.data.rating_summary);
  const artisanRatingSummary =
    toRatingSummary(parsed.data.artisan.rating_summary) ?? ratingSummary;
  return {
    ...parsed.data,
    ...normalizeArtisanListingDetails(raw),
    rating_summary: ratingSummary,
    artisan: {
      ...parsed.data.artisan,
      rating_summary: artisanRatingSummary,
    },
  };
}

type ParsedShowcaseListing = NonNullable<ReturnType<typeof parseListing>>;

export type ShowcaseListing = Omit<
  ParsedShowcaseListing,
  "rating_summary" | "artisan"
> & {
  rating_summary?: RatingSummary | null;
  artisan: Omit<
    ParsedShowcaseListing["artisan"],
    "rating_summary" | "photo"
  > & {
    rating_summary?: RatingSummary | null;
    photo?: ParsedShowcaseListing["artisan"]["photo"];
  };
};
export type ShowcaseArtisan = ShowcaseListing["artisan"];

/** `null` means that the catalog could not be loaded. */
export const getShowcaseListings = cache(
  async (): Promise<ShowcaseListing[] | null> => {
    const backend = getCommerceBackendUrl();
    if (!backend) return null;

    const response = await fetchCommerce(
      `${backend}/public/showcase/listings`,
      { method: "GET" },
    );
    if (!response?.ok) return null;

    const body = await safeParseJson<{ listings?: unknown }>(response);
    if (!Array.isArray(body?.listings)) return null;
    // One malformed listing must not take the whole catalog down.
    return body.listings
      .map(parseListing)
      .filter((listing) => listing !== null);
  },
);

/**
 * Public verified-contact service reviews for one listing. Fail-open by
 * design: returns `null` when the feature is off or anything upstream goes
 * wrong, so a reviews outage can never take the listing page down with it.
 */
export async function fetchPublicListingServiceReviews(
  listingId: string,
): Promise<{
  reviews: PublicServiceReview[];
  rating_summary: RatingSummary | null;
} | null> {
  if (
    process.env["SERVICE_REVIEWS_ENABLED"] !== "true" ||
    process.env["INQUIRY_CHAT_ENABLED"] !== "true"
  ) {
    return null;
  }
  const backend = getCommerceBackendUrl();
  if (!backend) {
    return null;
  }

  const response = await fetchCommerce(
    `${backend}/public/showcase/listings/${encodeURIComponent(listingId)}/reviews`,
    { method: "GET" },
    5_000,
  );
  if (!response?.ok) {
    return null;
  }

  const body = await safeParseJson<{
    reviews?: unknown;
    rating_summary?: unknown;
  }>(response);
  if (!Array.isArray(body?.reviews)) {
    return null;
  }

  const reviews = body.reviews.flatMap((item) => {
    const parsed = publicServiceReviewSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  return {
    reviews,
    rating_summary: toRatingSummary(body.rating_summary),
  };
}

export function getCategoryLabel(slug: string): string | null {
  return (
    vendorCategoryOptions.find(({ value }) => value === slug)?.label ?? null
  );
}

export function getShowcaseArtisans(
  listings: ShowcaseListing[],
): { artisan: ShowcaseArtisan; listings: ShowcaseListing[] }[] {
  const byHandle = new Map<string, ShowcaseListing[]>();
  for (const listing of listings) {
    const { handle } = listing.artisan;
    byHandle.set(handle, [...(byHandle.get(handle) ?? []), listing]);
  }
  return [...byHandle.values()].map((own) => ({
    artisan: own[0]!.artisan,
    listings: own,
  }));
}
