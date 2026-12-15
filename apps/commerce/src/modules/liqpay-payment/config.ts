import { Pool } from "pg";
import { PostgresWebhookEventLedger } from "../../services/postgres-webhook-ledger.js";

type Env = Record<string, string | undefined>;

function readEnv(env: Env, key: string): string | null {
  return env[key]?.trim() || null;
}

function isSandboxKey(value: string | null): boolean {
  return value !== null && value.startsWith("sandbox_");
}

/**
 * Registers the LiqPay *sandbox* payment provider only when both sandbox
 * env vars are present AND `sandbox_`-prefixed (ADR 0015). Without them the
 * module list is empty and production behavior is unchanged — the same
 * env-gated-off pattern as `resendNotificationModules`. A `pg.Pool` is
 * constructed only inside the env-present branch. Live keys are never
 * accepted here (and are hard-rejected again by
 * `LiqpayPaymentProvider.validateOptions`).
 */
export function liqpayPaymentModules(env: Env = process.env) {
  const publicKey = readEnv(env, "LIQPAY_SANDBOX_PUBLIC_KEY");
  const privateKey = readEnv(env, "LIQPAY_SANDBOX_PRIVATE_KEY");
  if (!isSandboxKey(publicKey) || !isSandboxKey(privateKey)) {
    return [];
  }
  return [
    {
      resolve: "@medusajs/medusa/payment",
      options: {
        providers: [
          {
            resolve: "./src/services/liqpay-payment-provider",
            id: "sandbox",
            options: {
              publicKey,
              privateKey,
              serverUrl: readEnv(env, "LIQPAY_SERVER_URL") ?? undefined,
              resultUrl: readEnv(env, "LIQPAY_RESULT_URL") ?? undefined,
              ledger: new PostgresWebhookEventLedger(
                new Pool({ connectionString: env["DATABASE_URL"] }),
                "liqpay",
              ),
            },
          },
        ],
      },
    },
  ];
}
