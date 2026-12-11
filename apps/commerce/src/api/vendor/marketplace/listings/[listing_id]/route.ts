import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants";
import {
  resolveVendorMembershipFromAuthContext,
  assertVendorListingAccess,
} from "../../../../../modules/marketplace/authorization";
import { getMediaUploadInfo } from "../../../../../modules/marketplace/listing-media";
import { presentListings } from "../../../../../modules/marketplace/listing-presenter";
import { resolveVendorListingUpdate } from "../../../../../modules/marketplace/vendor-listing-input";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../types/service-types";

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

  const updateData: Record<string, unknown> = {
    ...parseResult.data,
    id: listing.id,
  };

  const wasApprovedOrPublished =
    listing.state === "approved" || listing.state === "published";

  if (wasApprovedOrPublished) {
    updateData["state"] = "draft";
    updateData["submitted_at"] = null;
    updateData["published_at"] = null;
  }

  const updatedListing =
    await marketplaceService.updateCatalogListings(updateData);

  if (wasApprovedOrPublished) {
    await marketplaceService.createAuditEvents({
      actor_id:
        reqWithAuth.auth_context?.actor_id ||
        reqWithAuth.auth_context?.auth_identity_id,
      actor_type: "vendor_member",
      action: "vendor_listing_edited_from_approved",
      tenant_id: membership.vendor_id,
      listing_id: listing.id,
      payload: {
        from_state: listing.state,
        to_state: "draft",
      },
    });
  }

  const [presentedListing] = await presentListings(
    [updatedListing],
    marketplaceService,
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

  const allowedDeleteStates = new Set([
    "draft",
    "changes_requested",
    "submitted",
    "approved",
    "rejected",
  ]);

  if (!allowedDeleteStates.has(listing.state as string)) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Неможливо видалити позицію в цьому статусі.",
    );
  }

  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;

  await marketplaceService.updateCatalogListings({
    id: listing.id,
    state: "archived",
  });

  await marketplaceService.softDeleteCatalogListings([listing.id]);

  await marketplaceService.createAuditEvents({
    actor_id:
      reqWithAuth.auth_context?.actor_id ||
      reqWithAuth.auth_context?.auth_identity_id,
    actor_type: "vendor_member",
    action: "vendor_listing_archived",
    tenant_id: membership.vendor_id,
    listing_id: listing.id,
    payload: {
      from_state: listing.state,
      to_state: "archived",
    },
  });

  res.status(200).json({ deleted: true, id: listing.id });
}
