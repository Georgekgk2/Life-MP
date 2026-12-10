import type { NextRequest, NextResponse } from "next/server";

import { proxyAuthorizedCommerceRequest } from "@/lib/artisan-bff";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return proxyAuthorizedCommerceRequest(
    request,
    "/vendor/marketplace/listings",
    {
      method: "GET",
    },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return proxyAuthorizedCommerceRequest(
    request,
    "/vendor/marketplace/listings",
    {
      method: "POST",
      forwardBody: true,
    },
  );
}
