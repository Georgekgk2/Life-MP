import { z } from "zod";
import { isPublicContacts, type PublicContacts } from "@life/types";
import type { MarketplaceServiceType } from "../../types/service-types.js";
import { presentListings } from "./listing-presenter.js";

type Row = Record<string, unknown>;

// ponytail: one page without pagination; add it before the catalog outgrows this.
const SHOWCASE_LIMIT = 200;

export type ShowcaseListing = {
  id: string;
  title: string;
  description: string;
  listing_type: string;
  category_slug: string;
  price_uah: number | null;
  price_variants: unknown;
  service_formats: unknown;
  service_participation: unknown;
  min_participants: unknown;
  max_participants: unknown;
  price_unit: unknown;
  duration: string | null;
  media: { id: string; width: number; height: number }[];
  artisan: {
    handle: string;
    name: string;
    summary: string | null;
    location: string | null;
    public_contacts?: PublicContacts;
  };
};

/**
 * Food must show ingredients, allergens, storage and expiry. Listings have no
 * such fields yet, so food products stay out of the showcase.
 */
function isShowable(listing: Row): boolean {
  return (
    listing["state"] === "approved" &&
    listing["synthetic"] !== true &&
    typeof listing["category_slug"] === "string" &&
    !(
      listing["category_slug"] === "yizha-i-smakolyky" &&
      listing["listing_type"] !== "service"
    )
  );
}

/**
 * Approved listings of active workshops. The result is an allow-list
 * projection: no vendor ids, account emails, moderation data or storage keys.
 */
export async function listShowcaseListings(
  service: MarketplaceServiceType,
  filter: { id?: string } = {},
): Promise<{ listing: ShowcaseListing; vendorId: string }[]> {
  const rows = (
    await service.listCatalogListings(
      { ...filter, state: "approved" },
      { order: { created_at: "DESC" }, take: SHOWCASE_LIMIT },
    )
  ).filter(isShowable);
  if (rows.length === 0) return [];

  const vendorIds = [...new Set(rows.map((row) => row["vendor_id"] as string))];
  const [vendors, profiles, presented] = await Promise.all([
    service.listVendors({ id: vendorIds, status: "active" }),
    service.listVendorProfiles({ vendor_id: vendorIds }),
    presentListings(rows, service),
  ]);

  return presented.flatMap((row) => {
    const vendorId = row["vendor_id"] as string;
    const vendor = vendors.find((item) => item["id"] === vendorId);
    if (!vendor) return [];
    const profile = profiles.find((item) => item["vendor_id"] === vendorId);
    const contacts = profile?.["public_contacts"];
    return [
      {
        vendorId,
        listing: {
          id: row["id"] as string,
          title: row["title"] as string,
          description: row["description"] as string,
          listing_type: row["listing_type"] as string,
          category_slug: row["category_slug"] as string,
          price_uah: (row["price_uah"] as number | null) ?? null,
          price_variants: row["price_variants"],
          service_formats: row["service_formats"],
          service_participation: row["service_participation"],
          min_participants: row["min_participants"],
          max_participants: row["max_participants"],
          price_unit: row["price_unit"],
          duration: (row["duration"] as string | null) ?? null,
          media: row.media.map(({ id, width, height }) => ({
            id,
            width,
            height,
          })),
          artisan: {
            handle: vendor["handle"] as string,
            name: vendor["name"] as string,
            summary: (profile?.["summary"] as string | null) ?? null,
            location: (profile?.["location"] as string | null) ?? null,
            ...(isPublicContacts(contacts)
              ? { public_contacts: contacts }
              : {}),
          },
        },
      },
    ];
  });
}

export async function findShowcaseListing(
  service: MarketplaceServiceType,
  id: string,
) {
  const [found] = await listShowcaseListings(service, { id });
  return found ?? null;
}

export const ShowcaseInquiryInput = z.strictObject({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().max(254).email(),
  message: z.string().trim().min(10).max(2000),
  accepted_privacy: z.literal(true),
  /** Honeypot: people never see this field. */
  website: z.string().max(500).optional(),
});
