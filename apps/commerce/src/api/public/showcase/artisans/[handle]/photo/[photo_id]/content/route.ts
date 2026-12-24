import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../../../../modules/marketplace/constants.js";
import {
  listingMediaErrors,
  withListingMediaErrors,
} from "../../../../../../../../modules/marketplace/listing-media.js";
import { parsePublicImageWidth } from "../../../../../../../../modules/marketplace/listing-media-image.js";
import { sendStoredImageContent } from "../../../../../../../../modules/marketplace/listing-media-transfer.js";
import { findShowcaseArtisanPhoto } from "../../../../../../../../modules/marketplace/showcase.js";
import type { MarketplaceServiceType } from "../../../../../../../../types/service-types.js";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;

  await withListingMediaErrors(res, async () => {
    const found = await findShowcaseArtisanPhoto(
      service,
      req.params["handle"] as string,
      req.params["photo_id"] as string,
    );
    if (!found) throw listingMediaErrors.mediaNotFound();
    await sendStoredImageContent(req, res, {
      storageKey: found.storageKey,
      mimeType: found.mimeType,
      logSubject: `showcase-profile:${found.vendorId}`,
      width: parsePublicImageWidth(req.query["w"]),
    });
  });
}
