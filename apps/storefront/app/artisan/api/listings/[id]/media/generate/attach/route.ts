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
import { artisanListingMediaSchema } from "@/schema/artisan-cabinet";

// Holds the base64 data URL of the generated preview (typically < 1 MiB).
const MAX_JSON_BYTES = 12 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 30_000;

const attachRequestSchema = z
  .object({
    preview_data_url: z
      .string()
      .min(1)
      .max(MAX_JSON_BYTES)
      .refine((value) => value.startsWith("data:image/"), {
        message: "preview_data_url must be an image data URL",
      }),
    preview_token: z.string().min(1).max(8192),
  })
  .strict();

type RouteContext = {
  params: Promise<{ id: string }>;
};

function invalidInputResponse(): NextResponse {
  return NextResponse.json(
    { code: "validation", message: "Invalid generated photo input." },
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
    return sanitizeUpstreamErrorResponse(413);
  }

  const body = await readBodyWithLimit(request, MAX_JSON_BYTES);
  if (body === "too_large") return sanitizeUpstreamErrorResponse(413);
  if (body === "unreadable") return invalidInputResponse();

  let parsed: unknown;
  try {
    parsed = JSON.parse(await body.text()) as unknown;
  } catch {
    return invalidInputResponse();
  }
  const input = attachRequestSchema.safeParse(parsed);
  if (!input.success) return invalidInputResponse();

  const upstreamRes = await fetchCommerce(
    `${upstream.backend}/vendor/marketplace/listings/${encodeURIComponent(id)}/media/generate/attach`,
    {
      method: "POST",
      headers: { ...upstream.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        preview_data_url: input.data.preview_data_url,
        preview_token: input.data.preview_token,
      }),
    },
    UPSTREAM_TIMEOUT_MS,
  );

  if (!upstreamRes) return sanitizeUpstreamErrorResponse(504);

  if (!upstreamRes.ok) {
    void upstreamRes.body?.cancel().catch(() => undefined);
    return sanitizeUpstreamErrorResponse(upstreamRes.status);
  }

  const data = await safeParseJson<{ media?: unknown }>(upstreamRes);
  const media = artisanListingMediaSchema.safeParse(data?.media);
  if (!media.success) return invalidUpstreamResponse();

  return NextResponse.json(
    { media: media.data },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
