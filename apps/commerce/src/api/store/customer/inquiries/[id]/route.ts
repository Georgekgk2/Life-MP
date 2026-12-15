import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants.js";
import { resolveAuthenticatedActorId } from "../../../../../modules/marketplace/authorization.js";
import {
  InquiryChatError,
  isInquiryChatEnabled,
} from "../../../../../modules/marketplace/inquiry-chat.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../types/service-types.js";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  if (!isInquiryChatEnabled()) {
    return res.status(404).json({ type: "not_found", message: "Not found." });
  }

  const authContext = (req as unknown as AuthenticatedReq).auth_context;
  const customerId = resolveAuthenticatedActorId(authContext);
  const inquiryId = req.params["id"] as string;

  const rawLimit = req.query?.["limit"];
  const parsedLimit =
    typeof rawLimit === "string" ? Number(rawLimit) : undefined;
  const limit =
    parsedLimit !== undefined && Number.isFinite(parsedLimit)
      ? parsedLimit
      : null;
  const rawSince = req.query?.["since"];
  const since =
    typeof rawSince === "string" && rawSince.length > 0 ? rawSince : null;

  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  try {
    const thread = await service.getCustomerInquiryThread({
      customerId,
      inquiryId,
      since,
      limit,
    });
    return res.status(200).json({ thread });
  } catch (error) {
    if (error instanceof InquiryChatError) {
      return res
        .status(error.statusCode)
        .json({ type: error.code, code: error.code, message: error.message });
    }
    throw error;
  }
}
