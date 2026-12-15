import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import { resolveAuthenticatedActorId } from "../../../../../../modules/marketplace/authorization.js";
import {
  inquiryMessageInputSchema,
  InquiryChatError,
  isInquiryChatEnabled,
} from "../../../../../../modules/marketplace/inquiry-chat.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../types/service-types.js";
import { notifyArtisanOfBuyerReply } from "../../../../../../utils/artisan-email.js";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!isInquiryChatEnabled()) {
    return res.status(404).json({ type: "not_found", message: "Not found." });
  }

  const parsed = inquiryMessageInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      type: "invalid_data",
      message: "Некоректні дані запиту.",
    });
  }

  const authContext = (req as unknown as AuthenticatedReq).auth_context;
  const customerId = resolveAuthenticatedActorId(authContext);
  const inquiryId = req.params["id"] as string;

  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  try {
    const result = await service.postCustomerInquiryMessage({
      customerId,
      inquiryId,
      body: parsed.data.body,
    });
    const inquiry = result.inquiry ?? {};
    const vendorId =
      typeof inquiry["vendor_id"] === "string" ? inquiry["vendor_id"] : null;
    const resolvedInquiryId =
      typeof inquiry["id"] === "string" ? inquiry["id"] : null;
    if (vendorId && resolvedInquiryId) {
      try {
        await notifyArtisanOfBuyerReply(req.scope, {
          vendorId,
          inquiryId: resolvedInquiryId,
          listingTitle:
            typeof inquiry["listing_title"] === "string"
              ? inquiry["listing_title"]
              : null,
        });
      } catch {
        console.warn("[inquiry] artisan notification failed");
      }
    }
    return res.status(201).json({
      message: result.message,
      thread_status: result.thread_status ?? result.status,
    });
  } catch (error) {
    if (error instanceof InquiryChatError) {
      return res
        .status(error.statusCode)
        .json({ type: error.code, code: error.code, message: error.message });
    }
    throw error;
  }
}
