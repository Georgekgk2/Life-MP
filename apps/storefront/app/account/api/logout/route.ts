import { NextResponse, type NextRequest } from "next/server";

import {
  clearCustomerSessionCookie,
  customerJson,
  rejectCustomerCrossSiteRequest,
} from "@/lib/customer-bff";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

  const res = customerJson({ ok: true }, 200);
  clearCustomerSessionCookie(res);
  return res;
}
