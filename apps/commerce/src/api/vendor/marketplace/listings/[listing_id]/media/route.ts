import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { resolveVendorMembershipFromAuthContext } from "../../../../../../modules/marketplace/authorization";
import { withListingMediaErrors } from "../../../../../../modules/marketplace/listing-media";
import { uploadListingMedia } from "../../../../../../modules/marketplace/listing-media-transfer";
import type { AuthenticatedReq } from "../../../../../../types/service-types";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { auth_context: authContext } = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    authContext,
    req.scope,
  );

  await withListingMediaErrors(res, async () => {
    const media = await uploadListingMedia(
      req,
      res,
      membership,
      authContext?.actor_id || membership.auth_identity_id,
    );
    res.status(201).json({ media });
  });
}
