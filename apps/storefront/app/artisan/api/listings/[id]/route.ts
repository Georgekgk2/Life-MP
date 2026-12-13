import type { NextRequest, NextResponse } from "next/server";

import { proxyAuthorizedCommerceRequest } from "@/lib/artisan-bff";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyAuthorizedCommerceRequest(
    request,
    `/vendor/marketplace/listings/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      forwardBody: true,
    },
  );
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyAuthorizedCommerceRequest(
    request,
    `/vendor/marketplace/listings/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      forwardBody: true,
    },
  );
}
