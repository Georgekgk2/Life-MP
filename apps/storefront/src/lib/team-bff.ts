import { NextResponse, type NextRequest } from "next/server";
import type { z } from "zod";

import {
  buildForwardedIpHeaders,
  fetchCommerce,
  getCommerceBackendUrl,
  safeParseJson,
} from "@/lib/artisan-bff";

export const TEAM_SESSION_COOKIE = "life_team_session";

const TEAM_COOKIE_PATH = "/team";
const TEAM_SESSION_MAX_AGE_SECONDS = 60 * 60 * 8; // 8 hours
// The token is echoed into an Authorization header, so control characters and
// other surprises in a forged cookie must never reach the upstream request.
const TOKEN_REGEX = /^[A-Za-z0-9._~+/=-]{1,3500}$/;
const PHOTO_CONTENT_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);

const TEAM_ERRORS = {
  validation: { status: 400, message: "Invalid request." },
  unauthorized: { status: 401, message: "Authentication required." },
  forbidden: { status: 403, message: "Access denied." },
  not_found: { status: 404, message: "Not found." },
  conflict: { status: 409, message: "Resource conflict." },
  rate_limited: { status: 429, message: "Too many requests." },
  server: { status: 502, message: "Upstream request failed." },
  service_unavailable: {
    status: 503,
    message: "Service is temporarily unavailable.",
  },
} as const;

export type TeamErrorCode = keyof typeof TEAM_ERRORS;

/** Read at request time so one immutable image can be switched on and off. */
export function isTeamPortalEnabled(): boolean {
  return process.env["TEAM_PORTAL_ENABLED"] === "true";
}

export function teamJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** A 401 always drops the session cookie as well. */
export function teamError(code: TeamErrorCode): NextResponse {
  const { status, message } = TEAM_ERRORS[code];
  const res = teamJson({ code, message }, status);
  if (code === "unauthorized") {
    clearTeamSessionCookie(res);
  }
  return res;
}

export function setTeamSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set(TEAM_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env["NODE_ENV"] === "production",
    path: TEAM_COOKIE_PATH,
    maxAge: TEAM_SESSION_MAX_AGE_SECONDS,
  });
}

export function clearTeamSessionCookie(res: NextResponse): void {
  res.cookies.set(TEAM_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env["NODE_ENV"] === "production",
    path: TEAM_COOKIE_PATH,
    maxAge: 0,
  });
}

export function isTeamToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_REGEX.test(value);
}

export function upstreamErrorCode(status: number): TeamErrorCode {
  switch (status) {
    case 400:
    case 422:
      return "validation";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 429:
      return "rate_limited";
    case 503:
      return "service_unavailable";
    default:
      return "server";
  }
}

/**
 * Second line of defence behind the SameSite=Strict cookie. The public host is
 * taken from headers: behind the reverse proxy `request.url` holds the
 * container's own address.
 */
export function isSameOriginRequest(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") {
    return false;
  }

  const origin = request.headers.get("origin");
  if (origin === null) {
    return true;
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false; // includes the opaque "null" origin
  }

  const ownHosts = [
    request.headers.get("host"),
    request.headers.get("x-forwarded-host")?.split(",")[0],
  ].map((host) => host?.trim().toLowerCase());
  return originHost !== "" && ownHosts.includes(originHost);
}

/** Feature gate plus CSRF check. Every /team/api handler starts here. */
export function guardTeamRequest(request: Request): NextResponse | null {
  if (!isTeamPortalEnabled()) {
    return teamError("not_found");
  }
  const isRead = request.method === "GET" || request.method === "HEAD";
  if (!isRead && !isSameOriginRequest(request)) {
    return teamError("forbidden");
  }
  return null;
}

export async function withTeamSession(
  request: NextRequest,
  handler: (token: string) => Promise<NextResponse>,
): Promise<NextResponse> {
  const rejected = guardTeamRequest(request);
  if (rejected) {
    return rejected;
  }
  const token = request.cookies.get(TEAM_SESSION_COOKIE)?.value;
  return isTeamToken(token) ? handler(token) : teamError("unauthorized");
}

export async function readTeamBody<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
): Promise<z.infer<Schema> | null> {
  const parsed = schema.safeParse(await safeParseJson<unknown>(request));
  return parsed.success ? parsed.data : null;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) {
      return true;
    }
  }
  return false;
}

/** Returns only whitelisted query parameters, or null when one is invalid. */
export function readTeamQuery(
  request: NextRequest,
  schema: z.ZodObject<z.ZodRawShape>,
): URLSearchParams | null {
  for (const [key, value] of request.nextUrl.searchParams.entries()) {
    if (hasControlChar(key) || hasControlChar(value)) {
      return null;
    }
  }

  const raw: Record<string, string> = {};
  for (const key of Object.keys(schema.shape)) {
    const value = request.nextUrl.searchParams.get(key);
    if (value !== null) {
      raw[key] = value;
    }
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value !== undefined) {
      query.set(key, String(value));
    }
  }
  return query;
}

export async function fetchTeamUpstream(
  request: Request,
  path: string,
  init: { method: "GET" | "POST"; token?: string; body?: unknown },
): Promise<Response | null> {
  const backend = getCommerceBackendUrl();
  if (!backend) {
    return null;
  }
  const hasBody = init.body !== undefined;
  return fetchCommerce(`${backend}${path}`, {
    method: init.method,
    redirect: "manual",
    headers: {
      ...buildForwardedIpHeaders(request),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(init.body) } : {}),
  });
}

export async function proxyTeamRequest(
  request: Request,
  token: string,
  path: string,
  init: { method: "GET" } | { method: "POST"; body: unknown },
): Promise<NextResponse> {
  const upstream = await fetchTeamUpstream(request, path, { ...init, token });
  if (!upstream) {
    return teamError("service_unavailable");
  }
  if (!upstream.ok) {
    return teamError(upstreamErrorCode(upstream.status));
  }
  const data = await safeParseJson<unknown>(upstream);
  return data === null ? teamError("server") : teamJson(data, upstream.status);
}

export async function proxyTeamPhoto(
  request: Request,
  token: string,
  path: string,
): Promise<NextResponse> {
  const upstream = await fetchTeamUpstream(request, path, {
    method: "GET",
    token,
  });
  if (!upstream) {
    return teamError("service_unavailable");
  }
  if (!upstream.ok) {
    return teamError(upstreamErrorCode(upstream.status));
  }

  const contentType = (upstream.headers.get("content-type") ?? "")
    .replace(/;.*$/, "")
    .trim()
    .toLowerCase();
  if (!upstream.body || !PHOTO_CONTENT_TYPES.has(contentType)) {
    await upstream.body?.cancel().catch(() => undefined);
    return teamError("server");
  }

  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=3600",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
