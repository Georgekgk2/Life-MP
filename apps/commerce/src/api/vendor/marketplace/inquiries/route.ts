import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants.js";
import { resolveVendorMembershipFromAuthContext } from "../../../../modules/marketplace/authorization.js";
import {
  InquiryChatError,
  isInquiryStatuses,
  isInquiryChatEnabled,
} from "../../../../modules/marketplace/inquiry-chat.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../types/service-types.js";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );
  const query = req.query as Record<string, unknown>;
  const listingId =
    typeof query["listing_id"] === "string" ? query["listing_id"] : null;
  const status = typeof query["status"] === "string" ? query["status"] : null;
  if (status !== null && !isInquiryStatuses.includes(status as never)) {
    res.status(400).json({
      type: "invalid_data",
      message: "Некоректний статус звернення.",
    });
    return;
  }
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  try {
    const inquiries = await service.listVendorInquiries({
      vendorId: membership.vendor_id,
      ...(listingId ? { listingId } : {}),
      ...(status ? { status } : {}),
    });
    res.status(200).json({
      inquiries,
      chat_enabled: isInquiryChatEnabled(),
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
