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
  vendorCategoryOptions,
  vendorCategorySlugSchema,
} from "@/schema/vendor-product";

/** Public showcase of real approved listings. Off unless exactly "true". */
export function isShowcaseEnabled(): boolean {
  return process.env["SHOWCASE_ENABLED"] === "true";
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
  artisan: z.object({
    public_contacts: z
      .custom<PublicContacts>(isPublicContacts)
      .optional()
      .catch(undefined),
    handle: z.string().min(1),
    name: z.string().min(1),
    summary: z.string().nullable().catch(null),
    location: z.string().nullable().catch(null),
  }),
});

function parseListing(raw: unknown) {
  const parsed = showcaseListingSchema.safeParse(raw);
  return parsed.success
    ? { ...parsed.data, ...normalizeArtisanListingDetails(raw) }
    : null;
}

export type ShowcaseListing = NonNullable<ReturnType<typeof parseListing>>;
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
