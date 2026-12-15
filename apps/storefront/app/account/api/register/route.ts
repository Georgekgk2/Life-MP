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
import { customerRegisterSchema } from "@/schema/customer-account";

/**
 * Register choreography (mirrors artisan register):
 * 1. POST /auth/customer/emailpass/register -> actorless token
 * 2. POST /store/customers (actorless token + publishable key)
 * 3. Re-login POST /auth/customer/emailpass -> actor-ful token (session cookie)
 * The actorless token is never set as a session cookie, and no session cookie
 * is set at all when any step fails.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

  if (!getCommerceBackendUrl()) {
    return backendUnavailableResponse();
  }

  const parsed = customerRegisterSchema.safeParse(
    await safeParseJson<unknown>(request),
  );
  if (!parsed.success) {
    return customerError("validation");
  }
  const { email, password, first_name, last_name, phone } = parsed.data;

  const regRes = await fetchCustomerUpstream(
    request,
    "/auth/customer/emailpass/register",
    { method: "POST", body: { email, password } },
  );
  if (!regRes) {
    return backendUnavailableResponse();
  }
  if (!regRes.ok) {
    if (regRes.status === 429) return customerError("rate_limited");
    if (regRes.status === 409 || regRes.status === 401) {
      return customerJson(
        { code: "conflict", message: "Account already exists." },
        409,
      );
    }
    if (regRes.status === 400 || regRes.status === 422) {
      return customerError("validation");
    }
    return customerJson(
      { code: "server", message: "Registration service unavailable." },
      regRes.status === 503 ? 503 : 502,
    );
  }

  const regData = await safeParseJson<{ token?: unknown }>(regRes);
  if (!regData || !isCustomerToken(regData.token)) {
    return customerJson(
      { code: "server", message: "Invalid registration auth response." },
      502,
    );
  }
  const actorlessToken = regData.token;

  const customerBody: Record<string, unknown> = { email };
  if (first_name) customerBody["first_name"] = first_name;
  if (last_name) customerBody["last_name"] = last_name;
  if (phone) customerBody["phone"] = phone;

  const createRes = await fetchCustomerUpstream(request, "/store/customers", {
    method: "POST",
    token: actorlessToken,
    body: customerBody,
  });
  if (!createRes) {
    return backendUnavailableResponse();
  }
  if (!createRes.ok) {
    if (createRes.status === 429) return customerError("rate_limited");
    if (createRes.status === 409) return customerError("conflict");
    if (createRes.status === 400 || createRes.status === 422) {
      return customerError("validation");
    }
    return customerJson(
      { code: "server", message: "Registration failed." },
      createRes.status === 503 ? 503 : 502,
    );
  }

  const authRes = await fetchCustomerUpstream(
    request,
    "/auth/customer/emailpass",
    { method: "POST", body: { email, password } },
  );
  if (!authRes) {
    return backendUnavailableResponse();
  }
  if (!authRes.ok) {
    return customerJson(
      { code: "server", message: "Could not establish customer session." },
      authRes.status === 503 ? 503 : 502,
    );
  }

  const authData = await safeParseJson<{ token?: unknown }>(authRes);
  if (!authData || !isCustomerToken(authData.token)) {
    return customerJson(
      { code: "server", message: "Invalid session auth response." },
      502,
    );
  }

  const customer = await fetchCustomerMeWithToken(request, authData.token);
  if (customer instanceof NextResponse) {
    return customer;
  }

  const res = customerJson({ customer }, 201);
  setCustomerSessionCookie(res, authData.token);
  return res;
}
