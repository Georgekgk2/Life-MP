import { model } from "@medusajs/framework/utils";
import { Vendor } from "./vendor.js";

export const VendorProfile = model.define("vendor_profile", {
  id: model.id().primaryKey(),
  vendor: model.belongsTo(() => Vendor, {
    mappedBy: "profile",
  }),
  display_name: model.text(),
  summary: model.text().nullable(),
  location: model.text().nullable(),
  public_contacts: model.json().nullable(),
  photo_id: model.text().nullable(),
  photo_storage_key: model.text().nullable(),
  photo_mime_type: model.text().nullable(),
  photo_width: model.number().nullable(),
  photo_height: model.number().nullable(),
  photo_size_bytes: model.number().nullable(),
  photo_moderation_status: model.text().nullable(),
  photo_moderation_advisory: model.text().nullable(),
  photo_updated_at: model.dateTime().nullable(),
});
