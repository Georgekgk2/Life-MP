import { NextResponse, type NextRequest } from "next/server";

import { safeParseJson } from "@/lib/artisan-bff";
import {
  customerError,
  customerJson,
  fetchCustomerUpstream,
  invalidUpstreamResponse,
  resolveCustomerSession,
  sanitizeUpstreamErrorResponse,
} from "@/lib/customer-bff";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = resolveCustomerSession(request);
  if (session instanceof NextResponse) return session;

  const upstream = await fetchCustomerUpstream(
    request,
    "/store/customer/orders",
    { method: "GET", token: session.token },
  );
  if (!upstream) return customerError("service_unavailable");
  if (!upstream.ok) {
    // The synthetic orders gate answers 503; surface it as `unavailable`.
    if (upstream.status === 503) return customerError("unavailable");
    return sanitizeUpstreamErrorResponse(upstream.status);
  }

  const data = await safeParseJson<unknown>(upstream);
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !Array.isArray((data as { orders?: unknown }).orders)
  ) {
    return invalidUpstreamResponse();
  }

  // Proxy the synthetic DTO ({ orders, next_cursor }) unchanged.
  return customerJson(data, 200);
}
