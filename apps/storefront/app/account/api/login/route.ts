import { NextResponse, type NextRequest } from "next/server";

import { getCommerceBackendUrl, safeParseJson } from "@/lib/artisan-bff";
import {
  backendUnavailableResponse,
  customerError,
  customerJson,
  fetchCustomerMeWithToken,
  fetchCustomerUpstream,
  isCustomerToken,
  rejectCustomerCrossSiteRequest,
  setCustomerSessionCookie,
} from "@/lib/customer-bff";
import { customerLoginSchema } from "@/schema/customer-account";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

  if (!getCommerceBackendUrl()) {
    return backendUnavailableResponse();
  }

  const parsed = customerLoginSchema.safeParse(
    await safeParseJson<unknown>(request),
  );
  if (!parsed.success) {
    return customerError("validation");
  }
  const { email, password } = parsed.data;

  const authRes = await fetchCustomerUpstream(
    request,
    "/auth/customer/emailpass",
    { method: "POST", body: { email, password } },
  );
  if (!authRes) {
    return backendUnavailableResponse();
  }
  if (!authRes.ok) {
    if (authRes.status === 429) return customerError("rate_limited");
    if (authRes.status === 401 || authRes.status === 403) {
      return customerJson(
        { code: "unauthorized", message: "Invalid credentials." },
        401,
      );
    }
    return customerJson(
      { code: "server", message: "Authentication service unavailable." },
      authRes.status === 503 ? 503 : 502,
    );
  }

  const authData = await safeParseJson<{ token?: unknown }>(authRes);
  if (!authData || !isCustomerToken(authData.token)) {
    return customerJson(
      { code: "server", message: "Invalid authentication response." },
      502,
    );
  }

  const customer = await fetchCustomerMeWithToken(request, authData.token);
  if (customer instanceof NextResponse) {
    return customer;
  }

  const res = customerJson({ customer }, 200);
  setCustomerSessionCookie(res, authData.token);
  return res;
}
