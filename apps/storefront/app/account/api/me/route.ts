import { NextResponse, type NextRequest } from "next/server";

import { safeParseJson } from "@/lib/artisan-bff";
import {
  customerError,
  customerJson,
  fetchCustomerUpstream,
  parseCustomerResponse,
  rejectCustomerCrossSiteRequest,
  resolveCustomerSession,
  sanitizeUpstreamErrorResponse,
  invalidUpstreamResponse,
} from "@/lib/customer-bff";
import { customerProfileUpdateSchema } from "@/schema/customer-account";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = resolveCustomerSession(request);
  if (session instanceof NextResponse) return session;

  const upstream = await fetchCustomerUpstream(request, "/store/customers/me", {
    method: "GET",
    token: session.token,
  });
  if (!upstream) return customerError("service_unavailable");
  if (!upstream.ok) return sanitizeUpstreamErrorResponse(upstream.status);

  const customer = parseCustomerResponse(
    await safeParseJson<unknown>(upstream),
  );
  if (!customer) return invalidUpstreamResponse();
  return customerJson({ customer }, 200);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

  const session = resolveCustomerSession(request);
  if (session instanceof NextResponse) return session;

  const parsed = customerProfileUpdateSchema.safeParse(
    await safeParseJson<unknown>(request),
  );
  if (!parsed.success) {
    return customerError("validation");
  }

  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value !== undefined) body[key] = value;
  }
  if (Object.keys(body).length === 0) {
    return customerError("validation");
  }

  const upstream = await fetchCustomerUpstream(request, "/store/customers/me", {
    method: "POST",
    token: session.token,
    body,
  });
  if (!upstream) return customerError("service_unavailable");
  if (!upstream.ok) return sanitizeUpstreamErrorResponse(upstream.status);

  const customer = parseCustomerResponse(
    await safeParseJson<unknown>(upstream),
  );
  if (!customer) return invalidUpstreamResponse();
  return customerJson({ customer }, 200);
}
