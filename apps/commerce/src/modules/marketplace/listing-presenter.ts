import type { MarketplaceServiceType } from "../../types/service-types.js";
import {
  toAdminListingMedia,
  toPublicListingMedia,
  toVendorListingMedia,
  type AdminListingMedia,
  type PublicListingMedia,
  type VendorListingMedia,
} from "./listing-media.js";
import {
  parseApprovedListingSnapshot,
  publicApprovedListingSnapshot,
} from "./listing-version.js";
import { normalizePublicPriceVariants } from "./price-variants.js";

export type PublicListingDecision = {
  to_state: string;
  rationale: string | null;
  created_at: string | Date;
};

export type ListingMediaAudience = "public" | "vendor" | "admin";

export type PresentedListing = Record<string, unknown> & {
  media: Array<PublicListingMedia | VendorListingMedia | AdminListingMedia>;
  latest_decision: PublicListingDecision | null;
  decision_history?: PublicListingDecision[];
};

function serializeMediaForAudience(
  media: Record<string, unknown>,
  audience: ListingMediaAudience,
): PublicListingMedia | VendorListingMedia | AdminListingMedia {
  if (audience === "admin") return toAdminListingMedia(media);
  if (audience === "vendor") return toVendorListingMedia(media);
  return toPublicListingMedia(media);
}

/**
 * Variants stored before descriptions existed must still serialize with an
 * explicit `description: null` so clients can rely on the shape.
 */
function serializePriceVariants(value: unknown) {
  return normalizePublicPriceVariants(value);
}

export function serializeListingFields(listing: Record<string, unknown>) {
  const legacyFormat = listing["service_format"] ?? null;
  return {
    ...listing,
    price_variants: serializePriceVariants(listing["price_variants"]),
    service_format: legacyFormat,
    service_formats:
      listing["service_formats"] ??
      (legacyFormat === null ? null : [legacyFormat]),
    service_participation: listing["service_participation"] ?? null,
    min_participants: listing["min_participants"] ?? null,
    max_participants: listing["max_participants"] ?? null,
    price_unit: listing["price_unit"] ?? null,
  };
}

/**
 * Adds photos and the latest moderation decision to listings using one query
 * per relation. Raw relations are dropped so that storage keys and reviewer
 * ids cannot leak even when the caller loaded them.
 */
export async function presentListings(
  listings: Record<string, unknown>[],
  marketplaceService: Pick<
    MarketplaceServiceType,
    "listListingMedias" | "listModerationDecisions"
  >,
  options: {
    includeDecisionHistory?: boolean;
    usePublishedSnapshot?: boolean;
    mediaAudience?: ListingMediaAudience;
  } = {},
): Promise<PresentedListing[]> {
  const mediaAudience = options.mediaAudience ?? "public";
  if (listings.length === 0) return [];

  const listingIds = listings.map((listing) => listing["id"] as string);
  const [mediaRows, decisionRows] = await Promise.all([
    marketplaceService.listListingMedias(
      { listing_id: listingIds },
      { order: { position: "ASC" } },
    ),
    marketplaceService.listModerationDecisions(
      { listing_id: listingIds },
      { order: { created_at: "DESC", id: "DESC" } },
    ),
  ]);

  const mediaByListing = new Map<
    string,
    Array<PublicListingMedia | VendorListingMedia | AdminListingMedia>
  >();
  for (const row of mediaRows) {
    const listingId = row["listing_id"] as string;
    const media = mediaByListing.get(listingId) ?? [];
    media.push(serializeMediaForAudience(row, mediaAudience));
    mediaByListing.set(listingId, media);
  }

  const decisionByListing = new Map<string, PublicListingDecision>();
  for (const row of decisionRows) {
    const listingId = row["listing_id"] as string;
    if (decisionByListing.has(listingId)) continue;
    decisionByListing.set(listingId, {
      to_state: row["to_state"] as string,
      rationale: (row["rationale"] as string | null) ?? null,
      created_at: row["created_at"] as string | Date,
    });
  }

  return listings.map((listing) => {
    const listingId = listing["id"] as string;
    const publicListing = { ...listing };
    const snapshot = parseApprovedListingSnapshot(
      publicListing["approved_snapshot"],
    );
    delete publicListing["moderation_decisions"];
    delete publicListing["approved_snapshot"];
    // Raw showcase media aggregation carries storage keys and the new
    // source/moderation columns; it must never ride along on a listing.
    delete publicListing["current_approved_media"];
    publicListing["published_version"] = snapshot
      ? publicApprovedListingSnapshot(snapshot)
      : null;
    const publishedMedia = snapshot?.media.map((row) =>
      serializeMediaForAudience(row, mediaAudience),
    );
    return {
      ...serializeListingFields(publicListing),
      media:
        (options.usePublishedSnapshot ? publishedMedia : null) ??
        mediaByListing.get(listingId) ??
        [],
      latest_decision: decisionByListing.get(listingId) ?? null,
      ...(options.includeDecisionHistory
        ? {
            decision_history: decisionRows
              .filter((row) => row["listing_id"] === listingId)
              .map((row) => ({
                to_state: row["to_state"] as string,
                rationale: (row["rationale"] as string | null) ?? null,
                created_at: row["created_at"] as string | Date,
              })),
          }
        : {}),
    };
  });
}
