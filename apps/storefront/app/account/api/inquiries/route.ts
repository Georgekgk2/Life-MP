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
import { customerInquiriesListSchema } from "@/schema/customer-account";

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

  // Validate the upstream list server-side (mirror of the detail route):
  // a malformed summary item must surface as a sanitized 502, never be
  // proxied to the browser unvalidated. `invalidUpstreamResponse` is the
  // 502 `server` code path used by the other customer BFF routes for
  // upstream shape failures.
  const parsed = customerInquiriesListSchema.safeParse(
    await safeParseJson<unknown>(upstream),
  );
  if (!parsed.success) {
    return invalidUpstreamResponse();
  }

  return customerJson(
    {
      inquiries: parsed.data.inquiries,
      next_cursor: parsed.data.next_cursor ?? null,
    },
    200,
  );
}
