import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { defineMiddlewares, authenticate } from "@medusajs/medusa";
import multer from "multer";
import { isGeminiDraftEnabled } from "../modules/ai-draft/config.js";
import {
  assistantEnabled,
  readOpenAiConfig,
} from "../modules/ai-draft/provider.js";
import {
  assertArtisanCabinetAccess,
  assertMarketplaceCoreLocalMode,
  resolveVendorMembershipFromAuthContext,
} from "../modules/marketplace/authorization.js";
import { imageGenerationEnabled } from "../modules/image-generation/config.js";
import { listingMediaUploadRateLimiter } from "../modules/marketplace/listing-media-middleware.js";
import {
  assertAdminMarketplaceAccess,
  authHardeningRoutes,
} from "../modules/marketplace/auth-hardening-middleware.js";
import {
  applyPublicIntakeCors,
  inquiryChatRateLimiter,
  inquiryChatReadRateLimiter,
  publicArtisanIntakeRateLimiter,
  publicAssistantRateLimiter,
  profileUpdateRateLimiter,
  showcaseInquiryRateLimiter,
  vendorAuthLoginRateLimiter,
  vendorAuthRegistrationRateLimiter,
  vendorMarketplaceRegistrationRateLimiter,
} from "../modules/marketplace/public-intake-middleware.js";
import { isInquiryChatEnabled } from "../modules/marketplace/inquiry-chat.js";
import {
  isSyntheticDataAllowed,
  isSyntheticReviewsAllowed,
} from "../modules/marketplace/customer-orders.js";
import { isShowcaseEnabled } from "../modules/resend-notification/config.js";
import type { AuthenticatedReq } from "../types/service-types.js";
import { sanitizeLogPayload } from "../utils/pii-masking.js";
import { validateBetaInviteCode } from "./vendor/marketplace/register/route.js";

/**
 * Token of the contained synthetic publishable key. Medusa core registers
 * `ensurePublishableApiKeyMiddleware` on `/store` *before* any custom
 * middleware and validates the `x-publishable-api-key` header against the
 * `api_key` table — a custom middleware therefore cannot bypass that gate
 * by stamping `req.publishableKey`. The gate passes only when the header
 * carries a token that exists as an unrevoked publishable `api_key`, so the
 * marketplace migration `Migration20261215130000` seeds this exact token as
 * a publishable key with no sales-channel links (publishable keys are
 * public by design in Medusa; this one carries no privileges beyond
 * passing the core gate, and the `/store/*` middleware below still 404s
 * every non-allowlisted route). The storefront BFF sends this token when
 * `MEDUSA_PUBLISHABLE_KEY` is unset (see `getPublishableKey` in
 * `apps/storefront/src/lib/customer-bff.ts`); keep the values in sync.
 */
export const SYNTHETIC_PUBLISHABLE_KEY = "pk_synthetic_catalog";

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

/**
 * The only native Medusa customer-account routes opened through the
 * `/store/*` catch-all below: customer creation (actorless register token),
 * the JWT-scoped `/store/customers/me*` profile/address routes, and the
 * order list (whose `customer_id` Medusa overwrites from the JWT). The
 * order detail route (`GET /store/orders/:id`) has no core auth and stays
 * closed, as do carts and every other native Store API route.
 */
export function isAllowedNativeCustomerStoreRoute(req: {
  method?: string;
  originalUrl?: string;
  path?: string;
  url?: string;
}): boolean {
  const rawUrl = req.originalUrl || req.path || req.url || "";
  const targetPath = rawUrl.split("?")[0]?.replace(/\/+$/, "") ?? "";
  if (
    targetPath.includes("//") ||
    targetPath.includes("%") ||
    targetPath.split("/").includes("..")
  ) {
    return false;
  }
  if (req.method === "POST" && targetPath === "/store/customers") {
    return true;
  }
  if (
    targetPath === "/store/customers/me" ||
    targetPath.startsWith("/store/customers/me/")
  ) {
    return true;
  }
  return req.method === "GET" && targetPath === "/store/orders";
}

/**
 * The customer-inquiries buyer cabinet surface: list + detail (GET) and
 * buyer replies (POST .../messages) under `/store/customer/inquiries`.
 * Unlike the synthetic customer orders routes these are real production
 * routes, so they are deliberately carved out of the dev/test-only local
 * mode gate on `/store/customer/*` below (synthetic orders, order detail
 * and order-line reviews stay gated exactly as before). Every other
 * method/path under inquiries stays closed.
 */
export function isCustomerInquiriesRoute(req: {
  method?: string;
  originalUrl?: string;
  path?: string;
  url?: string;
}): boolean {
  const rawUrl = req.originalUrl || req.path || req.url || "";
  const targetPath = rawUrl.split("?")[0]?.replace(/\/+$/, "") ?? "";
  if (
    targetPath.includes("//") ||
    targetPath.includes("%") ||
    targetPath.split("/").includes("..")
  ) {
    return false;
  }
  if (targetPath === "/store/customer/inquiries") {
    return req.method === "GET";
  }
  if (/^\/store\/customer\/inquiries\/[^/]+$/.test(targetPath)) {
    return req.method === "GET";
  }
  if (/^\/store\/customer\/inquiries\/[^/]+\/messages$/.test(targetPath)) {
    return req.method === "POST";
  }
  return false;
}

/**
 * The synthetic customer orders/review surface under `/store/customer/*`:
 * order list + create (GET/POST `/store/customer/orders`), order detail
 * (GET `/store/customer/orders/:order_number`) and order-line review
 * creation (POST `/store/customer/order-lines/:id/review`). These stay
 * capability-gated (dev/test + explicit ALLOW_* flag) and are answered
 * with the handlers' designed 503 `capability_unavailable` payload by
 * the `/store/customer/*` middleware below — before the dev/test-only
 * local-mode assert, which runs earlier in prod and would otherwise
 * surface them as a misleading 400. Every other method/path stays on
 * the existing gate behaviour.
 */
export type SyntheticCustomerRoute =
  "orders_list" | "orders_create" | "order_detail" | "order_line_review";

export function syntheticCustomerRoute(req: {
  method?: string;
  originalUrl?: string;
  path?: string;
  url?: string;
}): SyntheticCustomerRoute | null {
  const rawUrl = req.originalUrl || req.path || req.url || "";
  const targetPath = rawUrl.split("?")[0]?.replace(/\/+$/, "") ?? "";
  if (
    targetPath.includes("//") ||
    targetPath.includes("%") ||
    targetPath.split("/").includes("..")
  ) {
    return null;
  }
  if (targetPath === "/store/customer/orders") {
    if (req.method === "GET") return "orders_list";
    if (req.method === "POST") return "orders_create";
    return null;
  }
  if (
    req.method === "GET" &&
    /^\/store\/customer\/orders\/[^/]+$/.test(targetPath)
  ) {
    return "order_detail";
  }
  if (
    req.method === "POST" &&
    /^\/store\/customer\/order-lines\/[^/]+\/review$/.test(targetPath)
  ) {
    return "order_line_review";
  }
  return null;
}

function assertArtisanCabinetAccessMiddleware(
  _req: Parameters<ReturnType<typeof authenticate>>[0],
  _res: Parameters<ReturnType<typeof authenticate>>[1],
  next: Parameters<ReturnType<typeof authenticate>>[2],
) {
  assertArtisanCabinetAccess();
  return next();
}

export function enforceVendorRegistrationInviteCode(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  const body =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : null;
  const inviteCode =
    body && typeof body["invite_code"] === "string"
      ? body["invite_code"]
      : undefined;

  const check = validateBetaInviteCode(inviteCode);
  if (!check.ok) {
    res.status(check.status).json({
      type: check.code,
      message: check.message,
    });
    return;
  }

  return next();
}

export function enforceVendorRegistrationPasswordPolicy(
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

/**
 * Inquiry chat payloads carry a bearer token and message bodies that must
 * never reach logs. The `x-buyer-thread-token` header is never copied into
 * any log field either.
 */
export function redactInquiryLogBody(
  body: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  if ("token" in body) sanitized["token"] = "[REDACTED]";
  if ("body" in body) sanitized["body"] = "[REDACTED]";
  if ("display_name" in body) sanitized["display_name"] = "[REDACTED]";
  if ("rationale" in body) sanitized["rationale"] = "[REDACTED]";
  if (typeof body["status"] === "string") {
    sanitized["status"] = body["status"];
  }
  if (typeof body["target_status"] === "string") {
    sanitized["target_status"] = body["target_status"];
  }
  if (typeof body["rating"] === "number") {
    sanitized["rating"] = body["rating"];
  }
  return sanitized;
}

function sanitizeInquiryLogBody(req: {
  body?: unknown;
  sanitizedLogBody?: unknown;
}): void {
  const body =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : {};
  req.sanitizedLogBody = redactInquiryLogBody(body);
}

/**
 * Public assistant payloads carry the visitor's free-text question, which
 * must never reach logs in clear form.
 */
export function redactPublicAssistantLogBody(
  body: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  if ("message" in body) sanitized["message"] = "[REDACTED]";
  if ("history" in body) sanitized["history"] = "[REDACTED]";
  if ("website" in body) sanitized["website"] = "[REDACTED]";
  return sanitized;
}

function sanitizePublicAssistantLogBody(req: {
  body?: unknown;
  sanitizedLogBody?: unknown;
}): void {
  const body =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : {};
  req.sanitizedLogBody = redactPublicAssistantLogBody(body);
}

function guardAndSanitizeVendorMarketplace(
  req: Parameters<ReturnType<typeof authenticate>>[0],
  _res: Parameters<ReturnType<typeof authenticate>>[1],
  next: Parameters<ReturnType<typeof authenticate>>[2],
) {
  if (isVendorMarketplaceRegistrationRequest(req)) return next();
  assertArtisanCabinetAccess();
  if (req.body && typeof req.body === "object") {
    const rawUrl = req.originalUrl || req.path || req.url || "";
    if (
      req.method === "POST" &&
      rawUrl.split("?")[0]?.replace(/\/+$/, "") ===
        "/vendor/marketplace/ai/assistant"
    ) {
      const body = req.body as Record<string, unknown>;
      const messages = Array.isArray(body["messages"])
        ? body["messages"].map((message) => ({
            role:
              message &&
              typeof message === "object" &&
              "role" in message &&
              (message as { role?: unknown }).role === "assistant"
                ? "assistant"
                : "user",
          }))
        : [];
      (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody = {
        scope: body["scope"] === "profile" ? "profile" : "listing",
        mode: body["mode"] === "review" ? "review" : "chat",
        consent: body["consent"] === true,
        messages,
        fields: "[REDACTED]",
      };
      return next();
    }
    const cleanPath = rawUrl.split("?")[0]?.replace(/\/+$/, "") ?? "";
    if (
      cleanPath === "/vendor/marketplace/inquiries" ||
      cleanPath.startsWith("/vendor/marketplace/inquiries/")
    ) {
      (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
        redactInquiryLogBody(req.body as Record<string, unknown>);
      return next();
    }
    if (
      req.method === "POST" &&
      /^\/vendor\/marketplace\/listings\/[^/]+\/media\/generate(?:\/attach)?$/.test(
        cleanPath,
      )
    ) {
      const body = req.body as Record<string, unknown>;
      (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
        cleanPath.endsWith("/attach")
          ? {
              preview_data_url: "[REDACTED]",
              preview_token: "[REDACTED]",
            }
          : {
              consent: body["consent"] === true,
              note: body["note"] ? "[REDACTED]" : undefined,
            };
      return next();
    }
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
  assertArtisanCabinetAccess();
  if (req.body && typeof req.body === "object") {
    (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
      sanitizeLogPayload(req.body as Record<string, unknown>);
  }
  return next();
}

type AiDraftMiddlewareRequest = MedusaRequest & {
  vendorMember?: Awaited<
    ReturnType<typeof resolveVendorMembershipFromAuthContext>
  >;
};

const AI_DRAFT_WINDOW_MS = 15 * 60 * 1000;
const AI_DRAFT_MAX_REQUESTS = 20;
const aiDraftBuckets = new Map<string, { count: number; resetAt: number }>();
const aiAssistantBuckets = new Map<
  string,
  { count: number; resetAt: number }
>();
let nextAiDraftPrune = 0;
let nextAiAssistantPrune = 0;

async function rateLimitVendorAiDraft(
  req: AiDraftMiddlewareRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // Let the route return 503 without loading a vendor or buffering any photos.
  if (!isGeminiDraftEnabled() && !readOpenAiConfig().draftEnabled)
    return next();
  try {
    req.vendorMember = await resolveVendorMembershipFromAuthContext(
      (req as unknown as AuthenticatedReq).auth_context,
      req.scope,
    );
  } catch (error) {
    return next(error);
  }

  const now = Date.now();
  if (now >= nextAiDraftPrune) {
    for (const [id, bucket] of aiDraftBuckets) {
      if (bucket.resetAt <= now) aiDraftBuckets.delete(id);
    }
    nextAiDraftPrune = now + AI_DRAFT_WINDOW_MS;
  }
  const id = req.vendorMember.vendor_id;
  const bucket = aiDraftBuckets.get(id);
  if (!bucket || bucket.resetAt <= now) {
    aiDraftBuckets.set(id, { count: 1, resetAt: now + AI_DRAFT_WINDOW_MS });
  } else if (bucket.count >= AI_DRAFT_MAX_REQUESTS) {
    res.setHeader(
      "Retry-After",
      String(Math.ceil((bucket.resetAt - now) / 1000)),
    );
    res
      .status(429)
      .json({ code: "rate_limited", message: "Too many requests." });
    return;
  } else {
    bucket.count += 1;
  }
  return next();
}

async function rateLimitVendorAiAssistant(
  req: AiDraftMiddlewareRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (!assistantEnabled()) return next();
  try {
    req.vendorMember = await resolveVendorMembershipFromAuthContext(
      (req as unknown as AuthenticatedReq).auth_context,
      req.scope,
    );
  } catch (error) {
    return next(error);
  }

  const now = Date.now();
  if (now >= nextAiAssistantPrune) {
    for (const [id, bucket] of aiAssistantBuckets) {
      if (bucket.resetAt <= now) aiAssistantBuckets.delete(id);
    }
    nextAiAssistantPrune = now + AI_DRAFT_WINDOW_MS;
  }
  const bucket = aiAssistantBuckets.get(req.vendorMember.vendor_id);
  if (!bucket || bucket.resetAt <= now) {
    aiAssistantBuckets.set(req.vendorMember.vendor_id, {
      count: 1,
      resetAt: now + AI_DRAFT_WINDOW_MS,
    });
  } else if (bucket.count >= AI_DRAFT_MAX_REQUESTS) {
    res.setHeader(
      "Retry-After",
      String(Math.ceil((bucket.resetAt - now) / 1000)),
    );
    res
      .status(429)
      .json({ code: "rate_limited", message: "Too many requests." });
    return;
  } else {
    bucket.count += 1;
  }
  return next();
}

const IMAGE_GENERATION_WINDOW_MS = 15 * 60 * 1000;
const IMAGE_GENERATION_MAX_REQUESTS = 20;
const imageGenerationBuckets = new Map<
  string,
  { count: number; resetAt: number }
>();
let nextImageGenerationPrune = 0;

async function rateLimitVendorImageGeneration(
  req: AiDraftMiddlewareRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // Disabled generation falls through so the route can return its own 503.
  if (!imageGenerationEnabled()) return next();
  try {
    req.vendorMember = await resolveVendorMembershipFromAuthContext(
      (req as unknown as AuthenticatedReq).auth_context,
      req.scope,
    );
  } catch (error) {
    return next(error);
  }

  const now = Date.now();
  if (now >= nextImageGenerationPrune) {
    for (const [id, bucket] of imageGenerationBuckets) {
      if (bucket.resetAt <= now) imageGenerationBuckets.delete(id);
    }
    nextImageGenerationPrune = now + IMAGE_GENERATION_WINDOW_MS;
  }
  const id = req.vendorMember.vendor_id;
  const bucket = imageGenerationBuckets.get(id);
  if (!bucket || bucket.resetAt <= now) {
    imageGenerationBuckets.set(id, {
      count: 1,
      resetAt: now + IMAGE_GENERATION_WINDOW_MS,
    });
  } else if (bucket.count >= IMAGE_GENERATION_MAX_REQUESTS) {
    res.setHeader(
      "Retry-After",
      String(Math.ceil((bucket.resetAt - now) / 1000)),
    );
    res.status(429).json({
      code: "rate_limited",
      message: "Забагато запитів на генерацію фото. Спробуйте пізніше.",
    });
    return;
  } else {
    bucket.count += 1;
  }
  return next();
}

const AI_DRAFT_MAX_FILE_BYTES = 8 * 1024 * 1024;
const AI_DRAFT_MAX_FILES = 3;
const AI_DRAFT_MAX_BODY_BYTES =
  AI_DRAFT_MAX_FILES * AI_DRAFT_MAX_FILE_BYTES + 128 * 1024;
let activeAiDraftUploads = 0;
const parseAiDraftPhotos = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: AI_DRAFT_MAX_FILE_BYTES + 1, // multer rejects at the limit, not only above it
    files: AI_DRAFT_MAX_FILES,
    fields: 5,
    fieldSize: 24 * 1024,
  },
}).array("files", AI_DRAFT_MAX_FILES);

function parseAiDraftMultipart(
  req: AiDraftMiddlewareRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (!req.vendorMember || !req.is("multipart/form-data")) return next();
  if (
    req.destroyed ||
    Number(req.headers["content-length"] ?? 0) > AI_DRAFT_MAX_BODY_BYTES
  ) {
    res
      .status(400)
      .json({ code: "validation", message: "Invalid photo upload." });
    return;
  }
  // Each in-flight multipart request can hold up to 24 MiB of uploaded data.
  if (activeAiDraftUploads >= 3) {
    res.setHeader("Retry-After", "5");
    res
      .status(429)
      .json({ code: "rate_limited", message: "Too many uploads." });
    return;
  }
  activeAiDraftUploads += 1;
  function release() {
    activeAiDraftUploads -= 1;
    res.off("finish", release);
    res.off("close", release);
  }
  res.once("finish", release);
  res.once("close", release);

  parseAiDraftPhotos(
    req as unknown as Parameters<typeof parseAiDraftPhotos>[0],
    res as unknown as Parameters<typeof parseAiDraftPhotos>[1],
    (error: unknown) => {
      if (!error) return next();
      res.status(400).json({
        code: "validation",
        message: "Upload up to three photos, each no larger than 8 MB.",
      });
    },
  );
}

export default defineMiddlewares({
  routes: [
    ...authHardeningRoutes,
    {
      matcher: "/public/artisan-applications",
      middlewares: [
        applyPublicIntakeCors,
        publicArtisanIntakeRateLimiter.middleware,
        (
          req: MedusaRequest,
          _res: MedusaResponse,
          next: MedusaNextFunction,
        ) => {
          if (req.body && typeof req.body === "object") {
            (req as unknown as { sanitizedLogBody: unknown }).sanitizedLogBody =
              sanitizeLogPayload(req.body as Record<string, unknown>);
          }
          next();
        },
      ],
    },
    {
      matcher: "/public/showcase/*",
      middlewares: [
        (
          _req: MedusaRequest,
          res: MedusaResponse,
          next: MedusaNextFunction,
        ) => {
          if (isShowcaseEnabled()) return next();
          res.status(404).json({ type: "not_found", message: "Not found." });
        },
        // Optional customer auth for inquiry creation stamping: with
        // `allowUnauthenticated: true` Medusa's authenticate never 401s —
        // missing/invalid/actorless tokens simply leave `auth_context`
        // empty and the request proceeds anonymously, while a valid
        // customer Bearer JWT populates it so creation can stamp
        // `customer_id`. (Verified against framework 2.18 authenticate:
        // getAuthContextFromJwtToken swallows verify errors to null.)
        authenticate("customer", ["session", "bearer"], {
          allowUnauthenticated: true,
        }),
        // Counts POST requests only, so browsing the showcase is not limited.
        showcaseInquiryRateLimiter.middleware,
      ],
    },
    {
      matcher: "/public/inquiry/*",
      bodyParser: { sizeLimit: "8kb" },
      middlewares: [
        (
          _req: MedusaRequest,
          res: MedusaResponse,
          next: MedusaNextFunction,
        ) => {
          if (isInquiryChatEnabled()) return next();
          res.status(404).json({ type: "not_found", message: "Not found." });
        },
        inquiryChatRateLimiter.middleware,
        inquiryChatReadRateLimiter.middleware,
        (
          req: MedusaRequest,
          _res: MedusaResponse,
          next: MedusaNextFunction,
        ) => {
          sanitizeInquiryLogBody(
            req as unknown as {
              body?: unknown;
              sanitizedLogBody?: unknown;
            },
          );
          next();
        },
      ],
    },
    {
      matcher: "/public/marketplace-assistant",
      methods: ["POST"],
      bodyParser: { sizeLimit: "8kb" },
      middlewares: [
        (
          req: MedusaRequest,
          _res: MedusaResponse,
          next: MedusaNextFunction,
        ) => {
          sanitizePublicAssistantLogBody(
            req as unknown as {
              body?: unknown;
              sanitizedLogBody?: unknown;
            },
          );
          next();
        },
        publicAssistantRateLimiter.middleware,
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
      matcher: "/vendor/marketplace/profile",
      methods: ["PATCH"],
      middlewares: [profileUpdateRateLimiter.middleware],
    },
    {
      matcher: "/vendor/marketplace/profile/photo",
      methods: ["POST"],
      bodyParser: false,
      middlewares: [listingMediaUploadRateLimiter.middleware],
    },
    {
      matcher: "/vendor/marketplace/profile/photo",
      methods: ["DELETE"],
      middlewares: [profileUpdateRateLimiter.middleware],
    },
    {
      // Runs after the vendor authentication above; the route itself parses
      // the multipart body once the listing checks have passed.
      matcher: "/vendor/marketplace/listings/:listing_id/media",
      methods: ["POST"],
      bodyParser: false,
      middlewares: [listingMediaUploadRateLimiter.middleware],
    },
    {
      matcher: "/vendor/marketplace/listings/:listing_id/media/generate/attach",
      methods: ["POST"],
      bodyParser: { sizeLimit: "12mb" },
      middlewares: [listingMediaUploadRateLimiter.middleware],
    },
    {
      matcher: "/vendor/marketplace/listings/:listing_id/media/generate",
      methods: ["POST"],
      bodyParser: { sizeLimit: "16kb" },
      middlewares: [rateLimitVendorImageGeneration],
    },
    {
      // Inherits the closed-beta and vendor auth guards above. Medusa's JSON
      // parser skips multipart; the authenticated upload middleware handles it.
      matcher: "/vendor/marketplace/ai/draft",
      methods: ["POST"],
      bodyParser: { sizeLimit: "64kb" },
      middlewares: [rateLimitVendorAiDraft, parseAiDraftMultipart],
    },
    {
      matcher: "/vendor/marketplace/ai/assistant",
      methods: ["POST"],
      bodyParser: { sizeLimit: "64kb" },
      middlewares: [rateLimitVendorAiAssistant],
    },
    {
      matcher: "/vendor/marketplace/ai/insights",
      bodyParser: { sizeLimit: "16kb" },
    },
    {
      matcher: "/auth/vendor/emailpass/register",
      methods: ["POST"],
      middlewares: [
        assertArtisanCabinetAccessMiddleware,
        vendorAuthRegistrationRateLimiter.middleware,
        enforceVendorRegistrationInviteCode,
        enforceVendorRegistrationPasswordPolicy,
      ],
    },
    {
      matcher: "/auth/vendor/emailpass/*",
      middlewares: [assertArtisanCabinetAccessMiddleware],
    },
    {
      matcher: "/auth/vendor/emailpass",
      methods: ["POST"],
      middlewares: [
        assertArtisanCabinetAccessMiddleware,
        rateLimitVendorAuthLogin,
      ],
    },
    {
      matcher: "/admin/marketplace/*",
      middlewares: [
        authenticate("user", ["session", "bearer"], {
          allowUnregistered: false,
        }),
        (
          req: MedusaRequest,
          _res: MedusaResponse,
          next: MedusaNextFunction,
        ) => {
          assertAdminMarketplaceAccess(req);
          if (req.body && typeof req.body === "object") {
            const rawUrl = req.originalUrl || req.path || req.url || "";
            const cleanPath = rawUrl.split("?")[0]?.replace(/\/+$/, "") ?? "";
            if (cleanPath.startsWith("/admin/marketplace/listing-reviews")) {
              (
                req as unknown as { sanitizedLogBody: unknown }
              ).sanitizedLogBody = redactInquiryLogBody(
                req.body as Record<string, unknown>,
              );
            } else {
              (
                req as unknown as { sanitizedLogBody: unknown }
              ).sanitizedLogBody = sanitizeLogPayload(
                req.body as Record<string, unknown>,
              );
            }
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
        (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
          // Customer inquiries are production routes (flag-gated below,
          // customer JWT already enforced above); every other
          // /store/customer/* route stays dev/test-only. The synthetic
          // orders/review routes keep their designed 503
          // capability_unavailable surface: evaluated here, ahead of the
          // local-mode assert, because wildcard middleware runs before
          // the handlers and the assert would otherwise mask the 503
          // as a 400. Both predicates imply a local runtime, so passing
          // them already implies the assert would pass.
          const syntheticRoute = syntheticCustomerRoute(req);
          if (isCustomerInquiriesRoute(req)) {
            if (!isInquiryChatEnabled()) {
              return res
                .status(404)
                .json({ type: "not_found", message: "Not found." });
            }
          } else if (syntheticRoute === "order_line_review") {
            if (!isSyntheticReviewsAllowed()) {
              return res.status(503).json({
                type: "capability_unavailable",
                message: "Надсилання відгуків недоступне в цьому режимі.",
              });
            }
          } else if (syntheticRoute) {
            if (!isSyntheticDataAllowed()) {
              return res.status(503).json({
                type: "capability_unavailable",
                message:
                  syntheticRoute === "orders_create"
                    ? "Створення замовлень недоступне в цьому режимі."
                    : syntheticRoute === "order_detail"
                      ? "Деталі замовлення недоступні в цьому режимі."
                      : "Історія замовлень недоступна в цьому режимі.",
              });
            }
          } else {
            assertMarketplaceCoreLocalMode();
          }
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
        (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
          // NOTE: this runs *after* Medusa core's publishable-key middleware
          // (registered on `/store` before custom routes), which already
          // validated the header against the migrated synthetic `api_key`
          // row (see SYNTHETIC_PUBLISHABLE_KEY above). Stamping the request
          // here only informs our own/custom handlers; it cannot and does
          // not bypass the core gate.
          (
            req as unknown as { publishableKey: Record<string, unknown> }
          ).publishableKey = {
            id: SYNTHETIC_PUBLISHABLE_KEY,
            sales_channel_ids: [],
          };
          const publishableReq = req as unknown as {
            publishable_key_context?: Record<string, unknown>;
          };
          publishableReq.publishable_key_context ??= {
            key: SYNTHETIC_PUBLISHABLE_KEY,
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

          const isNativeCustomerRoute = isAllowedNativeCustomerStoreRoute(req);

          const isCustomerInquiryRoute = isCustomerInquiriesRoute(req);

          if (isArtisanApplicationPost) {
            return publicArtisanIntakeRateLimiter.middleware(req, res, next);
          }

          if (
            isCatalogGet ||
            isCustomerOrderOrReviewRoute ||
            isCustomerInquiryRoute ||
            isPublicProductReviewsGet ||
            isNativeCustomerRoute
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
