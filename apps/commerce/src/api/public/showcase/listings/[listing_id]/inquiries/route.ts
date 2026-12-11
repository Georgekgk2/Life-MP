import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import {
  findShowcaseListing,
  ShowcaseInquiryInput,
} from "../../../../../../modules/marketplace/showcase.js";
import type { MarketplaceServiceType } from "../../../../../../types/service-types.js";
import { sendListingInquiry } from "../../../../../../utils/artisan-email.js";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = ShowcaseInquiryInput.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ type: "invalid_data", message: "Некоректні дані запиту." });
    return;
  }
  const { name, email, message, website } = parsed.data;
  if (website) {
    // A bot filled the hidden field: pretend it worked and send nothing.
    res.status(202).json({ status: "sent" });
    return;
  }

  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const found = await findShowcaseListing(
    service,
    req.params["listing_id"] as string,
  );
  if (!found) {
    res
      .status(404)
      .json({ type: "not_found", message: "Позицію не знайдено." });
    return;
  }

  const { listing, vendorId } = found;
  const outcome = await sendListingInquiry(req.scope, {
    listingId: listing.id,
    listingPath: `/catalog/${listing.category_slug}/${listing.id}`,
    listingTitle: listing.title,
    workshopName: listing.artisan.name,
    vendorId,
    name,
    email,
    message,
  });
  if (outcome !== "sent") {
    res.status(outcome === "unavailable" ? 503 : 502).json({
      type: "inquiry_not_sent",
      message: "Не вдалося надіслати запит. Спробуйте пізніше.",
    });
    return;
  }

  // Counts demand per listing. No buyer data is stored.
  try {
    await service.createAuditEvents({
      actor_id: "public",
      actor_type: "public_visitor",
      action: "listing_inquiry.sent",
      tenant_id: vendorId,
      listing_id: listing.id,
      payload: {},
    });
  } catch {
    console.warn("[showcase] inquiry audit event was not saved");
  }

  res.status(202).json({ status: "sent" });
}
