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
  type GeminiModerationConfig,
} from "../../../../../../modules/ai-draft/gemini-client.js";
import {
  moderationShadowEnabled,
  runModerationShadowWithOpenAi,
} from "../../../../../../modules/ai-draft/provider.js";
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
const COMPLIANCE_TOTAL_TIMEOUT_MS = 95_000;
const COMPLIANCE_ATTEMPT_TIMEOUT_MS = 90_000;
const COMPLIANCE_MIN_ATTEMPT_MS = 5_000;

/** Logs our own short error code only; upstream messages may carry secrets. */
function autoApproveLogCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return /^(?:gemini_(?:http_\d{3}|timeout|network|invalid_json|invalid_output|invalid_request|unavailable|incomplete|max_tokens|blocked)|auto_approve_invalid_listing)$/.test(
    message,
  )
    ? message
    : "auto_approve_failed";
}

/**
 * Runs a compliance check with retry/backoff on transient errors.
 * Does NOT retry on successful verdict returns (ok/suspicious) — only on thrown errors.
 * @param checkFn The compliance check function to call
 * @param config Gemini moderation configuration (includes optional moderationModel)
 * @param input Listing compliance input
 * @param delaysMs Delay sequence in ms for each retry attempt (default: [500, 1000])
 * @returns Object with result (or null if all attempts failed) and lastError (or null on success)
 */
export async function runComplianceCheckWithRetry(
  checkFn: (
    config: GeminiModerationConfig,
    input: import("../../../../../../modules/ai-draft/gemini-client.js").ListingComplianceInput,
  ) => Promise<
    import("../../../../../../modules/ai-draft/gemini-client.js").ListingComplianceResult
  >,
  config: GeminiModerationConfig,
  input: import("../../../../../../modules/ai-draft/gemini-client.js").ListingComplianceInput,
  delaysMs: number[] = [500, 1000],
  totalTimeoutMs = COMPLIANCE_TOTAL_TIMEOUT_MS,
  now: () => number = Date.now,
): Promise<{
  result:
    | import("../../../../../../modules/ai-draft/gemini-client.js").ListingComplianceResult
    | null;
  lastError: unknown;
}> {
  let lastError: unknown = null;
  const deadline = now() + totalTimeoutMs;

  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    const remainingMs = deadline - now();
    if (remainingMs < COMPLIANCE_MIN_ATTEMPT_MS) {
      lastError ??= new Error("gemini_timeout");
      break;
    }
    try {
      const result = await checkFn(
        {
          ...config,
          timeoutMs: Math.min(COMPLIANCE_ATTEMPT_TIMEOUT_MS, remainingMs),
        },
        input,
      );
      // Successful verdict returned (ok or suspicious) — never retry
      return { result, lastError: null };
    } catch (error) {
      lastError = error;
      if (
        !/^gemini_(?:timeout|network|http_(?:408|429|5\d\d))$/.test(
          autoApproveLogCode(error),
        )
      )
        break;
      if (attempt < delaysMs.length) {
        const delayMs = delaysMs[attempt];
        if (deadline - now() < delayMs + COMPLIANCE_MIN_ATTEMPT_MS) {
          break;
        }
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  // All attempts exhausted
  return { result: null, lastError };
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

  const geminiConfig = readGeminiConfig();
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
    });
    if (deterministicReasons.length) {
      compliance = {
        verdict: "suspicious",
        risk_level: "high",
        reasons: deterministicReasons,
      };
      complianceError = null;
    } else if (!geminiConfig) {
      compliance = null;
      complianceError = new Error("gemini_unavailable");
    } else {
      const shadowCheck = moderationShadowEnabled()
        ? runModerationShadowWithOpenAi(complianceInput).catch(
            (): Awaited<ReturnType<typeof runModerationShadowWithOpenAi>> => ({
              enabled: true,
              errorCode: "ai_failed",
            }),
          )
        : null;
      const geminiStartedAt = Date.now();
      let geminiDurationMs = 0;
      const { result, lastError } = await runComplianceCheckWithRetry(
        checkListingComplianceWithGemini,
        {
          ...geminiConfig,
          moderationModel: readGeminiModerationModel(),
        },
        complianceInput,
      );
      compliance = result;
      complianceError = lastError;
      geminiDurationMs = Date.now() - geminiStartedAt;
      if (shadowCheck) {
        void shadowCheck.then((shadow) => {
          if (!shadow.enabled) return;
          const geminiVerdict = compliance?.verdict ?? "unknown";
          const openAiVerdict = shadow.verdict ?? "unknown";
          console.info("[moderation-shadow]", {
            models: {
              authoritative: readGeminiModerationModel(),
              shadow: "gpt-5.4",
            },
            reasoning: { authoritative: "provider-default", shadow: "medium" },
            verdicts: { gemini: geminiVerdict, openai: openAiVerdict },
            risk_levels: {
              gemini: compliance?.risk_level ?? "unknown",
              openai: shadow.riskLevel ?? "unknown",
            },
            mismatch:
              geminiVerdict === "unknown" || openAiVerdict === "unknown"
                ? null
                : geminiVerdict !== openAiVerdict,
            duration_ms: {
              gemini: geminiDurationMs,
              openai: shadow.durationMs ?? null,
            },
            error_codes: { openai: shadow.errorCode ?? null },
          });
        });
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
