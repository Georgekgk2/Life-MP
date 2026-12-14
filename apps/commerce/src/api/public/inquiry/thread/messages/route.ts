import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants.js";
import {
  inquiryMessageInputSchema,
  InquiryChatError,
  inquiryNotFoundError,
} from "../../../../../modules/marketplace/inquiry-chat.js";
import type { MarketplaceServiceType } from "../../../../../types/service-types.js";
import { notifyArtisanOfBuyerReply } from "../../../../../utils/artisan-email.js";
import { readBuyerThreadToken } from "../route.js";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const rawToken = readBuyerThreadToken(req);
  if (!rawToken) {
    const error = inquiryNotFoundError();
    res
      .status(error.statusCode)
      .json({ type: error.code, code: error.code, message: error.message });
    return;
  }
  const parsed = inquiryMessageInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      type: "invalid_data",
      message: "Некоректні дані запиту.",
    });
    return;
  }
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  try {
    const result = await service.postBuyerInquiryMessage({
      rawToken,
      body: parsed.data.body,
    });
    const inquiry = result.inquiry ?? {};
    const vendorId =
      typeof inquiry["vendor_id"] === "string" ? inquiry["vendor_id"] : null;
    const inquiryId = typeof inquiry["id"] === "string" ? inquiry["id"] : null;
    if (vendorId && inquiryId) {
      try {
        await notifyArtisanOfBuyerReply(req.scope, {
          vendorId,
          inquiryId,
          listingTitle:
            typeof inquiry["listing_title"] === "string"
              ? inquiry["listing_title"]
              : null,
        });
      } catch {
        console.warn("[inquiry] artisan notification failed");
      }
    }
    res.status(201).json({
      message: result.message,
      thread_status: result.thread_status ?? result.status,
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
