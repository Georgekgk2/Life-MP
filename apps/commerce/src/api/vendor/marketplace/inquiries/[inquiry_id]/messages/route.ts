import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import { resolveVendorMembershipFromAuthContext } from "../../../../../../modules/marketplace/authorization.js";
import {
  InquiryChatError,
  inquiryMessageInputSchema,
} from "../../../../../../modules/marketplace/inquiry-chat.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../types/service-types.js";
import { notifyBuyerOfVendorReply } from "../../../../../../utils/artisan-email.js";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );
  const parsed = inquiryMessageInputSchema.safeParse(req.body);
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
    const inquiryId = req.params["inquiry_id"] as string;
    const result = await service.postVendorInquiryMessage({
      vendorId: membership.vendor_id,
      actorId:
        reqWithAuth.auth_context?.actor_id ||
        reqWithAuth.auth_context?.auth_identity_id ||
        membership.auth_identity_id,
      inquiryId,
      body: parsed.data.body,
    });
    const inquiry = result.inquiry ?? {};
    try {
      await notifyBuyerOfVendorReply(req.scope, {
        buyerContactChannel:
          typeof inquiry["buyer_contact_channel"] === "string"
            ? inquiry["buyer_contact_channel"]
            : "",
        buyerContactValue:
          typeof inquiry["buyer_contact_value"] === "string"
            ? inquiry["buyer_contact_value"]
            : "",
        inquiryId,
        listingTitle:
          typeof inquiry["listing_title"] === "string"
            ? inquiry["listing_title"]
            : null,
      });
    } catch {
      console.warn("[inquiry] buyer notification failed");
    }
    res.status(201).json({
      message: result.message,
      status:
        result.status ??
        (typeof inquiry["status"] === "string" ? inquiry["status"] : ""),
    });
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
