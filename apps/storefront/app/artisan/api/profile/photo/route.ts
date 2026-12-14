import type { NextRequest, NextResponse } from "next/server";

import {
  proxyAuthorizedCommerceRequest,
  proxyAuthorizedCommerceUpload,
  rejectCrossSiteRequest,
} from "@/lib/artisan-bff";

const PROFILE_PHOTO_PATH = "/vendor/marketplace/profile/photo";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  return proxyAuthorizedCommerceUpload(request, PROFILE_PHOTO_PATH);
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  return proxyAuthorizedCommerceRequest(request, PROFILE_PHOTO_PATH, {
    method: "DELETE",
  });
}
