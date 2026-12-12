import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import {
  isRationaleRequired,
  staffModerationTargetStates,
} from "../../../../../../modules/marketplace/moderation-policy.js";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import { serializeListingFields } from "../../../../../../modules/marketplace/listing-presenter.js";
import {
  assertStaffRole,
  assertReviewerMayDecide,
} from "../../../../../../modules/marketplace/authorization.js";
import { decideCatalogListingWorkflow } from "../../../../../../workflows/decide-catalog-listing.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../types/service-types.js";
import { notifyListingDecision } from "../../../../../../utils/artisan-email.js";

const moderationSchema = z
  .object({
    target_state: z.enum(staffModerationTargetStates),
    rationale: z.string().max(2000).optional(),
    expected_updated_at: z.string().datetime({ offset: true }),
  })
  .strict()
  .refine(
    (data) => {
      if (isRationaleRequired(data.target_state)) {
        return (
          typeof data.rationale === "string" && data.rationale.trim().length > 0
        );
      }
      return true;
    },
    {
      message: "Необхідно вказати обґрунтування рішення.",
      path: ["rationale"],
    },
  );

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const staffAssignment = await assertStaffRole(
    reqWithAuth.auth_context,
    "compliance_reviewer",
    req.scope,
  );

  const listingId = req.params["listing_id"] as string;
  const parseResult = moderationSchema.safeParse(req.body);
  if (!parseResult.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Invalid moderation input: ${parseResult.error.message}`,
    );
  }

  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const listing = await marketplaceService.retrieveCatalogListing(listingId);
  if (!listing) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Listing ${listingId} not found.`,
    );
  }

  const typedListing = {
    id: listing["id"] as string,
    vendor_id: listing["vendor_id"] as string,
    state: listing["state"] as string,
  };

  await assertReviewerMayDecide(
    reqWithAuth.auth_context,
    typedListing,
    req.scope,
  );

  const reviewerId =
    reqWithAuth.auth_context?.actor_id ||
    reqWithAuth.auth_context?.auth_identity_id ||
    "usr_compliance_01";

  const { result } = await decideCatalogListingWorkflow(req.scope).run({
    input: {
      listingId: typedListing.id,
      reviewerId,
      reviewerRole: staffAssignment.role,
      targetState: parseResult.data.target_state,
      rationale: parseResult.data.rationale?.trim() || undefined,
      expectedState: typedListing.state,
      expectedUpdatedAt: parseResult.data.expected_updated_at,
    },
  });

  const notification = await notifyListingDecision(req.scope, {
    decisionId: (result.decision as { id: string }).id,
    vendorId: typedListing.vendor_id,
    listingTitle: String(listing["title"] ?? ""),
    targetState: parseResult.data.target_state,
    rationale: parseResult.data.rationale?.trim() || null,
  });

  res.status(200).json({
    listing: serializeListingFields(result.listing),
    decision: result.decision,
    notification,
  });
}
