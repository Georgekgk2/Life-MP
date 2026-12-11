import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants.js";
import { listShowcaseListings } from "../../../../modules/marketplace/showcase.js";
import type { MarketplaceServiceType } from "../../../../types/service-types.js";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const found = await listShowcaseListings(service);
  res.status(200).json({ listings: found.map(({ listing }) => listing) });
}
