import { Pool } from "pg";
import { PostgresWebhookEventLedger } from "../../services/postgres-webhook-ledger.js";

type Env = Record<string, string | undefined>;

function readEnv(env: Env, key: string): string | null {
  return env[key]?.trim() || null;
}

function isSandboxKey(value: string | null): boolean {
  // Bare "sandbox_" with no suffix is not a key (mirrors assertSandboxKeys).
  return (
    value !== null &&
    value.length > "sandbox_".length &&
    value.startsWith("sandbox_")
  );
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
  // Fail-closed (M3): sandbox keys without a database URL would silently
  // fall back to pg defaults (localhost). Refuse to register instead.
  // Absent keys still return [] above, untouched.
  const databaseUrl = readEnv(env, "DATABASE_URL");
  if (!databaseUrl) {
    throw new Error(
      "[liqpay-payment] LIQPAY_SANDBOX_* keys are set but DATABASE_URL is missing; refusing to register the LiqPay sandbox provider without an explicit database",
    );
  }
  // Pool lifecycle: AbstractPaymentProvider in Medusa 2.18 has no
  // deactivate/destroy hook, so this pool lives for the process lifetime
  // (created lazily here, at first config eval with sandbox keys present).
  // Acceptable for the sandbox-only path; a live rollout would need an
  // explicit lifecycle decision.
  return [
    {
      resolve: "@medusajs/medusa/payment",
      options: {
        providers: [
          {
            // Must be the module-provider entry (ModuleProvider wrapper),
            // not the plain service class: Medusa iterates the export's
            // `services` and a bare class crashes the boot with
            // `moduleProviderServices is not iterable` (ADR 0015).
            resolve: "./src/modules/liqpay-payment/provider",
            id: "sandbox",
            options: {
              publicKey,
              privateKey,
              serverUrl: readEnv(env, "LIQPAY_SERVER_URL") ?? undefined,
              resultUrl: readEnv(env, "LIQPAY_RESULT_URL") ?? undefined,
              ledger: new PostgresWebhookEventLedger(
                new Pool({ connectionString: databaseUrl }),
                "liqpay",
              ),
            },
          },
        ],
      },
    },
  ];
}
