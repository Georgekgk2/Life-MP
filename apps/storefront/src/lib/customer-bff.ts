import { NextResponse, type NextRequest } from "next/server";
import type { z } from "zod";

import {
  buildForwardedIpHeaders,
  fetchCommerce,
  getCommerceBackendUrl,
  rejectCrossSiteRequest,
  safeParseJson,
} from "@/lib/artisan-bff";
import {
  customerDtoSchema,
  customerResponseSchema,
  type CustomerDtoParsed,
} from "@/schema/customer-account";

export const CUSTOMER_SESSION_COOKIE = "life_customer_session";

// Path "/" (not "/account") so the session cookie also reaches the
// creation BFF under /showcase/api (and /inquiry/api), which optionally
// forwards the identity to Commerce when an inquiry is created. The cookie
// stays httpOnly/lax with the same 10h lifetime; only its scope widens.
const CUSTOMER_COOKIE_PATH = "/";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 10; // 10 hours
// The token is echoed into an Authorization header, so control characters and
// other surprises in a forged cookie must never reach the upstream request.
const TOKEN_REGEX = /^[A-Za-z0-9._~+/=-]{1,3500}$/;

const CUSTOMER_ERRORS = {
  validation: { status: 400, message: "Validation failed." },
  unauthorized: { status: 401, message: "Authentication required." },
  invalid_token: { status: 401, message: "Reset link is invalid or expired." },
  forbidden: { status: 403, message: "Access denied." },
  cross_site: { status: 403, message: "Cross-site request rejected." },
  not_found: { status: 404, message: "Resource not found." },
  conflict: { status: 409, message: "Resource conflict." },
  inquiry_closed: { status: 409, message: "Inquiry is closed." },
  rate_limited: { status: 429, message: "Too many requests." },
  server: { status: 502, message: "Upstream request failed." },
  service_unavailable: {
    status: 503,
    message: "Commerce backend is temporarily unavailable.",
  },
  unavailable: {
    status: 503,
    message: "Commerce backend is temporarily unavailable.",
  },
} as const;

export type CustomerErrorCode = keyof typeof CUSTOMER_ERRORS;

/**
 * Token of Commerce's contained synthetic publishable key. Medusa core
 * validates the `x-publishable-api-key` header against its `api_key` table
 * before any custom Commerce middleware runs, so omitting the header (the
 * previous behaviour when the env var was unset) makes every native
 * `/store/customers*` request fail with 400. Commerce seeds this exact
 * token as a publishable `api_key` with no sales-channel links
 * (marketplace migration `Migration20261215130000`); publishable keys are
 * public by design in Medusa, and this synthetic one carries no privileges
 * beyond passing core's gate — customer JWT checks still apply upstream.
 * Keep in sync with `SYNTHETIC_PUBLISHABLE_KEY` in
 * `apps/commerce/src/api/middlewares.ts`.
 */
export const SYNTHETIC_PUBLISHABLE_KEY = "pk_synthetic_catalog";

/**
 * Server env only — deliberately no NEXT_PUBLIC fallback. This helper runs
 * exclusively in the customer BFF (server-side upstream fetches), so a
 * browser-exposed key must never be picked up here. A configured
 * MEDUSA_PUBLISHABLE_KEY wins; otherwise the contained synthetic token is
 * sent so the native customer routes pass Commerce's publishable-key gate
 * without any real key in the storefront environment.
 */
export function getPublishableKey(): string {
  const configured = (process.env["MEDUSA_PUBLISHABLE_KEY"] || "").trim();
  return configured || SYNTHETIC_PUBLISHABLE_KEY;
}

export function customerJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * A 401 always drops the session cookie — except `invalid_token`, which is
 * about an emailed reset link and must not clear an existing session.
 */
export function customerError(code: CustomerErrorCode): NextResponse {
  const { status, message } = CUSTOMER_ERRORS[code];
  const res = customerJson({ code, message }, status);
  if (code === "unauthorized") {
    clearCustomerSessionCookie(res);
  }
  return res;
}

export function backendUnavailableResponse(): NextResponse {
  return customerError("service_unavailable");
}

export function unauthorizedResponse(): NextResponse {
  return customerError("unauthorized");
}

export function invalidTokenResponse(): NextResponse {
  return customerError("invalid_token");
}

export function setCustomerSessionCookie(
  res: NextResponse,
  token: string,
): void {
  res.cookies.set(CUSTOMER_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    path: CUSTOMER_COOKIE_PATH,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearCustomerSessionCookie(res: NextResponse): void {
  const secure = process.env["NODE_ENV"] === "production" ? "; Secure" : "";
  res.cookies.set(CUSTOMER_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    path: CUSTOMER_COOKIE_PATH,
    maxAge: 0,
  });
  // Legacy Phase-1 cookies were scoped to Path=/account; browsers key
  // cookies by (name, path), so clearing only the new Path=/ entry would
  // leave a pre-upgrade session alive after logout until its 10h expiry.
  // Appended raw: a second cookies.set with the same name collapses into
  // the first entry in this Next version and would drop this header.
  res.headers.append(
    "Set-Cookie",
    `${CUSTOMER_SESSION_COOKIE}=; Path=/account; Max-Age=0; HttpOnly; SameSite=lax${secure}`,
  );
}

export function isCustomerToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_REGEX.test(value);
}

export function upstreamErrorCode(status: number): CustomerErrorCode {
  switch (status) {
    case 400:
    case 422:
      return "validation";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 429:
      return "rate_limited";
    case 503:
      return "service_unavailable";
    default:
      return "server";
  }
}

/** Sanitized upstream error. A 401 clears the session (via customerError). */
export function sanitizeUpstreamErrorResponse(status: number): NextResponse {
  return customerError(upstreamErrorCode(status));
}

export function invalidUpstreamResponse(): NextResponse {
  return customerError("server");
}

/** CSRF guard for mutating routes; mirrors artisan-bff's cross-site check. */
export function rejectCustomerCrossSiteRequest(
  request: Request,
): NextResponse | null {
  const rejected = rejectCrossSiteRequest(request);
  if (!rejected) {
    return null;
  }
  return customerError("cross_site");
}

export async function readCustomerBody<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
): Promise<z.infer<Schema> | null> {
  const parsed = schema.safeParse(await safeParseJson<unknown>(request));
  return parsed.success ? parsed.data : null;
}

/** Pick only the known customer fields so upstream extras never leak. */
export function toCustomerDto(input: CustomerDtoParsed): CustomerDtoParsed {
  return {
    id: input.id,
    email: input.email,
    first_name: input.first_name ?? null,
    last_name: input.last_name ?? null,
    phone: input.phone ?? null,
    company_name: input.company_name ?? null,
  };
}

export function parseCustomerResponse(data: unknown): CustomerDtoParsed | null {
  const parsed = customerResponseSchema.safeParse(data);
  return parsed.success ? toCustomerDto(parsed.data.customer) : null;
}

export function parseCustomerDto(data: unknown): CustomerDtoParsed | null {
  const parsed = customerDtoSchema.safeParse(data);
  return parsed.success ? toCustomerDto(parsed.data) : null;
}

/**
 * Server-side upstream fetch. The publishable key is injected only for
 * `/store/*` paths and never reaches the browser; the JWT only travels in
 * the Authorization header to Medusa.
 */
export async function fetchCustomerUpstream(
  request: Request,
  path: string,
  init: {
    method: "GET" | "POST" | "DELETE";
    token?: string;
    body?: unknown;
  },
): Promise<Response | null> {
  const backend = getCommerceBackendUrl();
  if (!backend) {
    return null;
  }
  const publishableKey = path.startsWith("/store/") ? getPublishableKey() : "";
  const hasBody = init.body !== undefined;
  return fetchCommerce(`${backend}${path}`, {
    method: init.method,
    redirect: "manual",
    headers: {
      ...buildForwardedIpHeaders(request),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(publishableKey ? { "x-publishable-api-key": publishableKey } : {}),
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(init.body) } : {}),
  });
}

export type CustomerSession = {
  backend: string;
  token: string;
};

/**
 * Resolves the customer session cookie. A missing/invalid token is a 401
 * (which clears any forged cookie); a missing backend config is a 503.
 */
export function resolveCustomerSession(
  request: NextRequest,
): CustomerSession | NextResponse {
  const token = request.cookies.get(CUSTOMER_SESSION_COOKIE)?.value;
  if (!isCustomerToken(token)) {
    return unauthorizedResponse();
  }
  const backend = getCommerceBackendUrl();
  if (!backend) {
    return backendUnavailableResponse();
  }
  return { backend, token };
}

/** GET /store/customers/me with the given token; sanitized customer or error. */
export async function fetchCustomerMeWithToken(
  request: Request,
  token: string,
  options: { clearOnUnauthorized?: boolean } = {},
): Promise<CustomerDtoParsed | NextResponse> {
  const upstream = await fetchCustomerUpstream(request, "/store/customers/me", {
    method: "GET",
    token,
  });
  if (!upstream) {
    return backendUnavailableResponse();
  }
  if (!upstream.ok) {
    if (upstream.status === 401 && !options.clearOnUnauthorized) {
      // Login/register verification: never touch the session cookie here.
      return customerJson(
        { code: "unauthorized", message: "Authentication required." },
        401,
      );
    }
    return sanitizeUpstreamErrorResponse(upstream.status);
  }
  const customer = parseCustomerResponse(
    await safeParseJson<unknown>(upstream),
  );
  return customer ?? invalidUpstreamResponse();
}

export { buildForwardedIpHeaders, safeParseJson };
