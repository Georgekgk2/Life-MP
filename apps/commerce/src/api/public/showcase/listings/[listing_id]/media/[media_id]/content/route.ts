import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../../../../modules/marketplace/constants.js";
import {
  listingMediaErrors,
  withListingMediaErrors,
} from "../../../../../../../../modules/marketplace/listing-media.js";
import { parsePublicImageWidth } from "../../../../../../../../modules/marketplace/listing-media-image.js";
import { sendListingMediaContent } from "../../../../../../../../modules/marketplace/listing-media-transfer.js";
import { findShowcaseListing } from "../../../../../../../../modules/marketplace/showcase.js";
import type { MarketplaceServiceType } from "../../../../../../../../types/service-types.js";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;

  await withListingMediaErrors(res, async () => {
    const found = await findShowcaseListing(
      service,
      req.params["listing_id"] as string,
    );
    if (!found) throw listingMediaErrors.mediaNotFound();
    const media = await service.getPublicListingMedia({
      listingId: req.params["listing_id"] as string,
      mediaId: req.params["media_id"] as string,
    });
    if (!media) throw listingMediaErrors.mediaNotFound();
    await sendListingMediaContent(req, res, {
      media,
      width: parsePublicImageWidth(req.query["w"]),
    });
  });
}
