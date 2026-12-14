import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  backendUnavailableResponse,
  buildForwardedIpHeaders,
  fetchCommerce,
  getCommerceBackendUrl,
  notFoundResponse,
  readBodyWithLimit,
  rejectCrossSiteRequest,
  safeParseJson,
} from "@/lib/artisan-bff";
import {
  buyerInquiryThreadSchema,
  buyerOwnReviewSchema,
  inquiryMessageSchema,
  inquiryStatusSchema,
} from "@/schema/inquiry-chat";

/**
 * Server-only BFF helpers for the buyer side of the inquiry chat.
 *
 * The buyer's long-lived thread token never travels back to browser JS in a
 * JSON body: exchanging the fragment token from the e-mail link stores it in
 * an httpOnly cookie scoped to `/inquiry`, and every later call forwards the
 * cookie value to Commerce in a dedicated header instead.
 */
export const LIFE_BUYER_THREAD_COOKIE = "life_buyer_thread";
export const BUYER_THREAD_COOKIE_PATH = "/inquiry";
export const BUYER_THREAD_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 1 year

const EXCHANGE_MAX_BODY_BYTES = 4 * 1024;
const MESSAGE_MAX_BODY_BYTES = 8 * 1024;
const REVIEW_MAX_BODY_BYTES = 4 * 1024;
// The token is echoed into an upstream header, so control characters or
// whitespace from a forged cookie must never reach that header.
const BUYER_THREAD_TOKEN_REGEX = /^[!-~]{20,128}$/;
const ISO_DATE_REGEX =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

export const buyerInquiryExchangeSchema = z
  .object({
    token: z.string().trim().min(20).max(128),
  })
  .strict();

export const buyerInquiryMessageSchema = z
  .object({
    body: z.string().trim().min(1).max(2000),
  })
  .strict();

export const buyerInquiryReviewSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    body: z.string().trim().min(3).max(1000),
    display_name: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const SERVICE_REVIEW_CONFLICT_CODES = [
  "inquiry_not_completed",
  "review_window_closed",
  "service_only",
  "review_exists",
  "self_review_forbidden",
] as const;

export type ServiceReviewConflictCode =
  (typeof SERVICE_REVIEW_CONFLICT_CODES)[number];

const buyerReviewCreatedResponseSchema = z.object({
  review: buyerOwnReviewSchema,
});

const buyerThreadEnvelopeSchema = z.object({
  thread: buyerInquiryThreadSchema,
});

const buyerMessageResponseSchema = z.object({
  message: inquiryMessageSchema,
  thread_status: inquiryStatusSchema,
});

const buyerMessageStatusResponseSchema = z.object({
  message: inquiryMessageSchema,
  status: inquiryStatusSchema,
});

/** Read at request time so one immutable image can be switched on and off. */
export function isInquiryChatEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env["INQUIRY_CHAT_ENABLED"] === "true";
}

/**
 * Verified-contact service reviews ride on top of the inquiry dialogue, so
 * they require both flags. Read at request time like the chat gate above.
 */
export function isServiceReviewsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env["SERVICE_REVIEWS_ENABLED"] === "true" && isInquiryChatEnabled(env);
}

export function inquiryJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * Sanitized upstream errors: the browser only ever sees our fixed codes, so a
 * Commerce error body (which may echo request data) can never leak through.
 */
export function inquiryErrorResponse(status: number): NextResponse {
  switch (status) {
    case 400:
    case 422:
      return inquiryJson(
        { code: "validation", message: "Validation failed." },
        status,
      );
    case 401:
      return inquiryJson(
        { code: "unauthorized", message: "Authentication required." },
        401,
      );
    case 403:
      return inquiryJson({ code: "forbidden", message: "Access denied." }, 403);
    case 404:
      return inquiryJson(
        { code: "not_found", message: "Resource not found." },
        404,
      );
    case 409:
      return inquiryJson(
        { code: "conflict", message: "Resource conflict." },
        409,
      );
    case 413:
      return inquiryJson(
        { code: "payload_too_large", message: "Payload is too large." },
        413,
      );
    case 429:
      return inquiryJson(
        { code: "rate_limited", message: "Too many requests." },
        429,
      );
    case 503:
      return inquiryJson(
        {
          code: "service_unavailable",
          message: "Commerce backend is temporarily unavailable.",
        },
        503,
      );
    case 504:
      return inquiryJson(
        { code: "gateway_timeout", message: "Upstream request timed out." },
        504,
      );
    default:
      return inquiryJson(
        { code: "server", message: "Upstream request failed." },
        502,
      );
  }
}

function disabledResponse(): NextResponse {
  const res = notFoundResponse();
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export function setBuyerThreadCookie(res: NextResponse, token: string): void {
  res.cookies.set(LIFE_BUYER_THREAD_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    path: BUYER_THREAD_COOKIE_PATH,
    maxAge: BUYER_THREAD_COOKIE_MAX_AGE_SECONDS,
  });
}

export function getBuyerThreadToken(request: NextRequest): string | undefined {
  const token = request.cookies.get(LIFE_BUYER_THREAD_COOKIE)?.value;
  return token && BUYER_THREAD_TOKEN_REGEX.test(token) ? token : undefined;
}

export function isValidIsoDateTime(value: string): boolean {
  return ISO_DATE_REGEX.test(value) && Number.isFinite(Date.parse(value));
}

/** Only a valid `since` ISO date and a `limit` within 1..50 are forwarded. */
export function buildBuyerThreadQuery(request: NextRequest): URLSearchParams {
  const query = new URLSearchParams();
  const since = request.nextUrl.searchParams.get("since");
  if (since && isValidIsoDateTime(since)) {
    query.set("since", since);
  }
  const limit = request.nextUrl.searchParams.get("limit");
  if (limit && /^\d+$/.test(limit)) {
    const parsed = Number.parseInt(limit, 10);
    if (parsed >= 1 && parsed <= 50) {
      query.set("limit", String(parsed));
    }
  }
  return query;
}

async function readBoundedJson<Schema extends z.ZodType>(
  request: NextRequest,
  maxBytes: number,
  schema: Schema,
): Promise<z.infer<Schema> | NextResponse> {
  const body = await readBodyWithLimit(request, maxBytes);
  if (body === "too_large") {
    return inquiryErrorResponse(413);
  }
  if (body === "unreadable") {
    return inquiryErrorResponse(400);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await body.text()) as unknown;
  } catch {
    return inquiryErrorResponse(400);
  }
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : inquiryErrorResponse(400);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Commerce's message serializer may omit `inquiry_id` even though the shared
 * schema requires it. Fill it from the parent thread when known so a valid
 * stored message is never mistaken for a malformed upstream response.
 */
function withMessageInquiryId(message: unknown, inquiryId: string): unknown {
  if (!isRecord(message)) {
    return message;
  }
  return typeof message["inquiry_id"] === "string" && message["inquiry_id"]
    ? message
    : { ...message, inquiry_id: inquiryId };
}

function withThreadMessageInquiryIds(data: unknown): unknown {
  if (!isRecord(data) || !isRecord(data["thread"])) {
    return data;
  }
  const thread = data["thread"];
  const threadId = thread["id"];
  if (typeof threadId !== "string" || !Array.isArray(thread["messages"])) {
    return data;
  }
  return {
    ...data,
    thread: {
      ...thread,
      messages: thread["messages"].map((message) =>
        withMessageInquiryId(message, threadId),
      ),
    },
  };
}

function withSingleMessageInquiryId(data: unknown, inquiryId: string): unknown {
  if (!isRecord(data) || !("message" in data)) {
    return data;
  }
  return { ...data, message: withMessageInquiryId(data["message"], inquiryId) };
}

/**
 * POST /inquiry/api/exchange — swaps the fragment token from the e-mail link
 * for an httpOnly cookie. The raw token is only ever sent to Commerce and
 * stored in the httpOnly Set-Cookie header; it is never echoed in the body.
 */
export async function handleBuyerInquiryExchange(
  request: NextRequest,
): Promise<NextResponse> {
  if (!isInquiryChatEnabled()) {
    return disabledResponse();
  }
  const crossSite = rejectCrossSiteRequest(request);
  if (crossSite) {
    return crossSite;
  }

  const parsedBody = await readBoundedJson(
    request,
    EXCHANGE_MAX_BODY_BYTES,
    buyerInquiryExchangeSchema,
  );
  if (parsedBody instanceof NextResponse) {
    return parsedBody;
  }

  const backend = getCommerceBackendUrl();
  if (!backend) {
    return backendUnavailableResponse();
  }

  const upstream = await fetchCommerce(`${backend}/public/inquiry/exchange`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildForwardedIpHeaders(request),
    },
    body: JSON.stringify({ token: parsedBody.token }),
  });
  if (!upstream) {
    return inquiryErrorResponse(503);
  }
  if (!upstream.ok) {
    return inquiryErrorResponse(upstream.status);
  }

  const parsed = buyerThreadEnvelopeSchema.safeParse(
    withThreadMessageInquiryIds(await safeParseJson<unknown>(upstream)),
  );
  if (!parsed.success) {
    return inquiryErrorResponse(502);
  }

  const res = inquiryJson({ thread: parsed.data.thread }, 200);
  setBuyerThreadCookie(res, parsedBody.token);
  return res;
}

/** GET /inquiry/api/thread — reads the dialogue via the httpOnly cookie. */
export async function handleBuyerInquiryThread(
  request: NextRequest,
): Promise<NextResponse> {
  if (!isInquiryChatEnabled()) {
    return disabledResponse();
  }
  const token = getBuyerThreadToken(request);
  if (!token) {
    return disabledResponse();
  }

  const backend = getCommerceBackendUrl();
  if (!backend) {
    return inquiryErrorResponse(503);
  }

  const query = buildBuyerThreadQuery(request);
  const suffix = query.toString() ? `?${query.toString()}` : "";

  const upstream = await fetchCommerce(
    `${backend}/public/inquiry/thread${suffix}`,
    {
      method: "GET",
      headers: {
        "X-Buyer-Thread-Token": token,
        ...buildForwardedIpHeaders(request),
      },
    },
  );
  if (!upstream) {
    return inquiryErrorResponse(503);
  }
  if (!upstream.ok) {
    return inquiryErrorResponse(upstream.status);
  }

  const parsed = buyerThreadEnvelopeSchema.safeParse(
    withThreadMessageInquiryIds(await safeParseJson<unknown>(upstream)),
  );
  if (!parsed.success) {
    return inquiryErrorResponse(502);
  }

  return inquiryJson({ thread: parsed.data.thread }, 200);
}

/** POST /inquiry/api/thread — sends a buyer message in the dialogue. */
export async function handleBuyerInquiryThreadMessage(
  request: NextRequest,
): Promise<NextResponse> {
  if (!isInquiryChatEnabled()) {
    return disabledResponse();
  }
  const crossSite = rejectCrossSiteRequest(request);
  if (crossSite) {
    return crossSite;
  }
  const token = getBuyerThreadToken(request);
  if (!token) {
    return disabledResponse();
  }

  const parsedBody = await readBoundedJson(
    request,
    MESSAGE_MAX_BODY_BYTES,
    buyerInquiryMessageSchema,
  );
  if (parsedBody instanceof NextResponse) {
    return parsedBody;
  }

  const backend = getCommerceBackendUrl();
  if (!backend) {
    return inquiryErrorResponse(503);
  }

  const upstream = await fetchCommerce(
    `${backend}/public/inquiry/thread/messages`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Buyer-Thread-Token": token,
        ...buildForwardedIpHeaders(request),
      },
      body: JSON.stringify({ body: parsedBody.body }),
    },
  );
  if (!upstream) {
    return inquiryErrorResponse(503);
  }
  if (!upstream.ok) {
    return inquiryErrorResponse(upstream.status);
  }

  // The single-message response carries no parent inquiry id, so the fallback
  // is empty when Commerce omits the field (the message itself is still valid).
  const data = withSingleMessageInquiryId(
    await safeParseJson<unknown>(upstream),
    "",
  );
  const parsed = buyerMessageResponseSchema.safeParse(data);
  if (parsed.success) {
    return inquiryJson(
      {
        message: parsed.data.message,
        thread_status: parsed.data.thread_status,
      },
      201,
    );
  }
  const parsedWithStatus = buyerMessageStatusResponseSchema.safeParse(data);
  if (parsedWithStatus.success) {
    return inquiryJson(
      {
        message: parsedWithStatus.data.message,
        thread_status: parsedWithStatus.data.status,
      },
      201,
    );
  }
  return inquiryErrorResponse(502);
}

/**
 * Reads an allowlisted conflict code out of an upstream 409 body. Anything
 * else (unknown code, raw upstream message, malformed JSON) collapses to the
 * generic conflict response so raw upstream text can never leak through.
 */
function extractServiceReviewConflictCode(
  data: unknown,
): ServiceReviewConflictCode | null {
  if (!isRecord(data)) {
    return null;
  }
  const code = data["code"];
  return typeof code === "string" &&
    (SERVICE_REVIEW_CONFLICT_CODES as readonly string[]).includes(code)
    ? (code as ServiceReviewConflictCode)
    : null;
}

/**
 * POST /inquiry/api/review — submits the buyer's verified-contact service
 * review. The thread token stays in the httpOnly cookie and is forwarded to
 * Commerce only in the dedicated header; the review body is re-validated
 * here so oversized or malformed payloads never reach upstream.
 */
export async function handleBuyerInquiryReview(
  request: NextRequest,
): Promise<NextResponse> {
  if (!isServiceReviewsEnabled()) {
    return disabledResponse();
  }
  const crossSite = rejectCrossSiteRequest(request);
  if (crossSite) {
    return crossSite;
  }
  const token = getBuyerThreadToken(request);
  if (!token) {
    return disabledResponse();
  }

  const parsedBody = await readBoundedJson(
    request,
    REVIEW_MAX_BODY_BYTES,
    buyerInquiryReviewSchema,
  );
  if (parsedBody instanceof NextResponse) {
    return parsedBody;
  }

  const backend = getCommerceBackendUrl();
  if (!backend) {
    return inquiryErrorResponse(503);
  }

  const upstream = await fetchCommerce(
    `${backend}/public/inquiry/thread/review`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Buyer-Thread-Token": token,
        ...buildForwardedIpHeaders(request),
      },
      body: JSON.stringify(parsedBody),
    },
  );
  if (!upstream) {
    return inquiryErrorResponse(503);
  }
  if (!upstream.ok) {
    if (upstream.status === 409) {
      const conflictCode = extractServiceReviewConflictCode(
        await safeParseJson<unknown>(upstream),
      );
      if (conflictCode) {
        return inquiryJson({ code: conflictCode }, 409);
      }
    }
    return inquiryErrorResponse(upstream.status);
  }

  const parsed = buyerReviewCreatedResponseSchema.safeParse(
    await safeParseJson<unknown>(upstream),
  );
  if (!parsed.success) {
    return inquiryErrorResponse(502);
  }

  return inquiryJson({ review: parsed.data.review }, 201);
}
