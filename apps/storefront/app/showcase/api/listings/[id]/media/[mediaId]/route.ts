import { NextResponse, type NextRequest } from "next/server";

import {
  fetchCommerce,
  getCommerceBackendUrl,
  isValidResourceId,
  notFoundResponse,
} from "@/lib/artisan-bff";
import { isShowcaseEnabled } from "@/showcase/server";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MEDIA_TIMEOUT_MS = 30_000;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; mediaId: string }> },
): Promise<NextResponse> {
  const { id, mediaId } = await params;
  const backend = getCommerceBackendUrl();
  if (
    !isShowcaseEnabled() ||
    !backend ||
    !isValidResourceId(id) ||
    !isValidResourceId(mediaId)
  ) {
    return notFoundResponse();
  }

  const response = await fetchCommerce(
    `${backend}/public/showcase/listings/${id}/media/${mediaId}/content`,
    { method: "GET" },
    MEDIA_TIMEOUT_MS,
  );
  const type = response?.headers.get("content-type") ?? "";
  if (!response?.ok || !IMAGE_TYPES.includes(type)) return notFoundResponse();

  return new NextResponse(response.body, {
    headers: {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      // Short, so a photo disappears soon after its listing is taken down.
      "Cache-Control": "public, max-age=300",
    },
  });
}
