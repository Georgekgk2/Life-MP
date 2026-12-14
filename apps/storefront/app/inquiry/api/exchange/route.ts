import type { NextRequest, NextResponse } from "next/server";

import { handleBuyerInquiryExchange } from "@/lib/inquiry-bff";

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleBuyerInquiryExchange(request);
}
