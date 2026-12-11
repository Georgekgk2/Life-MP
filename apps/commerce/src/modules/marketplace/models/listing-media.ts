import { model } from "@medusajs/framework/utils";
import { CatalogListing } from "./catalog-listing.js";

export const ListingMedia = model.define("listing_media", {
  id: model.id().primaryKey(),
  listing: model.belongsTo(() => CatalogListing, {
    mappedBy: "media",
  }),
  vendor_id: model.text(),
  storage_key: model.text(),
  mime_type: model.text(),
  width: model.number(),
  height: model.number(),
  size_bytes: model.number(),
  position: model.number(),
});
