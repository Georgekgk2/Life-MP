import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants";
import {
  resolveVendorMembershipFromAuthContext,
  assertVendorListingAccess,
} from "../../../../../modules/marketplace/authorization";
import {
  cleanupArchivedListing,
  findLinkedProductIds,
  recordArchiveCleanupOutcome,
} from "../../../../../modules/marketplace/listing-archive-cleanup";
import { getMediaUploadInfo } from "../../../../../modules/marketplace/listing-media";
import { presentListings } from "../../../../../modules/marketplace/listing-presenter";
import { resolveVendorListingUpdate } from "../../../../../modules/marketplace/vendor-listing-input";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../types/service-types";

const ArchiveListingInput = z.strictObject({
  expected_updated_at: z.string().datetime({ offset: true }),
});

export {
  resolveVendorListingUpdate,
  VendorListingUpdateInput,
} from "../../../../../modules/marketplace/vendor-listing-input";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );

  const listingId = req.params["listing_id"] as string;
  const listing = await assertVendorListingAccess(
    membership,
    listingId,
    req.scope,
  );

  const [presentedListing] = await presentListings(
    [listing],
    req.scope.resolve(MARKETPLACE_MODULE) as MarketplaceServiceType,
    { mediaAudience: "vendor" },
  );
  res
    .status(200)
    .json({ listing: presentedListing, media_upload: getMediaUploadInfo() });
}

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );

  const listingId = req.params["listing_id"] as string;
  const listing = await assertVendorListingAccess(
    membership,
    listingId,
    req.scope,
  );

  const allowedPatchStates = new Set([
    "draft",
    "changes_requested",
    "approved",
  ]);
  if (!allowedPatchStates.has(listing.state as string)) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      listing.state === "submitted" || listing.state === "under_review"
        ? "Неможливо редагувати виріб під час перевірки."
        : "Неможливо редагувати позицію в цьому статусі.",
    );
  }

  const parseResult = resolveVendorListingUpdate(req.body, listing);
  if (!parseResult.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Invalid listing update input: ${parseResult.error.message}`,
    );
  }

  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;

  const updatedAt = (listing as unknown as Record<string, unknown>)[
    "updated_at"
  ];
  if (!updatedAt) {
    throw new MedusaError(
      MedusaError.Types.CONFLICT,
      "Не вдалося перевірити версію позиції. Оновіть сторінку.",
    );
  }
  const updatedListing = await marketplaceService.updateVendorCatalogListing({
    listingId: listing.id,
    vendorId: membership.vendor_id,
    expectedUpdatedAt:
      updatedAt instanceof Date ? updatedAt.toISOString() : String(updatedAt),
    updates: parseResult.data,
    actorId:
      reqWithAuth.auth_context?.actor_id ||
      reqWithAuth.auth_context?.auth_identity_id ||
      "",
  });

  const [presentedListing] = await presentListings(
    [updatedListing],
    marketplaceService,
    { mediaAudience: "vendor" },
  );
  res.status(200).json({ listing: presentedListing });
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );

  const listingId = req.params["listing_id"] as string;
  const listing = await assertVendorListingAccess(
    membership,
    listingId,
    req.scope,
  );
  const parsed = ArchiveListingInput.safeParse(req.body);
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Очікується актуальна версія позиції для архівації.",
    );
  }

  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const updatedAt = (listing as unknown as Record<string, unknown>)[
    "updated_at"
  ];
  if (!updatedAt) {
    throw new MedusaError(
      MedusaError.Types.CONFLICT,
      "Не вдалося перевірити версію позиції. Оновіть сторінку.",
    );
  }
  const actorId =
    reqWithAuth.auth_context?.actor_id ||
    reqWithAuth.auth_context?.auth_identity_id ||
    "";
  const { productIds, lookupFailed } = await findLinkedProductIds(
    req.scope,
    listing.id,
  );
  const { storageKeys } = await marketplaceService.archiveVendorCatalogListing({
    listingId: listing.id,
    vendorId: membership.vendor_id,
    expectedUpdatedAt: parsed.data.expected_updated_at,
    actorId,
  });
  const cleanup = await cleanupArchivedListing(req.scope, {
    listingId: listing.id,
    storageKeys,
    productIds,
  });
  await recordArchiveCleanupOutcome(req.scope, {
    listingId: listing.id,
    vendorId: membership.vendor_id,
    actorId,
    result: cleanup,
    productLookupFailed: lookupFailed,
  });

  res.status(200).json({ deleted: true, id: listing.id });
}
