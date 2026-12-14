import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { resolveVendorMembershipFromAuthContext } from "../../../../../modules/marketplace/authorization";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants";
import { withListingMediaErrors } from "../../../../../modules/marketplace/listing-media";
import {
  deleteVendorProfilePhoto,
  uploadVendorProfilePhoto,
} from "../../../../../modules/marketplace/listing-media-transfer";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../types/service-types";
import { getVendorProfilePayload } from "../route";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { auth_context: authContext } = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    authContext,
    req.scope,
  );
  const actorId = authContext?.actor_id || membership.auth_identity_id;

  await withListingMediaErrors(res, async () => {
    await uploadVendorProfilePhoto(req, res, membership, actorId);
    const service = req.scope.resolve(
      MARKETPLACE_MODULE,
    ) as MarketplaceServiceType;
    res
      .status(200)
      .json(
        await getVendorProfilePayload(
          service,
          membership.vendor_id,
          membership,
        ),
      );
  });
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const { auth_context: authContext } = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    authContext,
    req.scope,
  );
  const actorId = authContext?.actor_id || membership.auth_identity_id;

  await withListingMediaErrors(res, async () => {
    await deleteVendorProfilePhoto(req.scope, membership, actorId);
    const service = req.scope.resolve(
      MARKETPLACE_MODULE,
    ) as MarketplaceServiceType;
    res
      .status(200)
      .json(
        await getVendorProfilePayload(
          service,
          membership.vendor_id,
          membership,
        ),
      );
  });
}
