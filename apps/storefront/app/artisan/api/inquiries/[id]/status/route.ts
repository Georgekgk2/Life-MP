import type { NextRequest, NextResponse } from "next/server";

import {
  isValidResourceId,
  notFoundResponse,
  proxyAuthorizedCommerceRequest,
  rejectCrossSiteRequest,
} from "@/lib/artisan-bff";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { id } = await context.params;
  if (!isValidResourceId(id)) {
    return notFoundResponse();
  }
  const crossSite = rejectCrossSiteRequest(request);
  if (crossSite) {
    return crossSite;
  }
  return proxyAuthorizedCommerceRequest(
    request,
    `/vendor/marketplace/inquiries/${encodeURIComponent(id)}/status`,
    { method: "PATCH", forwardBody: true },
  );
}
