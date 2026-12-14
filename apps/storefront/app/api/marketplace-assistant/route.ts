import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  buildForwardedIpHeaders,
  fetchCommerce,
  getCommerceBackendUrl,
  readBodyWithLimit,
  rejectCrossSiteRequest,
  safeParseJson,
} from "@/lib/artisan-bff";
import { isPublicAiAssistantEnabled } from "@/showcase/server";

const MAX_JSON_BYTES = 8 * 1024;
const UPSTREAM_TIMEOUT_MS = 55_000;
const UPSTREAM_PATH = "/public/marketplace-assistant";

const historyTurnSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    text: z.string().trim().min(1).max(500),
  })
  .strict();

const requestSchema = z
  .object({
    message: z.string().trim().min(1).max(500),
    history: z.array(historyTurnSchema).max(4).optional(),
    website: z.string().max(500).optional(),
  })
  .strict();

const suggestionSchema = z.object({
  id: z.string(),
  title: z.string(),
  category_slug: z.string(),
  listing_type: z.enum(["product", "service"]).catch("service"),
  price_uah: z.number().nullable().catch(null),
});

const upstreamResponseSchema = z.object({
  reply: z.string().min(1).max(1200),
  suggestions: z.array(suggestionSchema).max(3).catch([]),
});

function aiUnavailableResponse(): NextResponse {
  return NextResponse.json(
    { code: "ai_unavailable", message: "ШІ-помічник зараз недоступний." },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

function invalidInputResponse(): NextResponse {
  return NextResponse.json(
    {
      code: "validation",
      message: "Некоректне запитання до ШІ-помічника.",
    },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  );
}

function invalidUpstreamResponse(): NextResponse {
  return NextResponse.json(
    {
      code: "server",
      message: "Сталася помилка ШІ-помічника. Спробуйте ще раз трохи згодом.",
    },
    { status: 502, headers: { "Cache-Control": "no-store" } },
  );
}

function gatewayTimeoutResponse(): NextResponse {
  return NextResponse.json(
    {
      code: "gateway_timeout",
      message: "ШІ-помічник не встиг відповісти. Спробуйте ще раз.",
    },
    { status: 504, headers: { "Cache-Control": "no-store" } },
  );
}

function rateLimitedResponse(upstreamRes: Response): NextResponse {
  const response = NextResponse.json(
    {
      code: "rate_limited",
      message: "Забагато запитів. Спробуйте через кілька хвилин.",
    },
    { status: 429, headers: { "Cache-Control": "no-store" } },
  );
  const retryAfter = upstreamRes.headers.get("retry-after");
  if (retryAfter && /^\d+$/.test(retryAfter)) {
    response.headers.set("Retry-After", retryAfter);
  }
  return response;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isPublicAiAssistantEnabled()) return aiUnavailableResponse();

  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  const backend = getCommerceBackendUrl();
  if (!backend) return aiUnavailableResponse();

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
  const input = requestSchema.safeParse(parsed);
  if (!input.success) return invalidInputResponse();

  const upstreamRes = await fetchCommerce(
    `${backend}${UPSTREAM_PATH}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildForwardedIpHeaders(request),
      },
      body: JSON.stringify(input.data),
    },
    UPSTREAM_TIMEOUT_MS,
  );

  // fetchCommerce swallows errors, so a null result here is the upstream
  // timing out (or being unreachable) within the assistant window.
  if (!upstreamRes) return gatewayTimeoutResponse();

  if (!upstreamRes.ok) {
    if (upstreamRes.status === 429) {
      return rateLimitedResponse(upstreamRes);
    }
    void upstreamRes.body?.cancel().catch(() => undefined);
    if (upstreamRes.status === 503) return aiUnavailableResponse();
    if (upstreamRes.status === 504) return gatewayTimeoutResponse();
    return invalidUpstreamResponse();
  }

  const data = await safeParseJson<unknown>(upstreamRes);
  const parsedResponse = upstreamResponseSchema.safeParse(data);
  if (!parsedResponse.success) return invalidUpstreamResponse();

  return NextResponse.json(parsedResponse.data, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
