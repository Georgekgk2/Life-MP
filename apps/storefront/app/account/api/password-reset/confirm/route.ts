import { NextResponse, type NextRequest } from "next/server";

import { getCommerceBackendUrl, safeParseJson } from "@/lib/artisan-bff";
import {
  backendUnavailableResponse,
  customerJson,
  fetchCustomerUpstream,
  invalidTokenResponse,
  rejectCustomerCrossSiteRequest,
  sanitizeUpstreamErrorResponse,
} from "@/lib/customer-bff";
import { customerPasswordResetConfirmSchema } from "@/schema/customer-account";

/**
 * Unlike other 401s in the account, this one is about the emailed link, so it
 * must not clear a customer session that may exist in the same browser.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

  if (!getCommerceBackendUrl()) {
    return backendUnavailableResponse();
  }

  const parsed = customerPasswordResetConfirmSchema.safeParse(
    await safeParseJson<unknown>(request),
  );
  if (!parsed.success) {
    const onlyTokenIsInvalid = parsed.error.issues.every(
      (issue) => issue.path[0] === "token",
    );
    return onlyTokenIsInvalid
      ? invalidTokenResponse()
      : customerJson(
          { code: "validation", message: "Invalid password reset payload." },
          400,
        );
  }

  const upstreamRes = await fetchCustomerUpstream(
    request,
    "/auth/customer/emailpass/update",
    {
      method: "POST",
      token: parsed.data.token,
      body: { password: parsed.data.password },
    },
  );

  if (!upstreamRes) {
    return backendUnavailableResponse();
  }
  if (upstreamRes.status === 401 || upstreamRes.status === 403) {
    return invalidTokenResponse();
  }
  if (!upstreamRes.ok) {
    return sanitizeUpstreamErrorResponse(upstreamRes.status);
  }

  // The customer signs in with the new password; no session is created here.
  return customerJson({ ok: true }, 200);
}
