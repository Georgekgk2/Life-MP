import { NextResponse, type NextRequest } from "next/server";

export const ARTISAN_SESSION_COOKIE = "life_artisan_session";
export const ARTISAN_REG_COOKIE = "life_artisan_reg_token";

const UPSTREAM_TIMEOUT_MS = 10_000;
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 10; // 10 hours
const REG_TOKEN_MAX_AGE_SECONDS = 60 * 10; // 10 minutes

export function getCommerceBackendUrl(): string {
  const configured =
    process.env["MEDUSA_BACKEND_URL"] ||
    process.env["MEDUSA_API_URL"] ||
    (process.env["NODE_ENV"] !== "production" ? "http://127.0.0.1:9000" : "");

  return configured.trim().replace(/\/+$/, "");
}

export function buildForwardedIpHeaders(
  request: Request,
): Record<string, string> {
  const headers: Record<string, string> = {};
  const cfConnectingIp = request.headers.get("cf-connecting-ip")?.trim();
  const xForwardedFor = request.headers.get("x-forwarded-for")?.trim();

  if (cfConnectingIp) {
    headers["cf-connecting-ip"] = cfConnectingIp;
  }
  if (xForwardedFor) {
    headers["x-forwarded-for"] = xForwardedFor;
  }

  return headers;
}

export function setSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set(ARTISAN_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    path: "/artisan",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function setRegistrationCookie(res: NextResponse, token: string): void {
  res.cookies.set(ARTISAN_REG_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    path: "/artisan/api/register",
    maxAge: REG_TOKEN_MAX_AGE_SECONDS,
  });
}

export function clearRegistrationCookie(res: NextResponse): void {
  res.cookies.set(ARTISAN_REG_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    path: "/artisan/api/register",
    maxAge: 0,
  });
}

export function clearAuthCookies(res: NextResponse): void {
  res.cookies.set(ARTISAN_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    path: "/artisan",
    maxAge: 0,
  });
  clearRegistrationCookie(res);
}

export function backendUnavailableResponse(): NextResponse {
  return NextResponse.json(
    {
      code: "service_unavailable",
      message: "Commerce backend is temporarily unavailable.",
    },
    { status: 503 },
  );
}

export function unauthorizedResponse(): NextResponse {
  return NextResponse.json(
    {
      code: "unauthorized",
      message: "Authentication required.",
    },
    { status: 401 },
  );
}

export async function safeParseJson<T>(
  source: Request | Response,
): Promise<T | null> {
  try {
    return (await source.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchCommerce(
  url: string,
  init: RequestInit,
): Promise<Response | null> {
  try {
    return await fetch(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
}

export function sanitizeUpstreamErrorResponse(status: number): NextResponse {
  if (status === 401) {
    const res = unauthorizedResponse();
    res.cookies.set(ARTISAN_SESSION_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env["NODE_ENV"] === "production",
      path: "/artisan",
      maxAge: 0,
    });
    return res;
  }
  if (status === 403) {
    return NextResponse.json(
      { code: "forbidden", message: "Access denied." },
      { status: 403 },
    );
  }
  if (status === 404) {
    return NextResponse.json(
      { code: "not_found", message: "Resource not found." },
      { status: 404 },
    );
  }
  if (status === 409) {
    return NextResponse.json(
      { code: "conflict", message: "Resource conflict." },
      { status: 409 },
    );
  }
  if (status === 400 || status === 422) {
    return NextResponse.json(
      { code: "validation", message: "Validation failed." },
      { status },
    );
  }
  if (status === 429) {
    return NextResponse.json(
      { code: "rate_limited", message: "Too many requests." },
      { status: 429 },
    );
  }
  if (status === 503) {
    return backendUnavailableResponse();
  }

  return NextResponse.json(
    { code: "server", message: "Upstream request failed." },
    { status: 502 },
  );
}

export async function proxyAuthorizedCommerceRequest(
  request: NextRequest,
  upstreamPath: string,
  options: {
    method: "GET" | "POST" | "PATCH";
    forwardBody?: boolean;
    defaultBody?: Record<string, unknown>;
  },
): Promise<NextResponse> {
  const token = request.cookies.get(ARTISAN_SESSION_COOKIE)?.value;
  if (!token) {
    return unauthorizedResponse();
  }

  const backend = getCommerceBackendUrl();
  if (!backend) {
    return backendUnavailableResponse();
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...buildForwardedIpHeaders(request),
  };

  let bodyString: string | undefined;
  if (options.forwardBody) {
    const parsedBody = await safeParseJson<unknown>(request);
    if (
      parsedBody === null ||
      typeof parsedBody !== "object" ||
      Array.isArray(parsedBody)
    ) {
      return NextResponse.json(
        { code: "validation", message: "Invalid JSON payload." },
        { status: 400 },
      );
    }
    headers["Content-Type"] = "application/json";
    bodyString = JSON.stringify(parsedBody);
  } else if (options.defaultBody !== undefined) {
    headers["Content-Type"] = "application/json";
    bodyString = JSON.stringify(options.defaultBody);
  }

  const upstreamRes = await fetchCommerce(`${backend}${upstreamPath}`, {
    method: options.method,
    headers,
    ...(bodyString !== undefined ? { body: bodyString } : {}),
  });

  if (!upstreamRes) {
    return backendUnavailableResponse();
  }

  if (!upstreamRes.ok) {
    return sanitizeUpstreamErrorResponse(upstreamRes.status);
  }

  const data = await safeParseJson<unknown>(upstreamRes);
  if (data === null) {
    return NextResponse.json(
      { code: "server", message: "Invalid upstream response." },
      { status: 502 },
    );
  }

  return NextResponse.json(data, { status: upstreamRes.status });
}
