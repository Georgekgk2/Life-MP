import { model } from "@medusajs/framework/utils";

export const InquiryMessage = model.define("inquiry_message", {
  id: model.id().primaryKey(),
  inquiry_id: model.text(),
  sender: model.enum(["buyer", "vendor"]),
  body: model.text(),
});
