import type { NextRequest, NextResponse } from "next/server";

import { proxyAuthorizedCommerceRequest } from "@/lib/artisan-bff";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { id } = await context.params;
  return proxyAuthorizedCommerceRequest(
    request,
    `/vendor/marketplace/listings/${encodeURIComponent(id)}/submit`,
    {
      method: "POST",
      defaultBody: {},
      timeoutMs: 120_000,
    },
  );
}
