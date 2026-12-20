import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { assertStaffRole } from "../../../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import type { AuthenticatedReq } from "../../../../../../types/service-types.js";
import { notifyApplicationDecision } from "../../../../../../utils/artisan-email.js";

export const ArtisanApplicationReviewInput = z
  .object({
    status: z.enum(["under_review", "approved", "rejected"]),
    reviewer_notes: z.string().max(1000).optional(),
  })
  .strict();

type MarketplaceService = {
  reviewArtisanApplication: (input: {
    applicationId: string;
    actorId: string;
    status: "under_review" | "approved" | "rejected";
    reviewerNotes: string | null;
    reviewedAt: Date;
  }) => Promise<{ application: Record<string, unknown>; fromStatus: string }>;
};

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  await assertStaffRole(
    reqWithAuth.auth_context,
    "compliance_reviewer",
    req.scope,
  );
  const parseResult = ArtisanApplicationReviewInput.safeParse(req.body);
  if (!parseResult.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Invalid review payload: ${JSON.stringify(parseResult.error.issues)}`,
    );
  }

  const applicationId = String(req.params["id"]);
  const reviewerId =
    reqWithAuth.auth_context?.actor_id || "compliance_reviewer";
  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceService;
  const result = await marketplaceService.reviewArtisanApplication({
    applicationId,
    actorId: reviewerId,
    status: parseResult.data.status,
    reviewerNotes: parseResult.data.reviewer_notes || null,
    reviewedAt: new Date(),
  });
  const notification = notifyApplicationDecision(req.scope, {
    id: applicationId,
    email: result.application["email"],
    status: parseResult.data.status,
  });
  res.status(200).json({
    artisan_application: result.application,
    notification,
  });
}
