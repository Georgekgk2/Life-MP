import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants.js";
import {
  InquiryChatError,
  inquiryNotFoundError,
} from "../../../../modules/marketplace/inquiry-chat.js";
import { isServiceReviewsEnabled } from "../../../../modules/marketplace/service-reviews.js";
import type { MarketplaceServiceType } from "../../../../types/service-types.js";

export function readBuyerThreadToken(req: MedusaRequest): string | null {
  const header = req.headers["x-buyer-thread-token"];
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const rawToken = readBuyerThreadToken(req);
  if (!rawToken) {
    const error = inquiryNotFoundError();
    res
      .status(error.statusCode)
      .json({ type: error.code, code: error.code, message: error.message });
    return;
  }
  const query = req.query as Record<string, unknown>;
  const sinceRaw = typeof query["since"] === "string" ? query["since"] : null;
  const since = sinceRaw ? new Date(sinceRaw) : null;
  const limitRaw =
    typeof query["limit"] === "string" ? Number(query["limit"]) : null;
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  try {
    const thread = await service.getBuyerInquiryThread({
      rawToken,
      ...(since && Number.isFinite(since.getTime()) ? { since } : {}),
      ...(typeof limitRaw === "number" && Number.isFinite(limitRaw)
        ? { limit: limitRaw }
        : {}),
    });
    if (
      isServiceReviewsEnabled() &&
      thread &&
      typeof thread === "object" &&
      !("review_state" in thread) &&
      typeof thread["id"] === "string" &&
      typeof service.getBuyerInquiryReviewState === "function"
    ) {
      try {
        thread["review_state"] = await service.getBuyerInquiryReviewState(
          thread["id"] as string,
        );
      } catch {
        // Review state is supplementary; the thread itself still loads.
      }
    }
    res.status(200).json({ thread });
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
