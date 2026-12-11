import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  resolveVendorMembershipFromAuthContext,
  assertVendorListingAccess,
  isAutoApproveEnabled,
} from "../../../../../../modules/marketplace/authorization";
import { serializeListingFields } from "../../../../../../modules/marketplace/listing-presenter";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import { submitCatalogListingWorkflow } from "../../../../../../workflows/submit-catalog-listing";
import { decideCatalogListingWorkflow } from "../../../../../../workflows/decide-catalog-listing.js";
import {
  notifyListingDecision,
  notifyStaffModerationWarning,
  notifyStaffOfSubmission,
} from "../../../../../../utils/artisan-email";
import {
  readGeminiConfig,
  readGeminiModerationModel,
} from "../../../../../../modules/ai-draft/config.js";
import {
  checkListingComplianceWithGemini,
  type ListingComplianceResult,
} from "../../../../../../modules/ai-draft/gemini-client.js";
import type { AuthenticatedReq } from "../../../../../../types/service-types";

const AUTO_APPROVE_RATIONALE =
  "Автоматичне схвалення під час закритої бета (AUTO_APPROVE_LISTINGS)";
const COMPLIANCE_UNAVAILABLE_REASON =
  "Автоматична перевірка відповідності тимчасово недоступна.";

/** Logs our own short error code only; upstream messages may carry secrets. */
function autoApproveLogCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return /^gemini_(?:http_\d{3}|timeout|network|invalid_json|invalid_output|unavailable)$/.test(
    message,
  )
    ? message
    : "auto_approve_failed";
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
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
  const listingRecord = listing as unknown as Record<string, unknown>;

  const actorId =
    reqWithAuth.auth_context?.actor_id ||
    reqWithAuth.auth_context?.auth_identity_id ||
    "";

  const { result } = await submitCatalogListingWorkflow(req.scope).run({
    input: {
      listingId: listing.id,
      vendorId: membership.vendor_id,
      actorId,
    },
  });

  const title = String(result["title"] ?? listingRecord["title"] ?? "");
  const submittedKey = String(result["submitted_at"] ?? Date.now());

  if (!isAutoApproveEnabled()) {
    notifyStaffOfSubmission(req.scope, {
      kind: "listing",
      id: listing.id,
      title,
      submittedKey,
    });
    res.status(200).json({ listing: serializeListingFields(result) });
    return;
  }

  const categorySlug =
    result["category_slug"] ?? listingRecord["category_slug"];
  const complianceInput = {
    title,
    description: String(
      result["description"] ?? listingRecord["description"] ?? "",
    ),
    category_slug: typeof categorySlug === "string" ? categorySlug : null,
    listing_type: String(
      result["listing_type"] ?? listingRecord["listing_type"] ?? "product",
    ),
  };

  let compliance: ListingComplianceResult | null = null;
  try {
    const geminiConfig = readGeminiConfig();
    if (!geminiConfig) {
      throw new Error("gemini_unavailable");
    }
    compliance = await checkListingComplianceWithGemini(
      {
        ...geminiConfig,
        moderationModel: readGeminiModerationModel(),
      },
      complianceInput,
    );
  } catch (error) {
    console.warn(
      `[auto-approve] compliance check failed: ${autoApproveLogCode(error)}`,
    );
  }

  if (!compliance || compliance.verdict !== "ok") {
    // Fail-safe: suspicious or unavailable compliance never auto-approves.
    const reasons =
      compliance?.verdict === "suspicious"
        ? compliance.reasons.length
          ? compliance.reasons
          : ["Автоматична перевірка позначила позицію як підозрілу."]
        : [COMPLIANCE_UNAVAILABLE_REASON];

    if (compliance?.verdict === "suspicious") {
      try {
        const marketplaceService = req.scope.resolve(MARKETPLACE_MODULE) as {
          createAuditEvents: (
            data: Record<string, unknown>,
          ) => Promise<unknown>;
        };
        await marketplaceService.createAuditEvents({
          actor_id: "system:auto-approve",
          actor_type: "staff_user",
          action: "auto_moderation_flagged",
          tenant_id: membership.vendor_id,
          listing_id: listing.id,
          payload: {
            reasons: compliance.reasons,
            risk_level: compliance.risk_level,
          },
        });
      } catch (error) {
        console.warn(
          `[auto-approve] audit flag failed: ${autoApproveLogCode(error)}`,
        );
      }
    }

    notifyStaffModerationWarning(req.scope, {
      listingId: listing.id,
      title,
      reasons,
      submittedKey,
    });
    res.status(200).json({ listing: serializeListingFields(result) });
    return;
  }

  try {
    const decideResult = (
      await decideCatalogListingWorkflow(req.scope).run({
        input: {
          listingId: listing.id,
          reviewerId: "system:auto-approve",
          reviewerRole: "platform_admin",
          targetState: "approved",
          rationale: AUTO_APPROVE_RATIONALE,
        },
      })
    ).result;

    try {
      await notifyListingDecision(req.scope, {
        decisionId: (decideResult.decision as { id: string }).id,
        vendorId: membership.vendor_id,
        listingTitle: String(
          (decideResult.listing as Record<string, unknown>)["title"] ??
            result["title"] ??
            listingRecord["title"] ??
            "",
        ),
        targetState: "approved",
        rationale: null,
      });
    } catch (error) {
      console.warn(
        `[auto-approve] decision notification failed: ${autoApproveLogCode(error)}`,
      );
    }

    res.status(200).json({
      listing: serializeListingFields(
        decideResult.listing as Record<string, unknown>,
      ),
    });
    return;
  } catch (error) {
    // Manual moderation remains the fallback; never fail the submit request.
    console.warn(
      `[auto-approve] decision failed: ${autoApproveLogCode(error)}`,
    );
    notifyStaffOfSubmission(req.scope, {
      kind: "listing",
      id: listing.id,
      title,
      submittedKey,
    });
    res.status(200).json({ listing: serializeListingFields(result) });
    return;
  }
}
