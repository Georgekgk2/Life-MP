import { model } from "@medusajs/framework/utils";

export const ListingInquiry = model.define("listing_inquiry", {
  id: model.id().primaryKey(),
  listing_id: model.text(),
  vendor_id: model.text(),
  customer_id: model.text().nullable(),
  buyer_name: model.text(),
  buyer_contact_channel: model.enum([
    "email",
    "phone",
    "telegram",
    "viber",
    "whatsapp",
    "messenger",
  ]),
  buyer_contact_value: model.text(),
  quote_variant_index: model.number().nullable(),
  quote_label: model.text().nullable(),
  quote_price_uah: model.number().nullable(),
  buyer_token_hash: model.text().unique(),
  buyer_token_expires_at: model.dateTime(),
  status: model
    .enum(["new", "in_progress", "completed", "archived"])
    .default("new"),
  archived_at: model.dateTime().nullable(),
  retention_anonymized_at: model.dateTime().nullable(),
  completed_at: model.dateTime().nullable(),
  last_message_at: model.dateTime(),
  vendor_last_read_at: model.dateTime().nullable(),
  buyer_last_read_at: model.dateTime().nullable(),
});
