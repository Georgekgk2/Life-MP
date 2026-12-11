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
import { artisanForgotPasswordSchema } from "@/schema/artisan-cabinet";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  const backend = getCommerceBackendUrl();
  if (!backend) {
    return backendUnavailableResponse();
  }

  const parsed = artisanForgotPasswordSchema.safeParse(
    await safeParseJson<unknown>(request),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { code: "validation", message: "A valid email is required." },
      { status: 400 },
    );
  }

  const upstreamRes = await fetchCommerce(
    `${backend}/auth/vendor/emailpass/reset-password`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildForwardedIpHeaders(request),
      },
      body: JSON.stringify({ identifier: parsed.data.email }),
    },
  );

  if (!upstreamRes) {
    return backendUnavailableResponse();
  }
  if (upstreamRes.status === 429) {
    return sanitizeUpstreamErrorResponse(429);
  }
  if (!upstreamRes.ok) {
    // Never relay other statuses: they could hint whether an account exists.
    return backendUnavailableResponse();
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
