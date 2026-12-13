import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  backendUnavailableResponse,
  buildForwardedIpHeaders,
  fetchCommerce,
  getCommerceBackendUrl,
  isValidResourceId,
  notFoundResponse,
  rejectCrossSiteRequest,
  safeParseJson,
  sanitizeUpstreamErrorResponse,
} from "@/lib/artisan-bff";
import { isShowcaseEnabled } from "@/showcase/server";

const MAX_BODY_BYTES = 32 * 1024;
/** Commerce sends two rounds of email, up to 10 s each. */
const INQUIRY_TIMEOUT_MS = 25_000;
const currentQuoteSchema = z
  .object({
    variant_index: z.number().int().nonnegative().nullable(),
    label: z.string().max(120).nullable(),
    price_uah: z.number().finite().nonnegative().nullable(),
  })
  .strict()
  .refine(
    ({ variant_index, label }) => (variant_index === null) === (label === null),
  );

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;
  if (!isShowcaseEnabled() || !isValidResourceId(id)) return notFoundResponse();
  const crossSite = rejectCrossSiteRequest(request);
  if (crossSite) return crossSite;

  const length = Number(request.headers.get("content-length") ?? Infinity);
  if (!(length <= MAX_BODY_BYTES)) return sanitizeUpstreamErrorResponse(413);
  const body = await safeParseJson<unknown>(request);
  if (!body || typeof body !== "object") {
    return sanitizeUpstreamErrorResponse(400);
  }

  const backend = getCommerceBackendUrl();
  if (!backend) return backendUnavailableResponse();
  const response = await fetchCommerce(
    `${backend}/public/showcase/listings/${id}/inquiries`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildForwardedIpHeaders(request),
      },
      body: JSON.stringify(body),
    },
    INQUIRY_TIMEOUT_MS,
  );
  if (!response) return backendUnavailableResponse();
  if (response.ok)
    return NextResponse.json({ status: "sent" }, { status: 202 });
  if (response.status === 409) {
    const body = await safeParseJson<unknown>(response);
    const parsed = z
      .object({ current_quote: currentQuoteSchema.nullable() })
      .safeParse(body);
    if (parsed.success) {
      return NextResponse.json(
        { type: "quote_changed", current_quote: parsed.data.current_quote },
        { status: 409 },
      );
    }
  }
  return sanitizeUpstreamErrorResponse(response.status);
}
