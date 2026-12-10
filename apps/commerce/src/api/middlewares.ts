import { defineMiddlewares, authenticate } from "@medusajs/medusa";
import { assertMarketplaceCoreLocalMode } from "../modules/marketplace/authorization.js";
import {
  applyPublicIntakeCors,
  publicArtisanIntakeRateLimiter,
  vendorAuthLoginRateLimiter,
  vendorAuthRegistrationRateLimiter,
  vendorMarketplaceRegistrationRateLimiter,
} from "../modules/marketplace/public-intake-middleware.js";
import { sanitizeLogPayload } from "../utils/pii-masking.js";

export function isVendorMarketplaceRegistrationRequest(req: {
  method?: string;
  originalUrl?: string;
  path?: string;
  url?: string;
}): boolean {
  const rawUrl = req.originalUrl || req.path || req.url || "";
  return (
    req.method === "POST" &&
    rawUrl.split("?")[0]?.replace(/\/+$/, "") === "/vendor/marketplace/register"
  );
}

export function isVendorAuthLoginRequest(req: {
  method?: string;
  originalUrl?: string;
  path?: string;
  url?: string;
}): boolean {
  const rawUrl = req.originalUrl || req.path || req.url || "";
  return (
    req.method === "POST" &&
    rawUrl.split("?")[0]?.replace(/\/+$/, "") === "/auth/vendor/emailpass"
  );
}

function assertLocalModeMiddleware(
  _req: Parameters<ReturnType<typeof authenticate>>[0],
  _res: Parameters<ReturnType<typeof authenticate>>[1],
  next: Parameters<ReturnType<typeof authenticate>>[2],
) {
  assertMarketplaceCoreLocalMode();
  return next();
}

function rateLimitVendorAuthLogin(
  req: Parameters<ReturnType<typeof authenticate>>[0],
  res: Parameters<ReturnType<typeof authenticate>>[1],
  next: Parameters<ReturnType<typeof authenticate>>[2],
) {
  if (!isVendorAuthLoginRequest(req)) {
    return next();
  }
  return vendorAuthLoginRateLimiter.middleware(req, res, next);
}

function authenticateVendorMarketplace(
  req: Parameters<ReturnType<typeof authenticate>>[0],
  res: Parameters<ReturnType<typeof authenticate>>[1],
  next: Parameters<ReturnType<typeof authenticate>>[2],
) {
  if (isVendorMarketplaceRegistrationRequest(req)) return next();
  return authenticate("vendor", ["session", "bearer"], {
    allowUnregistered: false,
  })(req, res, next);
}

function guardAndSanitizeVendorMarketplace(
  req: Parameters<ReturnType<typeof authenticate>>[0],
  _res: Parameters<ReturnType<typeof authenticate>>[1],
  next: Parameters<ReturnType<typeof authenticate>>[2],
) {
  if (isVendorMarketplaceRegistrationRequest(req)) return next();
  assertMarketplaceCoreLocalMode();
  if (req.body && typeof req.body === "object") {
    (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
      sanitizeLogPayload(req.body as Record<string, unknown>);
  }
  return next();
}

function assertAndSanitizeRegistration(
  req: Parameters<ReturnType<typeof authenticate>>[0],
  _res: Parameters<ReturnType<typeof authenticate>>[1],
  next: Parameters<ReturnType<typeof authenticate>>[2],
) {
  assertMarketplaceCoreLocalMode();
  if (req.body && typeof req.body === "object") {
    (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
      sanitizeLogPayload(req.body as Record<string, unknown>);
  }
  return next();
}

export default defineMiddlewares({
  routes: [
    {
      matcher: "/public/artisan-applications",
      middlewares: [
        applyPublicIntakeCors,
        publicArtisanIntakeRateLimiter.middleware,
        (req, _res, next) => {
          if (req.body && typeof req.body === "object") {
            (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
              sanitizeLogPayload(req.body as Record<string, unknown>);
          }
          next();
        },
      ],
    },
    {
      matcher: "/vendor/marketplace/register",
      methods: ["POST"],
      middlewares: [
        vendorMarketplaceRegistrationRateLimiter.middleware,
        authenticate("vendor", ["session", "bearer"], {
          allowUnregistered: true,
        }),
        assertAndSanitizeRegistration,
      ],
    },
    {
      matcher: "/vendor/marketplace/*",
      middlewares: [
        authenticateVendorMarketplace,
        guardAndSanitizeVendorMarketplace,
      ],
    },
    {
      matcher: "/auth/vendor/emailpass/register",
      methods: ["POST"],
      middlewares: [
        assertLocalModeMiddleware,
        vendorAuthRegistrationRateLimiter.middleware,
      ],
    },
    {
      matcher: "/auth/vendor/emailpass",
      methods: ["POST"],
      middlewares: [assertLocalModeMiddleware, rateLimitVendorAuthLogin],
    },
    {
      matcher: "/admin/marketplace/*",
      middlewares: [
        authenticate("user", ["session", "bearer"], {
          allowUnregistered: false,
        }),
        (req, _res, next) => {
          assertMarketplaceCoreLocalMode();
          if (req.body && typeof req.body === "object") {
            (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
              sanitizeLogPayload(req.body as Record<string, unknown>);
          }
          next();
        },
      ],
    },
    {
      matcher: "/store/customer/*",
      middlewares: [
        authenticate("customer", ["session", "bearer"], {
          allowUnregistered: false,
        }),
        (req, _res, next) => {
          assertMarketplaceCoreLocalMode();
          if (req.body && typeof req.body === "object") {
            (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
              sanitizeLogPayload(req.body as Record<string, unknown>);
          }
          next();
        },
      ],
    },
    {
      matcher: "/store/*",
      middlewares: [
        (req, res, next) => {
          // Bypasses Medusa native publishable key DB lookup by defining publishableKey directly
          (
            req as unknown as { publishableKey: Record<string, unknown> }
          ).publishableKey = {
            id: "pk_synthetic_catalog",
            sales_channel_ids: [],
          };

          if (req.body && typeof req.body === "object") {
            (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
              sanitizeLogPayload(req.body as Record<string, unknown>);
          }

          const rawUrl = req.originalUrl || req.path || req.url || "";
          const targetPath = rawUrl.split("?")[0];

          const isCatalogGet =
            req.method === "GET" &&
            (targetPath === "/store/catalog" ||
              targetPath === "/catalog" ||
              targetPath.endsWith("/catalog"));

          const isArtisanApplicationPost =
            req.method === "POST" &&
            (targetPath === "/store/artisan-applications" ||
              targetPath === "/artisan-applications" ||
              targetPath.endsWith("/artisan-applications"));

          const isCustomerOrderOrReviewRoute =
            targetPath === "/store/customer/orders" ||
            targetPath.startsWith("/store/customer/orders/") ||
            targetPath.startsWith("/store/customer/order-lines/");

          const isPublicProductReviewsGet =
            req.method === "GET" &&
            /^\/store\/catalog\/products\/[^/]+\/reviews$/.test(targetPath);

          if (isArtisanApplicationPost) {
            return publicArtisanIntakeRateLimiter.middleware(req, res, next);
          }

          if (
            isCatalogGet ||
            isCustomerOrderOrReviewRoute ||
            isPublicProductReviewsGet
          ) {
            return next();
          }

          return res.status(404).json({
            type: "not_found",
            message:
              "Стандартні Store API (товари, категорії, кошик, оформлення) вимкнено відповідно до меж запуску.",
          });
        },
      ],
    },
  ],
});
