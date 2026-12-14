import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import { findShowcaseListing } from "../../../../../../modules/marketplace/showcase.js";
import { isServiceReviewsEnabled } from "../../../../../../modules/marketplace/service-reviews.js";
import type { MarketplaceServiceType } from "../../../../../../types/service-types.js";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  if (!isServiceReviewsEnabled()) {
    res.status(404).json({ type: "not_found", message: "Not found." });
    return;
  }
  const listingId = req.params["listing_id"] as string;
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const found = await findShowcaseListing(service, listingId);
  if (!found) {
    res.status(404).json({ type: "not_found", message: "Not found." });
    return;
  }
  const query = req.query as Record<string, unknown>;
  const limitRaw =
    typeof query["limit"] === "string" ? Number(query["limit"]) : undefined;
  const result = await service.listPublicListingReviews({
    listingId,
    ...(typeof limitRaw === "number" && Number.isFinite(limitRaw)
      ? { limit: limitRaw }
      : {}),
  });
  res
    .status(200)
    .json({ reviews: result.reviews, rating_summary: result.rating_summary });
}
