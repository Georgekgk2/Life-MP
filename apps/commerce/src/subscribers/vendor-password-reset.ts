import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { sendPasswordResetEmail } from "../utils/artisan-email.js";

type PasswordResetEvent = {
  entity_id?: unknown;
  token?: unknown;
  actor_type?: unknown;
};

/** Only artisans can recover a password here; staff and customers cannot. */
export default async function vendorPasswordResetHandler({
  event: { data },
  container,
}: SubscriberArgs<PasswordResetEvent>): Promise<void> {
  if (
    data.actor_type !== "vendor" ||
    typeof data.entity_id !== "string" ||
    typeof data.token !== "string"
  ) {
    return;
  }
  sendPasswordResetEmail(container, {
    identifier: data.entity_id,
    token: data.token,
  });
}

export const config: SubscriberConfig = {
  event: "auth.password_reset",
};
