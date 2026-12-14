import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "zod";
import {
  resolvePreviewTokenSecret,
  verifyPreviewToken,
} from "../../../../../../../../modules/image-generation/index.js";
import {
  resolveVendorMembershipFromAuthContext,
  assertVendorListingAccess,
} from "../../../../../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../../../../../modules/marketplace/constants.js";
import {
  assertListingMediaEditable,
  assertMediaStorageAvailable,
  LISTING_MEDIA_MAX_BYTES,
  LISTING_MEDIA_MAX_FILES,
  ListingMediaError,
  listingMediaErrors,
  withListingMediaErrors,
} from "../../../../../../../../modules/marketplace/listing-media.js";
import { storeAndAttach } from "../../../../../../../../modules/marketplace/listing-media-transfer.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../../../types/service-types.js";

const attachInputSchema = z.strictObject({
  preview_data_url: z.string().min(1),
  preview_token: z.string().min(1),
});

const DATA_URL_PATTERN =
  /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/]+={0,2})$/;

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

    const parsed = attachInputSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ListingMediaError(
        400,
        "invalid_data",
        "Надішліть попередній перегляд фото та токен підтвердження.",
      );
    }

    const match = DATA_URL_PATTERN.exec(parsed.data.preview_data_url.trim());
    if (!match) {
      throw new ListingMediaError(
        400,
        "invalid_image",
        "Не вдалося прочитати попередній перегляд фото. Можливо, дані пошкоджено.",
      );
    }
    const imageBuffer = Buffer.from(match[2] as string, "base64");
    if (imageBuffer.length === 0) {
      throw new ListingMediaError(
        400,
        "invalid_image",
        "Не вдалося прочитати попередній перегляд фото. Можливо, дані пошкоджено.",
      );
    }
    if (imageBuffer.length > LISTING_MEDIA_MAX_BYTES) {
      throw listingMediaErrors.tooLarge();
    }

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

    const verified = verifyPreviewToken(
      parsed.data.preview_token,
      { imageBuffer, vendorId, listingId: listing.id },
      secret,
    );
    if (!verified.ok) {
      res.status(422).json({
        code: "invalid_preview_token",
        message:
          "Термін дії попереднього перегляду минув або дані пошкоджено. Згенеруйте фото ще раз.",
      });
      return;
    }

    const actorId =
      authContext?.actor_id || authContext?.auth_identity_id || "";
    const media = await storeAndAttach(
      req.scope,
      { listingId: listing.id, vendorId, actorId },
      imageBuffer,
      { source: "generated", generationModel: verified.payload.model },
    );
    res.status(201).json({ media });
  });
}
