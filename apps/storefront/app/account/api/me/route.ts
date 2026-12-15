import { NextResponse, type NextRequest } from "next/server";

import { safeParseJson } from "@/lib/artisan-bff";
import {
  CUSTOMER_SESSION_COOKIE,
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
  // Anonymous probe (header label on every public page): answer 200 with a
  // null customer instead of 401 so browsers do not log a console error for
  // the expected unauthenticated state. A present-but-invalid cookie still
  // flows through resolveCustomerSession/upstream and 401s (and clears).
  if (!request.cookies.get(CUSTOMER_SESSION_COOKIE)?.value) {
    return customerJson({ customer: null }, 200);
  }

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
