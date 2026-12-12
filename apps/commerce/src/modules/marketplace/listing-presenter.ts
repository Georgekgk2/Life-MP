import type { MarketplaceServiceType } from "../../types/service-types.js";
import {
  toPublicListingMedia,
  type PublicListingMedia,
} from "./listing-media.js";

export type PublicListingDecision = {
  to_state: string;
  rationale: string | null;
  created_at: string | Date;
};

export type PresentedListing = Record<string, unknown> & {
  media: PublicListingMedia[];
  latest_decision: PublicListingDecision | null;
  decision_history?: PublicListingDecision[];
};

/**
 * Variants stored before descriptions existed must still serialize with an
 * explicit `description: null` so clients can rely on the shape.
 */
function serializePriceVariants(value: unknown) {
  if (!Array.isArray(value)) return value ?? null;
  return value.map((variant) => {
    if (!variant || typeof variant !== "object" || Array.isArray(variant)) {
      return variant;
    }
    const record = variant as Record<string, unknown>;
    const description = record["description"];
    return {
      ...record,
      description:
        typeof description === "string" ? description.trim() || null : null,
    };
  });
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
  options: { includeDecisionHistory?: boolean } = {},
): Promise<PresentedListing[]> {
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

  const mediaByListing = new Map<string, PublicListingMedia[]>();
  for (const row of mediaRows) {
    const listingId = row["listing_id"] as string;
    const media = mediaByListing.get(listingId) ?? [];
    media.push(toPublicListingMedia(row));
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
    delete publicListing["moderation_decisions"];
    return {
      ...serializeListingFields(publicListing),
      media: mediaByListing.get(listingId) ?? [],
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
