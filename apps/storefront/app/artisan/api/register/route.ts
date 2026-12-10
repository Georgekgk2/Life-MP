import { NextResponse, type NextRequest } from "next/server";

import {
  ARTISAN_REG_COOKIE,
  backendUnavailableResponse,
  buildForwardedIpHeaders,
  clearRegistrationCookie,
  fetchCommerce,
  getCommerceBackendUrl,
  safeParseJson,
  setRegistrationCookie,
  setSessionCookie,
} from "@/lib/artisan-bff";

type RegisterRequestBody = {
  email?: unknown;
  password?: unknown;
  workshop_name?: unknown;
  display_name?: unknown;
  handle?: unknown;
  location?: unknown;
  summary?: unknown;
  invite_code?: unknown;
  accepted_terms?: unknown;
  accepted_privacy_policy?: unknown;
  use_pending_registration?: unknown;
};

type VendorRegistrationResponse = {
  vendor?: unknown;
  profile?: unknown;
  membership?: unknown;
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const backend = getCommerceBackendUrl();
  if (!backend) {
    return backendUnavailableResponse();
  }

  const body = await safeParseJson<RegisterRequestBody>(request);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    !isNonEmptyString(body.email) ||
    typeof body.password !== "string" ||
    body.password.length === 0 ||
    !isNonEmptyString(body.workshop_name) ||
    !isNonEmptyString(body.display_name) ||
    !isNonEmptyString(body.invite_code) ||
    body.accepted_terms !== true ||
    body.accepted_privacy_policy !== true
  ) {
    return NextResponse.json(
      { code: "validation", message: "Invalid registration payload." },
      { status: 400 },
    );
  }

  const email = body.email.trim().toLowerCase();
  const password = body.password;
  const forwardedIpHeaders = buildForwardedIpHeaders(request);

  const existingRegToken = request.cookies.get(ARTISAN_REG_COOKIE)?.value;
  const usePendingRegistration = body.use_pending_registration === true;

  let regToken: string;

  if (existingRegToken && usePendingRegistration) {
    regToken = existingRegToken;
  } else {
    const regAuthRes = await fetchCommerce(
      `${backend}/auth/vendor/emailpass/register`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...forwardedIpHeaders,
        },
        body: JSON.stringify({
          email,
          password,
          invite_code: body.invite_code.trim(),
        }),
      },
    );

    if (!regAuthRes) {
      return backendUnavailableResponse();
    }

    if (!regAuthRes.ok) {
      if (regAuthRes.status === 429) {
        return NextResponse.json(
          { code: "rate_limited", message: "Too many requests." },
          { status: 429 },
        );
      }
      if (regAuthRes.status === 403) {
        return NextResponse.json(
          { code: "invalid_invite_code", message: "Invalid invite code." },
          { status: 403 },
        );
      }
      if (regAuthRes.status === 401 || regAuthRes.status === 409) {
        return NextResponse.json(
          { code: "email_exists", message: "Account already exists." },
          { status: regAuthRes.status },
        );
      }
      if (regAuthRes.status === 400 || regAuthRes.status === 422) {
        return NextResponse.json(
          { code: "validation", message: "Invalid registration credentials." },
          { status: 400 },
        );
      }
      return NextResponse.json(
        { code: "server", message: "Registration service unavailable." },
        { status: regAuthRes.status === 503 ? 503 : 502 },
      );
    }

    const regAuthData = await safeParseJson<{ token?: unknown }>(regAuthRes);
    if (!regAuthData || !isNonEmptyString(regAuthData.token)) {
      return NextResponse.json(
        { code: "server", message: "Invalid registration auth response." },
        { status: 502 },
      );
    }

    regToken = regAuthData.token;
  }

  const vendorPayload: Record<string, unknown> = {
    workshop_name: body.workshop_name.trim(),
    display_name: body.display_name.trim(),
    invite_code: body.invite_code.trim(),
    accepted_terms: true,
    accepted_privacy_policy: true,
  };

  if (isNonEmptyString(body.handle)) {
    vendorPayload["handle"] = body.handle.trim().toLowerCase();
  }
  if (isNonEmptyString(body.location)) {
    vendorPayload["location"] = body.location.trim();
  }
  if (isNonEmptyString(body.summary)) {
    vendorPayload["summary"] = body.summary.trim();
  }

  const vendorRes = await fetchCommerce(
    `${backend}/vendor/marketplace/register`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${regToken}`,
        ...forwardedIpHeaders,
      },
      body: JSON.stringify(vendorPayload),
    },
  );

  if (!vendorRes) {
    return backendUnavailableResponse();
  }

  if (!vendorRes.ok) {
    if (vendorRes.status === 403) {
      const res = NextResponse.json(
        {
          code: "invalid_invite_code",
          message: "Invalid invite code.",
        },
        { status: 403 },
      );
      setRegistrationCookie(res, regToken);
      return res;
    }

    if (vendorRes.status === 409 || vendorRes.status === 422) {
      const res = NextResponse.json(
        {
          code: "conflict",
          message: "Workshop handle or profile already exists.",
        },
        { status: vendorRes.status },
      );
      setRegistrationCookie(res, regToken);
      return res;
    }

    if (vendorRes.status === 429) {
      return NextResponse.json(
        { code: "rate_limited", message: "Too many requests." },
        { status: 429 },
      );
    }

    if (vendorRes.status === 400) {
      return NextResponse.json(
        { code: "validation", message: "Validation failed." },
        { status: 400 },
      );
    }

    return NextResponse.json(
      { code: "server", message: "Registration failed." },
      { status: vendorRes.status === 503 ? 503 : 502 },
    );
  }

  const created = await safeParseJson<VendorRegistrationResponse>(vendorRes);
  if (!created?.vendor || !created?.profile || !created?.membership) {
    return NextResponse.json(
      { code: "server", message: "Invalid vendor registration response." },
      { status: 502 },
    );
  }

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
    return NextResponse.json(
      { code: "server", message: "Could not establish artisan session." },
      { status: authRes.status === 503 ? 503 : 502 },
    );
  }

  const authData = await safeParseJson<{ token?: unknown }>(authRes);
  if (!authData || !isNonEmptyString(authData.token)) {
    return NextResponse.json(
      { code: "server", message: "Invalid session auth response." },
      { status: 502 },
    );
  }

  const res = NextResponse.json(
    {
      vendor: created.vendor,
      profile: created.profile,
      membership: created.membership,
    },
    { status: 201 },
  );
  setSessionCookie(res, authData.token);
  clearRegistrationCookie(res);
  return res;
}
