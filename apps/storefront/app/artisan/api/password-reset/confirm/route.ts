import { NextResponse, type NextRequest } from "next/server";

import {
  backendUnavailableResponse,
  buildForwardedIpHeaders,
  fetchCommerce,
  getCommerceBackendUrl,
  rejectCrossSiteRequest,
  safeParseJson,
  sanitizeUpstreamErrorResponse,
} from "@/lib/artisan-bff";
import { artisanPasswordResetConfirmSchema } from "@/schema/artisan-cabinet";

/**
 * Unlike other 401s in the cabinet, this one is about the emailed link, so it
 * must not clear an artisan session that may exist in the same browser.
 */
function invalidTokenResponse(): NextResponse {
  return NextResponse.json(
    { code: "invalid_token", message: "Reset link is invalid or expired." },
    { status: 401 },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  const backend = getCommerceBackendUrl();
  if (!backend) {
    return backendUnavailableResponse();
  }

  const parsed = artisanPasswordResetConfirmSchema.safeParse(
    await safeParseJson<unknown>(request),
  );
  if (!parsed.success) {
    const onlyTokenIsInvalid = parsed.error.issues.every(
      (issue) => issue.path[0] === "token",
    );
    return onlyTokenIsInvalid
      ? invalidTokenResponse()
      : NextResponse.json(
          { code: "validation", message: "Invalid password reset payload." },
          { status: 400 },
        );
  }

  const upstreamRes = await fetchCommerce(
    `${backend}/auth/vendor/emailpass/update`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${parsed.data.token}`,
        ...buildForwardedIpHeaders(request),
      },
      body: JSON.stringify({ password: parsed.data.password }),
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

  // The artisan signs in with the new password; no session is created here.
  return NextResponse.json({ ok: true }, { status: 200 });
}
