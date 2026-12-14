import type { NextRequest, NextResponse } from "next/server";

import {
  isValidResourceId,
  proxyAuthorizedCommerceRequest,
} from "@/lib/artisan-bff";
import { inquiryStatusSchema } from "@/schema/inquiry-chat";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const query = new URLSearchParams();
  const listingId = request.nextUrl.searchParams.get("listing_id");
  if (listingId && isValidResourceId(listingId)) {
    query.set("listing_id", listingId);
  }
  const status = request.nextUrl.searchParams.get("status");
  if (status && inquiryStatusSchema.safeParse(status).success) {
    query.set("status", status);
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return proxyAuthorizedCommerceRequest(
    request,
    `/vendor/marketplace/inquiries${suffix}`,
    { method: "GET" },
  );
}
