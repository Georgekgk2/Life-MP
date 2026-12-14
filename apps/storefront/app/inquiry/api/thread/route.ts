import type { NextRequest, NextResponse } from "next/server";

import {
  handleBuyerInquiryThread,
  handleBuyerInquiryThreadMessage,
} from "@/lib/inquiry-bff";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return handleBuyerInquiryThread(request);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleBuyerInquiryThreadMessage(request);
}
