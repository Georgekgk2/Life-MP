import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import { findShowcaseListing } from "../../../../../../modules/marketplace/showcase.js";
import {
  checkShowcaseQuote,
  ShowcaseInquiryWithQuoteInput,
} from "../../../../../../modules/marketplace/showcase-inquiry-quote.js";
import {
  isInquiryChatEnabled,
  InquiryChatError,
} from "../../../../../../modules/marketplace/inquiry-chat.js";
import { resolveOptionalAuthenticatedActorId } from "../../../../../../modules/marketplace/authorization.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../../types/service-types.js";
import {
  notifyPersistedInquiryCreated,
  sendListingInquiry,
} from "../../../../../../utils/artisan-email.js";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = ShowcaseInquiryWithQuoteInput.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ type: "invalid_data", message: "Некоректні дані запиту." });
    return;
  }
  const { name, message, website, quote } = parsed.data;
  const email = "email" in parsed.data ? parsed.data.email : null;
  const reply_contact =
    "reply_contact" in parsed.data ? parsed.data.reply_contact : undefined;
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
  // The buyer must agree to the price the artisan publishes now.
  const checked = checkShowcaseQuote(listing, quote);
  if (!checked.ok) {
    res.status(409).json({
      type: "quote_changed",
      current_quote: checked.currentQuote,
      message: checked.currentQuote
        ? "Ціна або варіант змінилися. Перевірте актуальну ціну й надішліть запит ще раз."
        : "Обраний варіант більше недоступний. Оновіть сторінку й оберіть варіант ще раз.",
    });
    return;
  }

  if (isInquiryChatEnabled()) {
    try {
      // Optional customer auth: the showcase matcher runs Medusa
      // authenticate with `allowUnauthenticated: true`, so a valid customer
      // Bearer JWT lands in `auth_context` while absent/invalid/actorless
      // tokens simply leave it empty — creation must never 401 a would-be
      // anonymous buyer. Stamp customer_id only for a resolved actor.
      const customerId = resolveOptionalAuthenticatedActorId(
        (req as unknown as AuthenticatedReq).auth_context,
      );
      const persisted = await service.createPersistedListingInquiry({
        listingId: listing.id,
        vendorId,
        customerId,
        buyerName: name,
        buyerContactChannel: reply_contact ? reply_contact.channel : "email",
        buyerContactValue: reply_contact ? reply_contact.value : (email ?? ""),
        quoteVariantIndex: checked.quote.variant_index,
        quoteLabel: checked.quote.label,
        quotePriceUah: checked.quote.price_uah,
        message,
      });
      try {
        await notifyPersistedInquiryCreated(req.scope, {
          inquiryId: String(persisted.inquiry?.["id"] ?? ""),
          listingId: listing.id,
          listingPath: `/catalog/${listing.category_slug}/${listing.id}`,
          listingTitle: listing.title,
          workshopName: listing.artisan.name,
          vendorId,
          name,
          email,
          ...(reply_contact ? { reply_contact } : {}),
          buyerContactChannel: reply_contact ? reply_contact.channel : "email",
          buyerContactValue: reply_contact
            ? reply_contact.value
            : (email ?? ""),
          message,
          quote: checked.quote,
          rawToken: persisted.rawToken,
        });
      } catch {
        console.warn("[showcase] inquiry notification failed");
      }
      res.status(202).json({
        status: "sent",
        thread_url: `/inquiry#t=${persisted.rawToken}`,
      });
    } catch (error) {
      if (error instanceof InquiryChatError) {
        res
          .status(error.statusCode)
          .json({ type: error.code, code: error.code, message: error.message });
        return;
      }
      res.status(503).json({
        type: "inquiry_not_sent",
        message: "Не вдалося надіслати запит. Спробуйте пізніше.",
      });
    }
    return;
  }

  const outcome = await sendListingInquiry(req.scope, {
    listingId: listing.id,
    listingPath: `/catalog/${listing.category_slug}/${listing.id}`,
    listingTitle: listing.title,
    workshopName: listing.artisan.name,
    vendorId,
    name,
    email,
    ...(reply_contact ? { reply_contact } : {}),
    message,
    quote: checked.quote,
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
