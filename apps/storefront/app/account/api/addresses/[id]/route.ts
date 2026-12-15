import { NextResponse, type NextRequest } from "next/server";

import { isValidResourceId, safeParseJson } from "@/lib/artisan-bff";
import {
  customerError,
  customerJson,
  fetchCustomerUpstream,
  invalidUpstreamResponse,
  parseCustomerResponse,
  rejectCustomerCrossSiteRequest,
  resolveCustomerSession,
  sanitizeUpstreamErrorResponse,
} from "@/lib/customer-bff";
import { customerAddressInputSchema } from "@/schema/customer-account";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

  const { id } = await context.params;
  if (!isValidResourceId(id)) return customerError("not_found");

  const session = resolveCustomerSession(request);
  if (session instanceof NextResponse) return session;

  const parsed = customerAddressInputSchema.safeParse(
    await safeParseJson<unknown>(request),
  );
  if (!parsed.success) {
    return customerError("validation");
  }
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value !== undefined) body[key] = value;
  }

  const upstream = await fetchCustomerUpstream(
    request,
    `/store/customers/me/addresses/${id}`,
    { method: "POST", token: session.token, body },
  );
  if (!upstream) return customerError("service_unavailable");
  if (!upstream.ok) return sanitizeUpstreamErrorResponse(upstream.status);

  const data = await safeParseJson<unknown>(upstream);
  const customer = parseCustomerResponse(data);
  if (customer) return customerJson({ customer }, 200);

  const me = await fetchCustomerUpstream(request, "/store/customers/me", {
    method: "GET",
    token: session.token,
  });
  if (!me) return customerError("service_unavailable");
  if (!me.ok) return sanitizeUpstreamErrorResponse(me.status);
  const refreshed = parseCustomerResponse(await safeParseJson<unknown>(me));
  if (!refreshed) return invalidUpstreamResponse();
  return customerJson({ customer: refreshed }, 200);
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

  const { id } = await context.params;
  if (!isValidResourceId(id)) return customerError("not_found");

  const session = resolveCustomerSession(request);
  if (session instanceof NextResponse) return session;

  const upstream = await fetchCustomerUpstream(
    request,
    `/store/customers/me/addresses/${id}`,
    { method: "DELETE", token: session.token },
  );
  if (!upstream) return customerError("service_unavailable");
  if (!upstream.ok) return sanitizeUpstreamErrorResponse(upstream.status);

  return customerJson({ id, deleted: true }, 200);
}
