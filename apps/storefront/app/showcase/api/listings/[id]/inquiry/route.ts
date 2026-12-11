import { NextResponse, type NextRequest } from "next/server";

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
  return response.ok
    ? NextResponse.json({ status: "sent" }, { status: 202 })
    : sanitizeUpstreamErrorResponse(response.status);
}
