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

/** Only `limit` (1..50) and an opaque `cursor` are forwarded upstream. */
function buildInquiriesQuery(request: NextRequest): URLSearchParams {
  const query = new URLSearchParams();
  const limit = request.nextUrl.searchParams.get("limit");
  if (limit && /^\d+$/.test(limit)) {
    const parsed = Number.parseInt(limit, 10);
    if (parsed >= 1 && parsed <= 50) {
      query.set("limit", String(parsed));
    }
  }
  const cursor = request.nextUrl.searchParams.get("cursor")?.trim();
  if (cursor && cursor.length <= 512 && !/\s/.test(cursor)) {
    query.set("cursor", cursor);
  }
  return query;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = resolveCustomerSession(request);
  if (session instanceof NextResponse) return session;

  const query = buildInquiriesQuery(request);
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const upstream = await fetchCustomerUpstream(
    request,
    `/store/customer/inquiries${suffix}`,
    { method: "GET", token: session.token },
  );
  if (!upstream) return customerError("service_unavailable");
  if (!upstream.ok) {
    return sanitizeUpstreamErrorResponse(upstream.status);
  }

  const data = await safeParseJson<unknown>(upstream);
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !Array.isArray((data as { inquiries?: unknown }).inquiries)
  ) {
    return invalidUpstreamResponse();
  }

  const nextCursor = (data as { next_cursor?: unknown }).next_cursor;
  return customerJson(
    {
      inquiries: (data as { inquiries: unknown[] }).inquiries,
      next_cursor: typeof nextCursor === "string" ? nextCursor : null,
    },
    200,
  );
}
