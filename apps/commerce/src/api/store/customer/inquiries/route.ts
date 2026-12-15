import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants.js";
import { resolveAuthenticatedActorId } from "../../../../modules/marketplace/authorization.js";
import {
  InquiryChatError,
  isInquiryChatEnabled,
} from "../../../../modules/marketplace/inquiry-chat.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../types/service-types.js";

function notFound(res: MedusaResponse) {
  return res.status(404).json({ type: "not_found", message: "Not found." });
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  if (!isInquiryChatEnabled()) return notFound(res);

  const authContext = (req as unknown as AuthenticatedReq).auth_context;
  const customerId = resolveAuthenticatedActorId(authContext);

  const rawLimit = req.query?.["limit"];
  let limit: number | undefined;
  if (typeof rawLimit === "string" && rawLimit.length > 0) {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return res.status(400).json({
        type: "invalid_data",
        message: "Некоректний параметр limit.",
      });
    }
    limit = Math.min(50, parsed);
  }
  const rawCursor = req.query?.["cursor"];
  const cursor =
    typeof rawCursor === "string" && rawCursor.length > 0 ? rawCursor : null;

  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  try {
    const result = await service.listCustomerInquiries({
      customerId,
      limit,
      cursor,
    });
    return res.status(200).json({
      inquiries: result.inquiries,
      next_cursor: result.next_cursor,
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
