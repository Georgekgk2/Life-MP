import type { NextRequest, NextResponse } from "next/server";

import {
  isValidResourceId,
  notFoundResponse,
  proxyAuthorizedCommerceImage,
  proxyAuthorizedCommerceRequest,
  rejectCrossSiteRequest,
} from "@/lib/artisan-bff";

type RouteContext = {
  params: Promise<{ id: string; mediaId: string }>;
};

async function resolveMediaPath(context: RouteContext): Promise<string | null> {
  const { id, mediaId } = await context.params;
  if (!isValidResourceId(id) || !isValidResourceId(mediaId)) {
    return null;
  }
  return `/vendor/marketplace/listings/${encodeURIComponent(id)}/media/${encodeURIComponent(mediaId)}`;
}

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const mediaPath = await resolveMediaPath(context);
  if (!mediaPath) return notFoundResponse();

  return proxyAuthorizedCommerceImage(request, `${mediaPath}/content`);
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  const mediaPath = await resolveMediaPath(context);
  if (!mediaPath) return notFoundResponse();

  return proxyAuthorizedCommerceRequest(request, mediaPath, {
    method: "DELETE",
  });
}
