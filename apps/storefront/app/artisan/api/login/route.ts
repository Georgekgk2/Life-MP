import { NextResponse, type NextRequest } from "next/server";

import {
  backendUnavailableResponse,
  buildForwardedIpHeaders,
  fetchCommerce,
  getCommerceBackendUrl,
  safeParseJson,
  setSessionCookie,
} from "@/lib/artisan-bff";

type LoginRequestBody = {
  email?: unknown;
  password?: unknown;
};

type VendorProfilePayload = {
  vendor?: unknown;
  profile?: unknown;
  membership?: { active?: unknown } | null;
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const backend = getCommerceBackendUrl();
  if (!backend) {
    return backendUnavailableResponse();
  }

  const body = await safeParseJson<LoginRequestBody>(request);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    !isNonEmptyString(body.email) ||
    typeof body.password !== "string" ||
    body.password.length === 0
  ) {
    return NextResponse.json(
      { code: "validation", message: "Invalid login payload." },
      { status: 400 },
    );
  }

  const email = body.email.trim().toLowerCase();
  const password = body.password;
  const forwardedIpHeaders = buildForwardedIpHeaders(request);

  const authRes = await fetchCommerce(`${backend}/auth/vendor/emailpass`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...forwardedIpHeaders,
    },
    body: JSON.stringify({ email, password }),
  });

  if (!authRes) {
    return backendUnavailableResponse();
  }

  if (!authRes.ok) {
    if (authRes.status === 429) {
      return NextResponse.json(
        { code: "rate_limited", message: "Too many requests." },
        { status: 429 },
      );
    }
    if (authRes.status === 401 || authRes.status === 403) {
      return NextResponse.json(
        { code: "unauthorized", message: "Invalid credentials." },
        { status: 401 },
      );
    }
    return NextResponse.json(
      { code: "server", message: "Authentication service unavailable." },
      { status: authRes.status === 503 ? 503 : 502 },
    );
  }

  const authData = await safeParseJson<{ token?: unknown }>(authRes);
  if (!authData || !isNonEmptyString(authData.token)) {
    return NextResponse.json(
      { code: "server", message: "Invalid authentication response." },
      { status: 502 },
    );
  }

  const profileRes = await fetchCommerce(
    `${backend}/vendor/marketplace/profile`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${authData.token}`,
        ...forwardedIpHeaders,
      },
    },
  );

  if (!profileRes) {
    return backendUnavailableResponse();
  }

  if (!profileRes.ok) {
    if (profileRes.status === 401) {
      return NextResponse.json(
        { code: "unauthorized", message: "Unauthorized." },
        { status: 401 },
      );
    }
    if (profileRes.status === 403) {
      return NextResponse.json(
        { code: "forbidden", message: "Access denied." },
        { status: 403 },
      );
    }
    if (profileRes.status === 429) {
      return NextResponse.json(
        { code: "rate_limited", message: "Too many requests." },
        { status: 429 },
      );
    }
    return NextResponse.json(
      { code: "server", message: "Could not verify artisan profile." },
      { status: profileRes.status === 503 ? 503 : 502 },
    );
  }

  const profileData = await safeParseJson<VendorProfilePayload>(profileRes);
  if (
    !profileData?.vendor ||
    !profileData?.profile ||
    !profileData?.membership
  ) {
    return NextResponse.json(
      { code: "server", message: "Invalid artisan profile response." },
      { status: 502 },
    );
  }

  if (profileData.membership.active !== true) {
    return NextResponse.json(
      { code: "inactive_membership", message: "Artisan account is inactive." },
      { status: 403 },
    );
  }

  const res = NextResponse.json(
    {
      vendor: profileData.vendor,
      profile: profileData.profile,
      membership: profileData.membership,
    },
    { status: 200 },
  );
  setSessionCookie(res, authData.token);
  return res;
}
