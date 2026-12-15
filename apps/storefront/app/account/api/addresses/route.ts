import { NextResponse, type NextRequest } from "next/server";

import { safeParseJson } from "@/lib/artisan-bff";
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
import {
  customerAddressDtoSchema,
  customerAddressInputSchema,
} from "@/schema/customer-account";

async function customerAfterAddressWrite(
  request: NextRequest,
  token: string,
  upstream: Response,
): Promise<NextResponse> {
  const data = await safeParseJson<unknown>(upstream);
  const customer = parseCustomerResponse(data);
  if (customer) {
    return customerJson({ customer }, upstream.status === 201 ? 201 : 200);
  }
  // Some Medusa versions return only the address; re-read the customer.
  const me = await fetchCustomerUpstream(request, "/store/customers/me", {
    method: "GET",
    token,
  });
  if (!me) return customerError("service_unavailable");
  if (!me.ok) return sanitizeUpstreamErrorResponse(me.status);
  const refreshed = parseCustomerResponse(await safeParseJson<unknown>(me));
  if (!refreshed) return invalidUpstreamResponse();
  return customerJson({ customer: refreshed }, 200);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = resolveCustomerSession(request);
  if (session instanceof NextResponse) return session;

  const upstream = await fetchCustomerUpstream(
    request,
    "/store/customers/me/addresses",
    { method: "GET", token: session.token },
  );
  if (!upstream) return customerError("service_unavailable");
  if (!upstream.ok) return sanitizeUpstreamErrorResponse(upstream.status);

  const data = (await safeParseJson<unknown>(upstream)) as {
    addresses?: unknown;
    count?: unknown;
    customer?: { addresses?: unknown };
  } | null;
  const rawAddresses = Array.isArray(data?.addresses)
    ? data.addresses
    : Array.isArray(data?.customer?.addresses)
      ? data.customer.addresses
      : null;
  if (!rawAddresses) return invalidUpstreamResponse();

  const addresses: unknown[] = [];
  for (const entry of rawAddresses) {
    const parsed = customerAddressDtoSchema.safeParse(entry);
    if (!parsed.success) return invalidUpstreamResponse();
    // Keep upstream address fields that passed validation; drop extras.
    addresses.push(parsed.data);
  }
  const count = typeof data?.count === "number" ? data.count : addresses.length;
  return customerJson({ addresses, count }, 200);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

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
    "/store/customers/me/addresses",
    { method: "POST", token: session.token, body },
  );
  if (!upstream) return customerError("service_unavailable");
  if (!upstream.ok) return sanitizeUpstreamErrorResponse(upstream.status);

  return customerAfterAddressWrite(request, session.token, upstream);
}
