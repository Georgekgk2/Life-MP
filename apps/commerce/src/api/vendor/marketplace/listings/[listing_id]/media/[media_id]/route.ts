import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { resolveVendorMembershipFromAuthContext } from "../../../../../../../modules/marketplace/authorization";
import { withListingMediaErrors } from "../../../../../../../modules/marketplace/listing-media";
import { deleteListingMedia } from "../../../../../../../modules/marketplace/listing-media-transfer";
import type { AuthenticatedReq } from "../../../../../../../types/service-types";

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const { auth_context: authContext } = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    authContext,
    req.scope,
  );

  await withListingMediaErrors(res, async () => {
    const id = await deleteListingMedia(
      req,
      membership,
      authContext?.actor_id || membership.auth_identity_id,
    );
    res.status(200).json({ id, deleted: true });
  });
}
