import type { NextRequest, NextResponse } from "next/server";

import { handleBuyerInquiryReview } from "@/lib/inquiry-bff";

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleBuyerInquiryReview(request);
}
