import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  fetchCommerce,
  isValidResourceId,
  notFoundResponse,
  readBodyWithLimit,
  rejectCrossSiteRequest,
  resolveAuthorizedUpstream,
  safeParseJson,
  sanitizeUpstreamErrorResponse,
} from "@/lib/artisan-bff";
import { artisanGeneratedImagePreviewSchema } from "@/schema/artisan-cabinet";

const MAX_JSON_BYTES = 16 * 1024;
// FLUX generation upstream can take far longer than a regular request.
const UPSTREAM_TIMEOUT_MS = 60_000;

const generateRequestSchema = z
  .object({
    consent: z.literal(true),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

type RouteContext = {
  params: Promise<{ id: string }>;
};

function invalidInputResponse(): NextResponse {
  return NextResponse.json(
    { code: "validation", message: "Invalid image generation input." },
    { status: 400 },
  );
}

function invalidUpstreamResponse(): NextResponse {
  return NextResponse.json(
    { code: "server", message: "Invalid upstream response." },
    { status: 502 },
  );
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  const { id } = await context.params;
  if (!isValidResourceId(id)) return notFoundResponse();

  const upstream = resolveAuthorizedUpstream(request);
  if (upstream instanceof NextResponse) return upstream;

  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") return invalidInputResponse();
  if (Number(request.headers.get("content-length")) > MAX_JSON_BYTES) {
    return invalidInputResponse();
  }

  const body = await readBodyWithLimit(request, MAX_JSON_BYTES);
  if (body === "too_large" || body === "unreadable") {
    return invalidInputResponse();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await body.text()) as unknown;
  } catch {
    return invalidInputResponse();
  }
  const input = generateRequestSchema.safeParse(parsed);
  if (!input.success) return invalidInputResponse();

  const upstreamRes = await fetchCommerce(
    `${upstream.backend}/vendor/marketplace/listings/${encodeURIComponent(id)}/media/generate`,
    {
      method: "POST",
      headers: { ...upstream.headers, "Content-Type": "application/json" },
      body: JSON.stringify(
        input.data.note
          ? { consent: true, note: input.data.note }
          : { consent: true },
      ),
    },
    UPSTREAM_TIMEOUT_MS,
  );

  // fetchCommerce swallows errors, so a null result here is the upstream
  // timing out (or being unreachable) within the generation window.
  if (!upstreamRes) return sanitizeUpstreamErrorResponse(504);

  if (!upstreamRes.ok) {
    const status = upstreamRes.status;
    if (status === 429) {
      const data = await safeParseJson<unknown>(upstreamRes);
      let resetAt: string | undefined;
      let retryAfterSeconds: number | undefined;
      let vendorDailyLimit: number | undefined;
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const record = data as Record<string, unknown>;
        const rawResetAt = record["reset_at"];
        if (
          typeof rawResetAt === "string" &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(rawResetAt)
        ) {
          resetAt = rawResetAt;
        }
        const rawRetryAfterSeconds = record["retry_after_seconds"];
        if (
          typeof rawRetryAfterSeconds === "number" &&
          Number.isInteger(rawRetryAfterSeconds) &&
          rawRetryAfterSeconds >= 1 &&
          rawRetryAfterSeconds <= 86_400
        ) {
          retryAfterSeconds = rawRetryAfterSeconds;
        }
        const rawVendorDailyLimit = record["vendor_daily_limit"];
        if (
          typeof rawVendorDailyLimit === "number" &&
          Number.isInteger(rawVendorDailyLimit) &&
          rawVendorDailyLimit >= 1 &&
          rawVendorDailyLimit <= 500
        ) {
          vendorDailyLimit = rawVendorDailyLimit;
        }
      }
      const retryAfterHeader = upstreamRes.headers.get("retry-after");
      if (
        retryAfterSeconds === undefined &&
        retryAfterHeader &&
        /^\d+$/.test(retryAfterHeader)
      ) {
        retryAfterSeconds = Math.min(
          86_400,
          Math.max(1, Number.parseInt(retryAfterHeader, 10)),
        );
      }
      const response = NextResponse.json(
        {
          code: "rate_limited",
          message: "Too many requests.",
          ...(resetAt ? { reset_at: resetAt } : {}),
          ...(retryAfterSeconds
            ? { retry_after_seconds: retryAfterSeconds }
            : {}),
          ...(vendorDailyLimit ? { vendor_daily_limit: vendorDailyLimit } : {}),
        },
        { status: 429 },
      );
      if (retryAfterSeconds) {
        response.headers.set("Retry-After", String(retryAfterSeconds));
      }
      return response;
    }
    void upstreamRes.body?.cancel().catch(() => undefined);
    return sanitizeUpstreamErrorResponse(status);
  }

  const data = await safeParseJson<unknown>(upstreamRes);
  const preview = artisanGeneratedImagePreviewSchema.safeParse(data);
  if (!preview.success) return invalidUpstreamResponse();

  return NextResponse.json(preview.data, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
