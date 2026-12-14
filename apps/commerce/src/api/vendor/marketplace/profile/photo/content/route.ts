import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { resolveVendorMembershipFromAuthContext } from "../../../../../../modules/marketplace/authorization";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants";
import {
  listingMediaErrors,
  withListingMediaErrors,
} from "../../../../../../modules/marketplace/listing-media";
import { sendStoredImageContent } from "../../../../../../modules/marketplace/listing-media-transfer";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../types/service-types";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const membership = await resolveVendorMembershipFromAuthContext(
    (req as unknown as AuthenticatedReq).auth_context,
    req.scope,
  );
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;

  await withListingMediaErrors(res, async () => {
    const [profile] = await service.listVendorProfiles({
      vendor_id: membership.vendor_id,
    });
    const storageKey = profile?.["photo_storage_key"];
    if (typeof storageKey !== "string" || storageKey.length === 0) {
      throw listingMediaErrors.mediaNotFound();
    }
    await sendStoredImageContent(req, res, {
      storageKey,
      mimeType:
        typeof profile?.["photo_mime_type"] === "string"
          ? profile["photo_mime_type"]
          : "image/webp",
      logSubject: `profile:${membership.vendor_id}`,
    });
  });
}
