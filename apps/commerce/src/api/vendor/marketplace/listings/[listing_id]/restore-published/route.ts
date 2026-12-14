import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "zod";
import { resolveVendorMembershipFromAuthContext } from "../../../../../../modules/marketplace/authorization";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants";
import { presentListings } from "../../../../../../modules/marketplace/listing-presenter";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../types/service-types";

const inputSchema = z.strictObject({
  expected_updated_at: z.string().datetime({ offset: true }),
});

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );
  const parsed = inputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      message: "Надішліть актуальну версію позиції для відновлення.",
    });
    return;
  }

  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const restored =
    await marketplaceService.restorePublishedVendorCatalogListing({
      listingId: req.params["listing_id"] as string,
      vendorId: membership.vendor_id,
      actorId:
        reqWithAuth.auth_context?.actor_id ||
        reqWithAuth.auth_context?.auth_identity_id ||
        "",
      expectedUpdatedAt: parsed.data.expected_updated_at,
    });

  const [listing] = await presentListings(
    [restored.listing],
    marketplaceService,
    { mediaAudience: "vendor" },
  );
  res.status(200).json({ listing });
}
