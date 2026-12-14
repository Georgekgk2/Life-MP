import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { assertStaffRole } from "../../../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import {
  moderateServiceReviewInputSchema,
  ServiceReviewError,
} from "../../../../../../modules/marketplace/service-reviews.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../types/service-types.js";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  await assertStaffRole(
    reqWithAuth.auth_context,
    "compliance_reviewer",
    req.scope,
  );
  const parsed = moderateServiceReviewInputSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Invalid moderation input: ${parsed.error.message}`,
    );
  }
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const actorId =
    reqWithAuth.auth_context?.actor_id ||
    reqWithAuth.auth_context?.auth_identity_id ||
    "";
  try {
    const result = await service.moderateServiceReview({
      reviewId: req.params["review_id"] as string,
      actorId,
      targetStatus: parsed.data.target_status,
      rationale: parsed.data.rationale,
    });
    res.status(200).json({ review: result.review });
  } catch (error) {
    if (error instanceof ServiceReviewError) {
      res
        .status(error.statusCode)
        .json({ type: error.code, code: error.code, message: error.message });
      return;
    }
    throw error;
  }
}
