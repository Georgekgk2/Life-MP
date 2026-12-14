import { model } from "@medusajs/framework/utils";

export const ListingReview = model.define("listing_review", {
  id: model.id().primaryKey(),
  listing_id: model.text(),
  vendor_id: model.text(),
  inquiry_id: model.text(),
  rating: model.number(),
  body: model.text(),
  author_display_name: model.text(),
  moderation_status: model
    .enum(["pending", "approved", "hidden"])
    .default("pending"),
  moderation_reason: model.text().nullable(),
  compliance_flags: model.json().nullable(),
  published_at: model.dateTime().nullable(),
  moderated_by: model.text().nullable(),
  moderated_at: model.dateTime().nullable(),
});
