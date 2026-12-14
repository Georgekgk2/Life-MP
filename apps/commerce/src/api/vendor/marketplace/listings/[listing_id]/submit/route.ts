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
  checkListingCompliance,
  moderationEnabled,
} from "../../../../../../modules/ai-draft/provider.js";
import type { ListingComplianceResult } from "../../../../../../modules/ai-draft/gemini-client.js";
import {
  findHighRiskComplianceReasons,
  parseCompliancePriceVariants,
} from "../../../../../../modules/ai-draft/listing-compliance-guard.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../types/service-types";

const AUTO_APPROVE_RATIONALE =
  "Автоматичне схвалення під час закритої бета (AUTO_APPROVE_LISTINGS)";
const COMPLIANCE_UNAVAILABLE_REASON =
  "Автоматична перевірка відповідності тимчасово недоступна.";
const INVALID_VARIANTS_REASON =
  "Збережені варіанти позиції мають некоректний формат; потрібна ручна перевірка.";

/** Logs our own short error code only; upstream messages may carry secrets. */
function autoApproveLogCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return /^(?:ai_(?:http_\d{3}|timeout|network|invalid_json|invalid_output|invalid_request|unavailable|incomplete|max_tokens|blocked|quota)|gemini_(?:http_\d{3}|timeout|network|invalid_json|invalid_output|invalid_request|unavailable|incomplete|max_tokens|blocked)|auto_approve_invalid_listing)$/.test(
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

  // Hard-flag gate: only severe non-sexual harm (`hard`) holds auto-approve
  // for manual review. `ok`, advisory `flagged`, and fail-open `unavailable`
  // proceed normally. A missing/unreadable media list is treated as no hard
  // flag, matching the advisory fail-open contract for moderation.
  const HARD_IMAGE_REASON =
    "Фото позиції потребує ручної перевірки модератора.";
  const hardFlaggedMedia = await (async () => {
    try {
      const mediaService = req.scope.resolve(
        MARKETPLACE_MODULE,
      ) as MarketplaceServiceType;
      const mediaRows =
        typeof mediaService.listListingMedias === "function"
          ? await mediaService.listListingMedias({ listing_id: listing.id })
          : [];
      return mediaRows.filter((media) => media["moderation_status"] === "hard");
    } catch (error) {
      console.warn(
        `[auto-approve] media moderation check failed: ${autoApproveLogCode(error)}`,
      );
      return [];
    }
  })();
  if (hardFlaggedMedia.length > 0) {
    try {
      const marketplaceService = req.scope.resolve(MARKETPLACE_MODULE) as {
        createAuditEvents: (data: Record<string, unknown>) => Promise<unknown>;
      };
      await marketplaceService.createAuditEvents({
        actor_id: "system:auto-approve",
        actor_type: "staff_user",
        action: "auto_moderation_flagged",
        tenant_id: membership.vendor_id,
        listing_id: listing.id,
        payload: { reasons: [HARD_IMAGE_REASON] },
      });
    } catch (error) {
      console.warn(
        `[auto-approve] audit flag failed: ${autoApproveLogCode(error)}`,
      );
    }
    notifyStaffModerationWarning(req.scope, {
      listingId: listing.id,
      title,
      reasons: [HARD_IMAGE_REASON],
      submittedKey,
    });
    res.status(200).json({ listing: serializeListingFields(result) });
    return;
  }

  const categorySlug =
    result["category_slug"] ?? listingRecord["category_slug"];
  const priceVariants = parseCompliancePriceVariants(
    result["price_variants"] ?? listingRecord["price_variants"],
  );
  const complianceInput = {
    title,
    description: String(
      result["description"] ?? listingRecord["description"] ?? "",
    ),
    category_slug: typeof categorySlug === "string" ? categorySlug : null,
    listing_type: String(
      result["listing_type"] ?? listingRecord["listing_type"] ?? "product",
    ),
    ...(priceVariants ? { price_variants: priceVariants } : {}),
  };

  let compliance: ListingComplianceResult | null;
  let complianceError: unknown;

  if (!priceVariants) {
    compliance = null;
    complianceError = new Error("auto_approve_invalid_listing");
  } else {
    const deterministicReasons = findHighRiskComplianceReasons({
      title: complianceInput.title,
      description: complianceInput.description,
      price_variants: priceVariants,
      listing_type: complianceInput.listing_type,
    });
    if (deterministicReasons.length) {
      compliance = {
        verdict: "suspicious",
        risk_level: "high",
        reasons: deterministicReasons,
      };
      complianceError = null;
    } else if (!moderationEnabled()) {
      compliance = null;
      complianceError = new Error("ai_unavailable");
    } else {
      try {
        compliance = await checkListingCompliance(complianceInput, {
          timeoutMs: 110_000,
        });
        complianceError = null;
      } catch (error) {
        compliance = null;
        complianceError = error;
      }
    }
  }

  if (!compliance || compliance.verdict !== "ok") {
    // Fail-safe: suspicious or unavailable compliance never auto-approves.
    const reasons =
      compliance?.verdict === "suspicious"
        ? compliance.reasons.length
          ? compliance.reasons
          : ["Автоматична перевірка позначила позицію як підозрілу."]
        : autoApproveLogCode(complianceError) === "auto_approve_invalid_listing"
          ? [INVALID_VARIANTS_REASON]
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
    } else if (!compliance) {
      // Unavailable: log error code, warn staff, write audit for observability
      const errorCode = autoApproveLogCode(complianceError);
      console.warn(
        `[auto-approve] compliance check unavailable after retries: ${errorCode}`,
      );
      try {
        const marketplaceService = req.scope.resolve(MARKETPLACE_MODULE) as {
          createAuditEvents: (
            data: Record<string, unknown>,
          ) => Promise<unknown>;
        };
        await marketplaceService.createAuditEvents({
          actor_id: "system:auto-approve",
          actor_type: "staff_user",
          action: "auto_moderation_unavailable",
          tenant_id: membership.vendor_id,
          listing_id: listing.id,
          payload: {
            error_code: errorCode,
          },
        });
      } catch (error) {
        console.warn(
          `[auto-approve] audit unavailable failed: ${autoApproveLogCode(error)}`,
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
          expectedState: "submitted",
          expectedUpdatedAt:
            result["updated_at"] instanceof Date
              ? result["updated_at"].toISOString()
              : String(result["updated_at"] ?? ""),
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
    console.warn(
      "[auto-approve] decision failed: " + autoApproveLogCode(error),
    );
    const latest = await (
      req.scope.resolve(MARKETPLACE_MODULE) as MarketplaceServiceType
    ).retrieveCatalogListing(listing.id);
    if (latest?.["state"] === "submitted") {
      notifyStaffOfSubmission(req.scope, {
        kind: "listing",
        id: listing.id,
        title: String(latest["title"] ?? title),
        submittedKey: String(latest["submitted_at"] ?? submittedKey),
      });
    }
    res.status(200).json({ listing: serializeListingFields(latest ?? result) });
    return;
  }
}
