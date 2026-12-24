import { NextResponse, type NextRequest } from "next/server";

import {
  fetchCommerce,
  getCommerceBackendUrl,
  isValidResourceId,
  notFoundResponse,
} from "@/lib/artisan-bff";
import { forwardedPhotoWidth } from "@/lib/photo-sizes";
import { isShowcaseEnabled } from "@/showcase/server";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MEDIA_TIMEOUT_MS = 30_000;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ handle: string; photoId: string }> },
): Promise<NextResponse> {
  const { handle, photoId } = await params;
  const backend = getCommerceBackendUrl();
  if (
    !isShowcaseEnabled() ||
    !backend ||
    !isValidResourceId(handle) ||
    !isValidResourceId(photoId)
  ) {
    return notFoundResponse();
  }

  const response = await fetchCommerce(
    `${backend}/public/showcase/artisans/${encodeURIComponent(handle)}/photo/${encodeURIComponent(photoId)}/content${forwardedPhotoWidth(request.url)}`,
    { method: "GET" },
    MEDIA_TIMEOUT_MS,
  );
  const type = response?.headers.get("content-type") ?? "";
  if (!response?.ok || !IMAGE_TYPES.includes(type)) return notFoundResponse();

  return new NextResponse(response.body, {
    headers: {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      // Short, so a removed or replaced photo disappears soon. The photo id is
      // part of the URL, so a replacement never serves a stale image.
      "Cache-Control": "public, max-age=300",
    },
  });
}
