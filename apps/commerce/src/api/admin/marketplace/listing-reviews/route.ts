import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { assertStaffRole } from "../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../types/service-types.js";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  await assertStaffRole(
    (req as unknown as AuthenticatedReq).auth_context,
    "compliance_reviewer",
    req.scope,
  );
  const query = req.query as Record<string, unknown>;
  const statusRaw =
    typeof query["status"] === "string" ? query["status"] : "pending";
  const status =
    statusRaw === "approved" || statusRaw === "hidden" ? statusRaw : "pending";
  const limitRaw =
    typeof query["limit"] === "string" ? Number(query["limit"]) : undefined;
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const reviews = await service.listAdminServiceReviews({
    status,
    ...(typeof limitRaw === "number" && Number.isFinite(limitRaw)
      ? { limit: limitRaw }
      : {}),
  });
  res.status(200).json({ reviews });
}
