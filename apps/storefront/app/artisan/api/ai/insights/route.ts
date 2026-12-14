import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  fetchCommerce,
  readBodyWithLimit,
  rejectCrossSiteRequest,
  resolveAuthorizedUpstream,
  safeParseJson,
  sanitizeUpstreamErrorResponse,
} from "@/lib/artisan-bff";
import { artisanAiInsightsResponseSchema } from "@/schema/artisan-cabinet";

const MAX_JSON_BYTES = 4 * 1024;
const GET_TIMEOUT_MS = 30_000;
const GENERATE_TIMEOUT_MS = 120_000;
const UPSTREAM_PATH = "/vendor/marketplace/ai/insights";

const generateRequestSchema = z.object({ consent: z.literal(true) }).strict();

function invalidInputResponse(): NextResponse {
  return NextResponse.json(
    { code: "validation", message: "Invalid insights input." },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  );
}

function invalidUpstreamResponse(): NextResponse {
  return NextResponse.json(
    { code: "server", message: "Invalid upstream response." },
    { status: 502, headers: { "Cache-Control": "no-store" } },
  );
}

function insightsResponse(
  data: z.infer<typeof artisanAiInsightsResponseSchema>,
) {
  return NextResponse.json(data, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}

async function parseUpstreamInsights(
  upstreamRes: Response,
): Promise<NextResponse> {
  const data = await safeParseJson<unknown>(upstreamRes);
  const parsed = artisanAiInsightsResponseSchema.safeParse(data);
  if (!parsed.success) return invalidUpstreamResponse();
  return insightsResponse(parsed.data);
}

function rateLimitedResponse(
  code: string,
  upstreamRes: Response,
): NextResponse {
  const response = NextResponse.json(
    { code, message: "Too many requests." },
    { status: 429, headers: { "Cache-Control": "no-store" } },
  );
  const retryAfter = upstreamRes.headers.get("retry-after");
  if (retryAfter && /^\d+$/.test(retryAfter)) {
    response.headers.set("Retry-After", retryAfter);
  }
  return response;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const upstream = resolveAuthorizedUpstream(request);
  if (upstream instanceof NextResponse) return upstream;

  const upstreamRes = await fetchCommerce(
    `${upstream.backend}${UPSTREAM_PATH}`,
    { method: "GET", headers: upstream.headers },
    GET_TIMEOUT_MS,
  );

  // fetchCommerce swallows errors, so a null result here is the upstream
  // timing out (or being unreachable) within the GET window.
  if (!upstreamRes) return sanitizeUpstreamErrorResponse(504);

  if (!upstreamRes.ok) {
    void upstreamRes.body?.cancel().catch(() => undefined);
    return sanitizeUpstreamErrorResponse(upstreamRes.status);
  }

  return parseUpstreamInsights(upstreamRes);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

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
    `${upstream.backend}${UPSTREAM_PATH}`,
    {
      method: "POST",
      headers: { ...upstream.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ consent: true }),
    },
    GENERATE_TIMEOUT_MS,
  );

  // fetchCommerce swallows errors, so a null result here is the upstream
  // timing out (or being unreachable) within the generation window.
  if (!upstreamRes) return sanitizeUpstreamErrorResponse(504);

  if (!upstreamRes.ok) {
    if (upstreamRes.status === 429) {
      const data = await safeParseJson<{ code?: unknown }>(upstreamRes);
      const code =
        data?.code === "ai_insight_limit" || data?.code === "rate_limited"
          ? data.code
          : "rate_limited";
      return rateLimitedResponse(code, upstreamRes);
    }
    void upstreamRes.body?.cancel().catch(() => undefined);
    return sanitizeUpstreamErrorResponse(upstreamRes.status);
  }

  return parseUpstreamInsights(upstreamRes);
}
