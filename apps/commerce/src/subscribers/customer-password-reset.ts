import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { sendCustomerPasswordResetEmail } from "../utils/customer-email.js";

type PasswordResetEvent = {
  entity_id?: unknown;
  token?: unknown;
  actor_type?: unknown;
};

/** Only buyers (customers) can recover a password here; staff and artisans cannot. */
export default async function customerPasswordResetHandler({
  event: { data },
  container,
}: SubscriberArgs<PasswordResetEvent>): Promise<void> {
  if (
    data.actor_type !== "customer" ||
    typeof data.entity_id !== "string" ||
    typeof data.token !== "string"
  ) {
    return;
  }
  sendCustomerPasswordResetEmail(container, {
    identifier: data.entity_id,
    token: data.token,
  });
}

export const config: SubscriberConfig = {
  event: "auth.password_reset",
};
