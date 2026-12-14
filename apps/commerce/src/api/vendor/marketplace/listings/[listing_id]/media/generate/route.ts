import { createHash } from "node:crypto";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "zod";
import {
  buildFluxPrompt,
  generateListingImageWithPool,
  imageGenerationEnabled,
  ImageGenerationError,
  nextUtcMidnightIso,
  resolvePreviewTokenSecret,
  secondsUntilUtcMidnight,
  signPreviewToken,
  type ImageGenerationErrorCode,
} from "../../../../../../../modules/image-generation/index.js";
import {
  resolveVendorMembershipFromAuthContext,
  assertVendorListingAccess,
} from "../../../../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../../../../modules/marketplace/constants.js";
import {
  assertListingMediaEditable,
  assertMediaStorageAvailable,
  LISTING_MEDIA_MAX_FILES,
  ListingMediaError,
  listingMediaErrors,
  withListingMediaErrors,
} from "../../../../../../../modules/marketplace/listing-media.js";
import { processListingImage } from "../../../../../../../modules/marketplace/listing-media-image.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../../types/service-types.js";

const generateInputSchema = z.strictObject({
  consent: z.literal(true),
  note: z.string().trim().max(500).optional(),
});

const UKRAINIAN_MESSAGE_BY_CODE: Record<ImageGenerationErrorCode, string> = {
  disabled: "Генерація фото тимчасово недоступна.",
  quota_global: "Вичерпано денний ліміт генерації фото. Спробуйте завтра.",
  quota_vendor:
    "Вичерпано денний ліміт генерації фото для цієї майстерні. Спробуйте завтра.",
  provider_exhausted:
    "Вичерпано денний ліміт генерації фото. Спробуйте завтра.",
  provider_capacity:
    "Сервіс генерації фото тимчасово перевантажений. Спробуйте пізніше.",
  provider_timeout:
    "Сервіс генерації фото не встиг відповісти вчасно. Спробуйте ще раз.",
  provider_error: "Сталася помилка сервісу генерації фото. Спробуйте пізніше.",
};

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { auth_context: authContext } = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    authContext,
    req.scope,
  );

  await withListingMediaErrors(res, async () => {
    const listingId = req.params["listing_id"] as string;
    const listing = await assertVendorListingAccess(
      membership,
      listingId,
      req.scope,
    );
    if (!imageGenerationEnabled()) {
      throw new ListingMediaError(
        503,
        "image_generation_unavailable",
        "Генерація фото тимчасово недоступна.",
      );
    }
    assertMediaStorageAvailable();
    assertListingMediaEditable(listing.state);

    const vendorId = membership.vendor_id;
    const marketplaceService = req.scope.resolve(
      MARKETPLACE_MODULE,
    ) as MarketplaceServiceType;
    const existing = await marketplaceService.listListingMedias({
      listing_id: listing.id,
    });
    if (existing.length >= LISTING_MEDIA_MAX_FILES) {
      throw listingMediaErrors.limitReached();
    }

    const parsed = generateInputSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ListingMediaError(
        400,
        "invalid_data",
        "Надішліть згоду на генерацію фото та необов’язкову примітку до 500 символів.",
      );
    }

    const actorId =
      authContext?.actor_id || authContext?.auth_identity_id || "";
    const recordAudit = async (
      outcome: string,
      details: {
        accountSlot?: string | null;
        model?: string | null;
        latencyMs?: number | null;
      } = {},
    ): Promise<void> => {
      try {
        await marketplaceService.createAuditEvents({
          actor_id: actorId,
          actor_type: "vendor_member",
          action: "image_generation.requested",
          tenant_id: vendorId,
          listing_id: listing.id,
          payload: {
            account_slot: details.accountSlot ?? null,
            model: details.model ?? null,
            latency_ms: details.latencyMs ?? null,
            outcome,
          },
        });
      } catch {
        // Audit bookkeeping (without prompt/token/account id) must not
        // replace the generation outcome seen by the vendor.
        console.warn("[image-generation] audit failed");
      }
    };

    const listingRecord = listing as unknown as Record<string, unknown>;
    const prompt = buildFluxPrompt({
      title: String(listingRecord["title"] ?? ""),
      description:
        typeof listingRecord["description"] === "string"
          ? (listingRecord["description"] as string)
          : null,
      categorySlug:
        typeof listingRecord["category_slug"] === "string"
          ? (listingRecord["category_slug"] as string)
          : null,
      listingType:
        listingRecord["listing_type"] === "service" ? "service" : "product",
      note: parsed.data.note,
    });

    let secret: string;
    try {
      secret = resolvePreviewTokenSecret();
    } catch {
      throw new ListingMediaError(
        503,
        "image_generation_unavailable",
        "Генерація фото тимчасово недоступна.",
      );
    }

    let result: Awaited<ReturnType<typeof generateListingImageWithPool>>;
    try {
      result = await generateListingImageWithPool({
        vendorId,
        listingId: listing.id,
        prompt,
      });
    } catch (error) {
      if (error instanceof ImageGenerationError) {
        await recordAudit(error.code);
        if (error.statusCode === 429) {
          const resetAt = error.resetAt ?? nextUtcMidnightIso();
          const retryAfterSeconds =
            error.retryAfterSeconds ?? secondsUntilUtcMidnight();
          res.setHeader?.("Retry-After", String(retryAfterSeconds));
          res.status(error.statusCode).json({
            code: error.code,
            type: "image_generation_error",
            message: UKRAINIAN_MESSAGE_BY_CODE[error.code],
            reset_at: resetAt,
            retry_after_seconds: retryAfterSeconds,
            ...(error.vendorDailyLimit !== undefined
              ? { vendor_daily_limit: error.vendorDailyLimit }
              : {}),
          });
          return;
        }
        res.status(error.statusCode).json({
          code: error.code,
          type: "image_generation_error",
          message: UKRAINIAN_MESSAGE_BY_CODE[error.code],
        });
        return;
      }
      throw error;
    }

    const processed = await processListingImage(result.imageBuffer);
    const processedBuffer =
      (processed as unknown as { buffer?: Buffer }).buffer ?? processed.data;

    const signed = signPreviewToken(
      {
        sha256: createHash("sha256").update(processedBuffer).digest("hex"),
        vendorId,
        listingId: listing.id,
        model: result.model,
      },
      secret,
    );

    await recordAudit("success", {
      accountSlot: result.accountSlot,
      model: result.model,
      latencyMs: result.latencyMs,
    });

    res.status(200).json({
      preview_data_url: `data:${processed.mimeType};base64,${processedBuffer.toString("base64")}`,
      preview_token: signed.token,
      expires_at: signed.expiresAt,
      model: result.model,
      remaining_vendor_daily: result.remainingVendorDaily,
      vendor_daily_limit: result.vendorDailyLimit,
      quota_reset_at: result.quotaResetAt,
    });
  });
}
