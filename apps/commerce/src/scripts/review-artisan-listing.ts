import type { ExecArgs } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import { MARKETPLACE_MODULE } from "../modules/marketplace/constants";
import type { MarketplaceServiceType } from "../types/service-types";

const REVIEWABLE_STATES = [
  "submitted",
  "under_review",
  "changes_requested",
  "approved",
] as const;

const ALLOWED_OPERATOR_TARGET_STATES = [
  "under_review",
  "approved",
  "changes_requested",
  "rejected",
] as const;

type OperatorTargetState = (typeof ALLOWED_OPERATOR_TARGET_STATES)[number];

const OPERATOR_VALID_TRANSITIONS: Record<
  string,
  readonly OperatorTargetState[]
> = {
  submitted: ["under_review", "approved", "changes_requested", "rejected"],
  under_review: ["approved", "changes_requested", "rejected"],
  approved: ["rejected"],
};

function isAllowedOperatorTargetState(
  value: string,
): value is OperatorTargetState {
  return (ALLOWED_OPERATOR_TARGET_STATES as readonly string[]).includes(value);
}

function formatSubmittedAt(value: unknown): string {
  if (!value) {
    return "-";
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
}

export default async function reviewArtisanListing({ container }: ExecArgs) {
  const marketplaceService = container.resolve(
    MARKETPLACE_MODULE,
  ) as unknown as MarketplaceServiceType;

  const action = (process.env["LISTING_ACTION"] || "list").trim();

  if (action === "list") {
    const listings = await marketplaceService.listCatalogListings({
      state: [...REVIEWABLE_STATES],
    });

    if (listings.length === 0) {
      console.log(
        "[review-artisan-listing] No listings found in reviewable states.",
      );
      return;
    }

    const rows = listings.map((listing) => ({
      id: String(listing["id"] ?? ""),
      vendor_id: String(listing["vendor_id"] ?? ""),
      listing_type: String(listing["listing_type"] ?? "product"),
      category_slug:
        listing["category_slug"] === null ||
        listing["category_slug"] === undefined
          ? "-"
          : String(listing["category_slug"]),
      price_uah:
        listing["price_uah"] === null || listing["price_uah"] === undefined
          ? "-"
          : String(listing["price_uah"]),
      state: String(listing["state"] ?? ""),
      title: String(listing["title"] ?? ""),
      submitted_at: formatSubmittedAt(listing["submitted_at"]),
    }));

    console.table(rows);
    return;
  }

  if (action !== "decide") {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Unsupported LISTING_ACTION '${action}'. Expected 'list' or 'decide'.`,
    );
  }

  const listingId = (process.env["LISTING_ID"] || "").trim();
  const rawTargetState = (process.env["TARGET_STATE"] || "").trim();
  const reviewerId = (process.env["REVIEWER_ID"] || "").trim();
  const rationale = (process.env["RATIONALE"] || "").trim() || null;

  if (!listingId) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "LISTING_ID is required for LISTING_ACTION=decide.",
    );
  }

  if (!reviewerId) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "REVIEWER_ID is required for LISTING_ACTION=decide.",
    );
  }

  if (rawTargetState === "published") {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Operator CLI strictly forbids transitioning listings to 'published'.",
    );
  }

  if (!isAllowedOperatorTargetState(rawTargetState)) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Invalid TARGET_STATE '${rawTargetState}'. Allowed: ${ALLOWED_OPERATOR_TARGET_STATES.join(", ")}.`,
    );
  }

  const listing = await marketplaceService.retrieveCatalogListing(listingId);
  if (!listing) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Catalog listing '${listingId}' not found.`,
    );
  }

  const currentState = String(listing["state"] ?? "");
  const allowedTargets = OPERATOR_VALID_TRANSITIONS[currentState] ?? [];

  if (!allowedTargets.includes(rawTargetState)) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      `Cannot transition listing '${listingId}' from '${currentState}' to '${rawTargetState}'.`,
    );
  }

  const rawUpdatedAt = listing["updated_at"];
  const updatedAtMs =
    rawUpdatedAt instanceof Date
      ? rawUpdatedAt.getTime()
      : new Date(String(rawUpdatedAt ?? "")).getTime();
  if (!Number.isFinite(updatedAtMs)) {
    throw new MedusaError(
      MedusaError.Types.CONFLICT,
      "Listing updated_at is required for a safe moderation decision.",
    );
  }
  const expectedUpdatedAt = new Date(updatedAtMs).toISOString();

  await marketplaceService.decideCatalogListing({
    listingId,
    reviewerId,
    reviewerRole: "compliance_reviewer",
    targetState: rawTargetState,
    rationale: rationale ?? undefined,
    expectedState: currentState,
    expectedUpdatedAt,
  });

  console.log(
    `[review-artisan-listing] Listing ${listingId} transitioned: ${currentState} -> ${rawTargetState} (reviewer=${reviewerId}).`,
  );
}
