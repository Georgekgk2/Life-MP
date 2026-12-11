import type { NextRequest, NextResponse } from "next/server";

import {
  isValidResourceId,
  notFoundResponse,
  proxyAuthorizedCommerceUpload,
  rejectCrossSiteRequest,
} from "@/lib/artisan-bff";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  const { id } = await context.params;
  if (!isValidResourceId(id)) return notFoundResponse();

  return proxyAuthorizedCommerceUpload(
    request,
    `/vendor/marketplace/listings/${encodeURIComponent(id)}/media`,
  );
}
