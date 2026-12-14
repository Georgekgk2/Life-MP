import { z } from "zod";
import { isPublicContacts, type PublicContacts } from "@life/types";
import type { MarketplaceServiceType } from "../../types/service-types.js";
import {
  isPublicVendorProfilePhotoAllowed,
  toPublicVendorProfilePhoto,
  type PublicVendorProfilePhoto,
} from "./listing-media.js";
import { presentListings } from "./listing-presenter.js";
import { normalizePublicPriceVariants } from "./price-variants.js";
import {
  createApprovedListingSnapshot,
  parseApprovedListingSnapshot,
} from "./listing-version.js";
import { isServiceReviewsEnabled } from "./service-reviews.js";

type Row = Record<string, unknown>;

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
    photo?: PublicVendorProfilePhoto | null;
    public_contacts?: PublicContacts;
    rating_summary?: { average_rating: number; review_count: number } | null;
  };
  rating_summary: { average_rating: number; review_count: number } | null;
};

/**
 * Food must show ingredients, allergens, storage and expiry. Listings have no
 * such fields yet, so food products stay out of the showcase.
 */
function isShowable(listing: Row): boolean {
  const snapshot = parseApprovedListingSnapshot(listing["approved_snapshot"]);
  const categorySlug = snapshot
    ? snapshot["category_slug"]
    : listing["category_slug"];
  const listingType = snapshot
    ? snapshot["listing_type"]
    : listing["listing_type"];
  const state = String(listing["state"]);
  const snapshotStates = [
    "draft",
    "changes_requested",
    "submitted",
    "under_review",
  ];
  return (
    (state === "approved" ||
      (snapshot !== null && snapshotStates.includes(state))) &&
    listing["synthetic"] !== true &&
    typeof categorySlug === "string" &&
    !(categorySlug === "yizha-i-smakolyky" && listingType !== "service")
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
  const loadedRows = await service.listPublicShowcaseCatalogListings(filter);
  const rows = loadedRows
    .map((row) => {
      if (row["state"] !== "approved") return row;
      let media = row["current_approved_media"];
      if (typeof media === "string") {
        try {
          media = JSON.parse(media) as unknown;
        } catch {
          media = [];
        }
      }
      return {
        ...row,
        approved_snapshot: createApprovedListingSnapshot(
          row,
          Array.isArray(media) ? (media as Record<string, unknown>[]) : [],
        ),
      };
    })
    .filter(isShowable)
    .map((row) => {
      const snapshot = parseApprovedListingSnapshot(row["approved_snapshot"]);
      return snapshot
        ? {
            ...row,
            ...snapshot,
            id: row["id"],
            vendor_id: row["vendor_id"],
            state: row["state"],
            approved_snapshot: snapshot,
          }
        : row;
    });
  if (rows.length === 0) return [];

  const vendorIds = [...new Set(rows.map((row) => row["vendor_id"] as string))];
  const reviewsEnabled = isServiceReviewsEnabled();
  const [vendors, profiles, presented] = await Promise.all([
    service.listVendors({ id: vendorIds, status: "active" }),
    service.listVendorProfiles({ vendor_id: vendorIds }),
    presentListings(rows, service, { usePublishedSnapshot: true }),
  ]);
  const listingSummaries: Map<
    string,
    { average_rating: number; review_count: number }
  > = new Map();
  const vendorSummaries: Map<
    string,
    { average_rating: number; review_count: number }
  > = new Map();
  if (
    reviewsEnabled &&
    typeof service.getApprovedRatingSummariesByListingIds === "function"
  ) {
    const listingIds = presented.map((row) => row["id"] as string);
    const byListing =
      await service.getApprovedRatingSummariesByListingIds(listingIds);
    for (const [listingId, summary] of byListing) {
      listingSummaries.set(listingId, {
        average_rating: summary.average_rating,
        review_count: summary.review_count,
      });
    }
    if (typeof service.getApprovedRatingSummaryByVendorId === "function") {
      for (const vendorId of vendorIds) {
        const summary =
          await service.getApprovedRatingSummaryByVendorId(vendorId);
        if (summary) {
          vendorSummaries.set(vendorId, {
            average_rating: summary.average_rating,
            review_count: summary.review_count,
          });
        }
      }
    }
  }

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
          price_variants: normalizePublicPriceVariants(row["price_variants"]),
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
          rating_summary: reviewsEnabled
            ? (listingSummaries.get(row["id"] as string) ?? null)
            : null,
          artisan: {
            handle: vendor["handle"] as string,
            name: vendor["name"] as string,
            summary: (profile?.["summary"] as string | null) ?? null,
            location: (profile?.["location"] as string | null) ?? null,
            photo: toPublicVendorProfilePhoto(profile),
            ...(isPublicContacts(contacts)
              ? { public_contacts: contacts }
              : {}),
            ...(reviewsEnabled
              ? { rating_summary: vendorSummaries.get(vendorId) ?? null }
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

/**
 * Resolves a public showcase profile photo for an active artisan who has at
 * least one visible listing. Never exposes storage keys.
 */
export async function findShowcaseArtisanPhoto(
  service: MarketplaceServiceType,
  handle: string,
  photoId: string,
): Promise<{ storageKey: string; mimeType: string; vendorId: string } | null> {
  if (!handle || !photoId) return null;
  const [vendor] = await service.listVendors({ handle, status: "active" });
  if (!vendor) return null;

  const vendorId = String(vendor["id"]);
  const [profile] = await service.listVendorProfiles({ vendor_id: vendorId });
  if (!profile || profile["photo_id"] !== photoId) return null;
  if (!isPublicVendorProfilePhotoAllowed(profile)) return null;

  const storageKey = profile["photo_storage_key"];
  if (typeof storageKey !== "string" || storageKey.length === 0) return null;

  const visible = await listShowcaseListings(service);
  if (!visible.some((entry) => entry.vendorId === vendorId)) return null;

  return {
    storageKey,
    mimeType:
      typeof profile["photo_mime_type"] === "string"
        ? profile["photo_mime_type"]
        : "image/webp",
    vendorId,
  };
}

export const ShowcaseInquiryInput = z.strictObject({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().max(254).email(),
  message: z.string().trim().min(10).max(2000),
  accepted_privacy: z.literal(true),
  /** Honeypot: people never see this field. */
  website: z.string().max(500).optional(),
});
