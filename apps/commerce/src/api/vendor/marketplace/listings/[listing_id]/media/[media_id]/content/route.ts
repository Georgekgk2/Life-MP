import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { resolveVendorMembershipFromAuthContext } from "../../../../../../../../modules/marketplace/authorization";
import { withListingMediaErrors } from "../../../../../../../../modules/marketplace/listing-media";
import { sendListingMediaContent } from "../../../../../../../../modules/marketplace/listing-media-transfer";
import type { AuthenticatedReq } from "../../../../../../../../types/service-types";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const membership = await resolveVendorMembershipFromAuthContext(
    (req as unknown as AuthenticatedReq).auth_context,
    req.scope,
  );

  await withListingMediaErrors(res, () =>
    sendListingMediaContent(req, res, { vendorId: membership.vendor_id }),
  );
}
