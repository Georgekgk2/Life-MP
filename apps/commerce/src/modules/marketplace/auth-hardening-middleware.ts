import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
  MiddlewareRoute,
} from "@medusajs/framework/http";
import { z } from "zod";
import {
  assertMarketplaceCoreLocalMode,
  isArtisanCabinetClosedBetaMode,
  isLocalRuntime,
} from "./authorization.js";
import {
  isProductionAdminPathAllowed,
  isProductionAuthRequestAllowed,
} from "./production-path-policy.js";
import { createPublicIntakeRateLimiter } from "./public-intake-middleware.js";

const WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MESSAGE = "Забагато спроб. Будь ласка, спробуйте пізніше.";

export const passwordResetRequestRateLimiter = createPublicIntakeRateLimiter({
  maxRequests: 5,
  globalMaxRequests: 100,
  windowMs: WINDOW_MS,
  message: RATE_LIMIT_MESSAGE,
});
export const passwordResetUpdateRateLimiter = createPublicIntakeRateLimiter({
  maxRequests: 10,
  globalMaxRequests: 100,
  windowMs: WINDOW_MS,
  message: RATE_LIMIT_MESSAGE,
});
export const staffLoginRateLimiter = createPublicIntakeRateLimiter({
  maxRequests: 10,
  globalMaxRequests: 100,
  windowMs: WINDOW_MS,
  message: RATE_LIMIT_MESSAGE,
});
/** Mirrors the vendor auth login budget (30 per IP / 600 global per 15 min). */
export const customerLoginRateLimiter = createPublicIntakeRateLimiter({
  maxRequests: 30,
  globalMaxRequests: 600,
  windowMs: WINDOW_MS,
  message: RATE_LIMIT_MESSAGE,
});
/** Mirrors the vendor auth registration budget (15 per IP / 300 global per 15 min). */
export const customerRegistrationRateLimiter = createPublicIntakeRateLimiter({
  maxRequests: 15,
  globalMaxRequests: 300,
  windowMs: WINDOW_MS,
  message: RATE_LIMIT_MESSAGE,
});

function rejectNotFound(res: MedusaResponse): void {
  res.status(404).json({
    type: "not_found",
    message: "Маршрут не знайдено.",
  });
}

export function enforceProductionAdminPathPolicy(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  if (
    isLocalRuntime() ||
    isProductionAdminPathAllowed(
      req.originalUrl || req.url,
      isArtisanCabinetClosedBetaMode(),
    )
  ) {
    return next();
  }
  return rejectNotFound(res);
}

export function enforceProductionAuthPathPolicy(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  if (
    isLocalRuntime() ||
    isProductionAuthRequestAllowed(
      req.method,
      req.originalUrl || req.url,
      isArtisanCabinetClosedBetaMode(),
    )
  ) {
    return next();
  }
  return rejectNotFound(res);
}

/** Staff moderation routes open in closed beta; the rest stays local-only. */
export function assertAdminMarketplaceAccess(req: {
  originalUrl?: string;
  url?: string;
}): void {
  if (
    isProductionAdminPathAllowed(
      req.originalUrl || req.url,
      isArtisanCabinetClosedBetaMode(),
    )
  ) {
    return;
  }
  assertMarketplaceCoreLocalMode();
}

const passwordResetRequestSchema = z
  .object({ identifier: z.string().trim().max(254).email() })
  .strict();

/**
 * The storefront lowercases emails on registration and login, and Medusa
 * compares them exactly, so the reset request is lowercased as well.
 */
export function validatePasswordResetRequest(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  const parsed = passwordResetRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      type: "invalid_data",
      message: "Вкажіть коректну електронну пошту.",
    });
    return;
  }
  req.body = { identifier: parsed.data.identifier.toLowerCase() };
  return next();
}

const passwordUpdateSchema = z
  .object({ password: z.string().min(8).max(128) })
  .strict();

/**
 * Must run before Medusa consumes the one-time token, otherwise a rejected
 * password would burn it. Medusa forwards the whole body to the auth
 * provider, hence the strict shape.
 */
export function validatePasswordUpdateBody(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  const parsed = passwordUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      type: "invalid_data",
      message: "Пароль має містити від 8 до 128 символів.",
    });
    return;
  }
  req.body = { password: parsed.data.password };
  return next();
}

/**
 * Customer registration carries the usual register fields (email, password,
 * profile data), so unlike the password-update validator this only checks
 * the password length and leaves the rest of the body untouched. Mirrors
 * the vendor registration password policy in `src/api/middlewares.ts`.
 */
export function enforceCustomerRegistrationPasswordPolicy(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  const body =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : null;
  const password = body?.["password"];
  if (
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > 128
  ) {
    res.status(400).json({
      type: "invalid_data",
      message: "Пароль має містити від 8 до 128 символів.",
    });
    return;
  }
  next();
}

/**
 * Entries without `methods` are registered by Medusa as global middleware and
 * run first; single-segment matchers also cover the bare `/admin` and `/auth`.
 */
export const authHardeningRoutes: MiddlewareRoute[] = [
  { matcher: "/admin", middlewares: [enforceProductionAdminPathPolicy] },
  { matcher: "/auth", middlewares: [enforceProductionAuthPathPolicy] },
  {
    matcher: "/auth/vendor/emailpass/reset-password",
    methods: ["POST"],
    middlewares: [
      passwordResetRequestRateLimiter.middleware,
      validatePasswordResetRequest,
    ],
  },
  {
    matcher: "/auth/vendor/emailpass/update",
    methods: ["POST"],
    middlewares: [
      passwordResetUpdateRateLimiter.middleware,
      validatePasswordUpdateBody,
    ],
  },
  {
    matcher: "/auth/customer/emailpass",
    methods: ["POST"],
    middlewares: [customerLoginRateLimiter.middleware],
  },
  {
    matcher: "/auth/customer/emailpass/register",
    methods: ["POST"],
    middlewares: [
      customerRegistrationRateLimiter.middleware,
      enforceCustomerRegistrationPasswordPolicy,
    ],
  },
  {
    matcher: "/auth/customer/emailpass/reset-password",
    methods: ["POST"],
    middlewares: [
      passwordResetRequestRateLimiter.middleware,
      validatePasswordResetRequest,
    ],
  },
  {
    matcher: "/auth/customer/emailpass/update",
    methods: ["POST"],
    middlewares: [
      passwordResetUpdateRateLimiter.middleware,
      validatePasswordUpdateBody,
    ],
  },
  {
    matcher: "/auth/user/emailpass",
    methods: ["POST"],
    middlewares: [staffLoginRateLimiter.middleware],
  },
];
