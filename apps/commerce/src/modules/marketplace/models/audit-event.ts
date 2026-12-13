import { model } from "@medusajs/framework/utils";

export const AuditEvent = model
  .define("audit_event", {
    id: model.id().primaryKey(),
    actor_id: model.text(),
    actor_type: model.text(),
    action: model.text(),
    tenant_id: model.text().nullable(),
    listing_id: model.text().nullable(),
    correlation_id: model.text().nullable(),
    payload: model.json().nullable(),
  })
  .indexes([
    {
      // Staff listing queue reads the newest automatic flag per listing.
      name: "IDX_audit_event_listing_id_action",
      on: ["listing_id", "action"],
      where: "deleted_at IS NULL",
    },
  ]);
