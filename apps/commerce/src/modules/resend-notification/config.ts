import { z } from "zod";

export type ArtisanEmailConfig = {
  apiKey: string;
  from: string;
  storefrontUrl: string;
};

type Env = Record<string, string | undefined>;

function readEnv(env: Env, key: string): string | null {
  return env[key]?.trim() || null;
}

/** Public storefront origin; https everywhere except a loopback dev host. */
export function readStorefrontPublicUrl(env: Env = process.env): string | null {
  const raw = readEnv(env, "STOREFRONT_PUBLIC_URL");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const loopback =
      url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

/** `null` means that transactional email is off; callers then skip sending. */
export function readArtisanEmailConfig(
  env: Env = process.env,
): ArtisanEmailConfig | null {
  const apiKey = readEnv(env, "RESEND_API_KEY");
  const from = readEnv(env, "ARTISAN_EMAIL_FROM");
  const storefrontUrl = readStorefrontPublicUrl(env);
  return apiKey && from && storefrontUrl
    ? { apiKey, from, storefrontUrl }
    : null;
}

export function readInviteCode(env: Env = process.env): string | null {
  return readEnv(env, "ARTISAN_BETA_INVITE_CODE");
}

/** Public showcase of approved listings. Off unless exactly "true". */
export function isShowcaseEnabled(env: Env = process.env): boolean {
  return env["SHOWCASE_ENABLED"] === "true";
}

/** Team mailbox that receives "new submission" alerts. Optional. */
export function readStaffNotifyEmail(env: Env = process.env): string | null {
  const raw = readEnv(env, "STAFF_NOTIFY_EMAIL");
  return raw && z.string().max(254).email().safeParse(raw).success ? raw : null;
}

export function isDeliverableEmail(value: unknown): value is string {
  return z.string().max(254).email().safeParse(value).success;
}

/**
 * Overrides Medusa's default Notification module only when Resend is
 * configured. The default "feed" provider is repeated because the override
 * replaces the whole module entry.
 */
export function resendNotificationModules(env: Env = process.env) {
  if (!readEnv(env, "RESEND_API_KEY") || !readEnv(env, "ARTISAN_EMAIL_FROM")) {
    return [];
  }
  return [
    {
      resolve: "@medusajs/medusa/notification",
      options: {
        providers: [
          {
            resolve: "@medusajs/medusa/notification-local",
            id: "local",
            options: {
              name: "Local Notification Provider",
              channels: ["feed"],
            },
          },
          {
            resolve: "./src/modules/resend-notification",
            id: "resend",
            options: { channels: ["email"] },
          },
        ],
      },
    },
  ];
}
