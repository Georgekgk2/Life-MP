import { createHash } from "node:crypto";
import { Modules } from "@medusajs/framework/utils";
import {
  isDeliverableEmail,
  readArtisanEmailConfig,
} from "../modules/resend-notification/config.js";
import { sendResendEmail } from "../modules/resend-notification/resend-client.js";
import { renderCustomerPasswordResetEmail } from "../modules/resend-notification/templates.js";

export type CustomerEmailOutcome = "queued" | "skipped";

type ContainerScope = { resolve: (key: string) => unknown };

type ProviderIdentity = {
  entity_id?: string;
  auth_identity?: { app_metadata?: Record<string, unknown> | null } | null;
};

type AuthService = {
  listProviderIdentities: (
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<ProviderIdentity[]>;
};

/**
 * Logs our own short error code only. The error itself can carry a recipient,
 * a token or a provider response, so its message never reaches the log.
 */
function logEmailFailure(event: string, error: unknown): void {
  const message = error instanceof Error ? error.message : "";
  const code =
    /\bresend_(?:http_\d{3}|[a-z_]+)\b/.exec(message)?.[0] ??
    "unexpected_error";
  console.warn(`[customer-email] ${event} failed: ${code}`);
}

/** Runs in the background: email must never fail or slow down the caller. */
function runInBackground(event: string, task: () => Promise<unknown>): void {
  void Promise.resolve()
    .then(task)
    .catch((error: unknown) => logEmailFailure(event, error));
}

/**
 * Sends the customer reset link directly through Resend. It bypasses the
 * Notification module on purpose (ADR 0014): that module would store the
 * link (and the token) in the database. The token travels in the URL
 * fragment so proxies never log it.
 */
export function sendCustomerPasswordResetEmail(
  container: ContainerScope,
  input: { identifier: string; token: string },
): CustomerEmailOutcome {
  const config = readArtisanEmailConfig();
  if (!config || !isDeliverableEmail(input.identifier)) {
    return "skipped";
  }

  runInBackground("customer-password-reset", async () => {
    if (await isStaffIdentity(container, input.identifier)) return;
    const resetUrl = `${config.storefrontUrl}/account/reset-password#token=${encodeURIComponent(input.token)}`;
    await sendResendEmail({
      apiKey: config.apiKey,
      from: config.from,
      to: input.identifier,
      ...renderCustomerPasswordResetEmail(resetUrl),
      idempotencyKey: `customer-password-reset/${createHash("sha256").update(input.token).digest("hex")}`,
    });
  });
  return "queued";
}

/**
 * Emailpass identities are shared between actor types, so a staff (`user`)
 * identity must not be recoverable through the customer flow. This is the
 * inverse of the artisan guard, which skips `user_id`/`customer_id`.
 */
async function isStaffIdentity(
  container: ContainerScope,
  identifier: string,
): Promise<boolean> {
  const authService = container.resolve(Modules.AUTH) as AuthService;
  const [identity] = await authService.listProviderIdentities(
    { entity_id: identifier, provider: "emailpass" },
    { relations: ["auth_identity"] },
  );
  const metadata = identity?.auth_identity?.app_metadata ?? {};
  return Boolean(metadata["user_id"]);
}
