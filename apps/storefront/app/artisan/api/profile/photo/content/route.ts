import type { NextRequest, NextResponse } from "next/server";

import { proxyAuthorizedCommerceImage } from "@/lib/artisan-bff";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return proxyAuthorizedCommerceImage(
    request,
    "/vendor/marketplace/profile/photo/content",
  );
}
