import type { NextRequest, NextResponse } from "next/server";

import {
  isValidResourceId,
  notFoundResponse,
  proxyAuthorizedCommerceRequest,
} from "@/lib/artisan-bff";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { id } = await context.params;
  if (!isValidResourceId(id)) {
    return notFoundResponse();
  }
  return proxyAuthorizedCommerceRequest(
    request,
    `/vendor/marketplace/inquiries/${encodeURIComponent(id)}`,
    { method: "GET" },
  );
}
