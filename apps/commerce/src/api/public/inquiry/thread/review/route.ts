import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants.js";
import { InquiryChatError } from "../../../../../modules/marketplace/inquiry-chat.js";
import {
  isServiceReviewsEnabled,
  ServiceReviewError,
  submitServiceReviewInputSchema,
} from "../../../../../modules/marketplace/service-reviews.js";
import type { MarketplaceServiceType } from "../../../../../types/service-types.js";
import { listVendorMemberEmails } from "../../../../../utils/artisan-email.js";
import { readBuyerThreadToken } from "../route.js";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!isServiceReviewsEnabled()) {
    res.status(404).json({ type: "not_found", message: "Not found." });
    return;
  }
  const rawToken = readBuyerThreadToken(req);
  if (!rawToken) {
    res.status(404).json({
      type: "inquiry_not_found",
      code: "inquiry_not_found",
      message: "Звернення не знайдено.",
    });
    return;
  }
  const parsed = submitServiceReviewInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      type: "invalid_data",
      code: "invalid_data",
      message: "Некоректні дані запиту.",
    });
    return;
  }
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  try {
    let vendorMemberEmails: string[] = [];
    try {
      const inquiry = await service.resolveBuyerInquiryByToken(rawToken);
      const vendorId =
        typeof inquiry?.["vendor_id"] === "string"
          ? (inquiry["vendor_id"] as string)
          : null;
      if (vendorId) {
        vendorMemberEmails = await listVendorMemberEmails(req.scope, vendorId);
      }
    } catch {
      vendorMemberEmails = [];
    }
    const result = await service.submitServiceReview({
      rawToken,
      rating: parsed.data.rating,
      body: parsed.data.body,
      displayName: parsed.data.display_name ?? null,
      vendorMemberEmails,
    });
    res.status(201).json({ review: result.review });
  } catch (error) {
    if (
      error instanceof ServiceReviewError ||
      error instanceof InquiryChatError
    ) {
      res
        .status(error.statusCode)
        .json({ type: error.code, code: error.code, message: error.message });
      return;
    }
    throw error;
  }
}
