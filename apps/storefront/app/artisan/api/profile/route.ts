import type { NextRequest, NextResponse } from "next/server";

import { proxyAuthorizedCommerceRequest } from "@/lib/artisan-bff";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return proxyAuthorizedCommerceRequest(
    request,
    "/vendor/marketplace/profile",
    {
      method: "GET",
    },
  );
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  return proxyAuthorizedCommerceRequest(
    request,
    "/vendor/marketplace/profile",
    {
      method: "PATCH",
      forwardBody: true,
    },
  );
}
