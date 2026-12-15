import { NextResponse, type NextRequest } from "next/server";

import { getCommerceBackendUrl, safeParseJson } from "@/lib/artisan-bff";
import {
  backendUnavailableResponse,
  customerError,
  customerJson,
  fetchCustomerUpstream,
  rejectCustomerCrossSiteRequest,
} from "@/lib/customer-bff";
import { customerForgotPasswordSchema } from "@/schema/customer-account";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

  if (!getCommerceBackendUrl()) {
    return backendUnavailableResponse();
  }

  const parsed = customerForgotPasswordSchema.safeParse(
    await safeParseJson<unknown>(request),
  );
  if (!parsed.success) {
    return customerJson(
      { code: "validation", message: "A valid email is required." },
      400,
    );
  }

  const upstreamRes = await fetchCustomerUpstream(
    request,
    "/auth/customer/emailpass/reset-password",
    { method: "POST", body: { identifier: parsed.data.email } },
  );

  if (!upstreamRes) {
    return backendUnavailableResponse();
  }
  if (upstreamRes.status === 429) {
    return customerError("rate_limited");
  }
  if (!upstreamRes.ok) {
    // Never relay other statuses: they could hint whether an account exists.
    // (429 above and 503 here are the only passthrough-style failures.)
    return backendUnavailableResponse();
  }

  return customerJson({ ok: true }, 200);
}
