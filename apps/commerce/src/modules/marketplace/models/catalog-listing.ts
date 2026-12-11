import { model } from "@medusajs/framework/utils";
import { Vendor } from "./vendor.js";
import { ListingMedia } from "./listing-media.js";
import { ModerationDecision } from "./moderation-decision.js";
import { ProductClaim } from "./product-claim.js";

export const CatalogListing = model.define("catalog_listing", {
  id: model.id().primaryKey(),
  vendor: model.belongsTo(() => Vendor, {
    mappedBy: "listings",
  }),
  title: model.text(),
  description: model.text(),
  listing_type: model.enum(["product", "service"]).default("product"),
  category_slug: model.text().nullable(),
  service_format: model
    .enum(["offline_studio", "online", "on_site"])
    .nullable(),
  duration: model.text().nullable(),
  state: model
    .enum([
      "draft",
      "submitted",
      "under_review",
      "changes_requested",
      "approved",
      "published",
      "rejected",
      "archived",
    ])
    .default("draft"),
  visibility: model
    .enum(["internal", "local_demo", "synthetic"])
    .default("internal"),
  synthetic: model.boolean().default(false),
  price_uah: model.number().nullable(),
  submitted_at: model.dateTime().nullable(),
  published_at: model.dateTime().nullable(),
  moderation_decisions: model.hasMany(() => ModerationDecision, {
    mappedBy: "listing",
  }),
  media: model.hasMany(() => ListingMedia, {
    mappedBy: "listing",
  }),
  claims: model.hasMany(() => ProductClaim, {
    mappedBy: "catalog_listing",
  }),
});
