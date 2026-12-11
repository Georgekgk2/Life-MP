import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { assertStaffRole } from "../../../../../../../../modules/marketplace/authorization";
import { withListingMediaErrors } from "../../../../../../../../modules/marketplace/listing-media";
import { sendListingMediaContent } from "../../../../../../../../modules/marketplace/listing-media-transfer";
import type { AuthenticatedReq } from "../../../../../../../../types/service-types";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  await assertStaffRole(
    (req as unknown as AuthenticatedReq).auth_context,
    "compliance_reviewer",
    req.scope,
  );

  await withListingMediaErrors(res, () => sendListingMediaContent(req, res));
}
