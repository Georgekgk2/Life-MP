import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import { resolveVendorMembershipFromAuthContext } from "../../../../../../modules/marketplace/authorization.js";
import {
  InquiryChatError,
  vendorInquiryStatusSchema,
} from "../../../../../../modules/marketplace/inquiry-chat.js";
import { isServiceReviewsEnabled } from "../../../../../../modules/marketplace/service-reviews.js";
import { notifyBuyerServiceCompleted } from "../../../../../../utils/artisan-email.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../types/service-types.js";

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );
  const parsed = vendorInquiryStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ type: "invalid_data", message: "Некоректні дані запиту." });
    return;
  }
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  try {
    const result = await service.updateVendorInquiryStatus({
      vendorId: membership.vendor_id,
      actorId:
        reqWithAuth.auth_context?.actor_id ||
        reqWithAuth.auth_context?.auth_identity_id ||
        membership.auth_identity_id,
      inquiryId: req.params["inquiry_id"] as string,
      status: parsed.data.status,
    });
    const inquiry =
      (result as { inquiry?: Record<string, unknown> }).inquiry ?? result;
    const transition = (
      result as {
        completed_transition?: {
          buyer_contact_channel: string | null;
          buyer_contact_value: string | null;
          listing_title: string | null;
        } | null;
      }
    ).completed_transition;
    if (
      transition &&
      parsed.data.status === "completed" &&
      isServiceReviewsEnabled() &&
      transition.buyer_contact_channel === "email" &&
      transition.buyer_contact_value
    ) {
      notifyBuyerServiceCompleted({
        buyerEmail: transition.buyer_contact_value,
        listingTitle: transition.listing_title,
        inquiryId: req.params["inquiry_id"] as string,
      });
    }
    res.status(200).json({ inquiry });
  } catch (error) {
    if (error instanceof InquiryChatError) {
      res
        .status(error.statusCode)
        .json({ type: error.code, code: error.code, message: error.message });
      return;
    }
    throw error;
  }
}
