import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants.js";
import {
  buyerExchangeInputSchema,
  InquiryChatError,
} from "../../../../modules/marketplace/inquiry-chat.js";
import type { MarketplaceServiceType } from "../../../../types/service-types.js";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = buyerExchangeInputSchema.safeParse(req.body);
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
    const thread = await service.getBuyerInquiryThread({
      rawToken: parsed.data.token,
    });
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
