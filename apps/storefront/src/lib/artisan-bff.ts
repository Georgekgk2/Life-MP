import { NextResponse, type NextRequest } from "next/server";

export const ARTISAN_SESSION_COOKIE = "life_artisan_session";
export const ARTISAN_REG_COOKIE = "life_artisan_reg_token";

const UPSTREAM_TIMEOUT_MS = 10_000;
const UPSTREAM_MEDIA_TIMEOUT_MS = 30_000;
/**
 * Hard cap for an upload request as a whole. The photo itself may be up to
 * 8 MiB; the rest is headroom for multipart framing.
 */
export const MAX_UPLOAD_REQUEST_BYTES = 9 * 1024 * 1024;
const MAX_UPLOAD_FILE_BYTES = 8 * 1024 * 1024;
const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const RESOURCE_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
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

export function notFoundResponse(): NextResponse {
  return NextResponse.json(
    { code: "not_found", message: "Resource not found." },
    { status: 404 },
  );
}

function payloadTooLargeResponse(): NextResponse {
  return NextResponse.json(
    { code: "payload_too_large", message: "Payload is too large." },
    { status: 413 },
  );
}

function invalidUploadResponse(): NextResponse {
  return NextResponse.json(
    { code: "validation", message: "Exactly one image file is required." },
    { status: 400 },
  );
}

function invalidUpstreamResponse(): NextResponse {
  return NextResponse.json(
    { code: "server", message: "Invalid upstream response." },
    { status: 502 },
  );
}

function crossSiteResponse(): NextResponse {
  return NextResponse.json(
    { code: "cross_site", message: "Cross-site request rejected." },
    { status: 403 },
  );
}

/** Guards dynamic route params before they become part of an upstream URL. */
export function isValidResourceId(id: string): boolean {
  return RESOURCE_ID_REGEX.test(id);
}

/**
 * CSRF guard for cookie-authenticated or side-effecting routes. Returns a 403
 * response for requests initiated by another site, otherwise `null`.
 *
 * `Sec-Fetch-Site` is authoritative when the browser sends it. Older browsers
 * fall back to `Origin`, compared with the host the visitor addressed, because
 * `request.url` is not reliable behind the reverse proxy. Requests carrying
 * neither header do not come from a modern browser page and are let through.
 */
export function rejectCrossSiteRequest(request: Request): NextResponse | null {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) {
    return fetchSite === "same-origin" || fetchSite === "none"
      ? null
      : crossSiteResponse();
  }

  const origin = request.headers.get("origin");
  if (!origin) {
    return null;
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return crossSiteResponse();
  }

  const allowedHosts = [
    request.headers.get("x-forwarded-host")?.split(",")[0],
    request.headers.get("host"),
  ].map((host) => host?.trim().toLowerCase());

  return allowedHosts.includes(originHost) ? null : crossSiteResponse();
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
  timeoutMs: number = UPSTREAM_TIMEOUT_MS,
): Promise<Response | null> {
  try {
    return await fetch(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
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
    return notFoundResponse();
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
  if (status === 413) {
    return payloadTooLargeResponse();
  }
  if (status === 415) {
    return NextResponse.json(
      { code: "unsupported_media_type", message: "Unsupported media type." },
      { status: 415 },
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
  if (status === 504) {
    return NextResponse.json(
      { code: "gateway_timeout", message: "Upstream request timed out." },
      { status: 504 },
    );
  }

  return NextResponse.json(
    { code: "server", message: "Upstream request failed." },
    { status: 502 },
  );
}

export function resolveAuthorizedUpstream(
  request: NextRequest,
): { backend: string; headers: Record<string, string> } | NextResponse {
  const token = request.cookies.get(ARTISAN_SESSION_COOKIE)?.value;
  if (!token) {
    return unauthorizedResponse();
  }

  const backend = getCommerceBackendUrl();
  if (!backend) {
    return backendUnavailableResponse();
  }

  return {
    backend,
    headers: {
      Authorization: `Bearer ${token}`,
      ...buildForwardedIpHeaders(request),
    },
  };
}

export async function proxyAuthorizedCommerceRequest(
  request: NextRequest,
  upstreamPath: string,
  options: {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    forwardBody?: boolean;
    defaultBody?: Record<string, unknown>;
    timeoutMs?: number;
  },
): Promise<NextResponse> {
  const upstream = resolveAuthorizedUpstream(request);
  if (upstream instanceof NextResponse) {
    return upstream;
  }
  const { backend, headers } = upstream;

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

  const upstreamRes = await fetchCommerce(
    `${backend}${upstreamPath}`,
    {
      method: options.method,
      headers,
      ...(bodyString !== undefined ? { body: bodyString } : {}),
    },
    options.timeoutMs,
  );

  if (!upstreamRes) {
    return backendUnavailableResponse();
  }

  if (!upstreamRes.ok) {
    return sanitizeUpstreamErrorResponse(upstreamRes.status);
  }

  const data = await safeParseJson<unknown>(upstreamRes);
  if (data === null) {
    return invalidUpstreamResponse();
  }

  return NextResponse.json(data, { status: upstreamRes.status });
}

/**
 * Reads a request body into memory, giving up as soon as it exceeds
 * `maxBytes`. `Content-Length` alone is not trusted: chunked requests omit it.
 */
export async function readBodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<Blob | "too_large" | "unreadable"> {
  if (!request.body) {
    return "unreadable";
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return "too_large";
      }
      chunks.push(value);
    }
  } catch {
    return "unreadable";
  }

  return new Blob(chunks);
}

/**
 * Forwards a single image from a browser multipart request to commerce. The
 * payload is rebuilt from scratch so neither the client file name nor any
 * extra form fields travel upstream.
 */
export async function proxyAuthorizedCommerceUpload(
  request: NextRequest,
  upstreamPath: string,
): Promise<NextResponse> {
  const upstream = resolveAuthorizedUpstream(request);
  if (upstream instanceof NextResponse) {
    return upstream;
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return invalidUploadResponse();
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_UPLOAD_REQUEST_BYTES) {
    return payloadTooLargeResponse();
  }

  const body = await readBodyWithLimit(request, MAX_UPLOAD_REQUEST_BYTES);
  if (body === "too_large") {
    return payloadTooLargeResponse();
  }
  if (body === "unreadable") {
    return invalidUploadResponse();
  }

  let files: FormDataEntryValue[];
  try {
    const formData = await new Response(body, {
      headers: { "Content-Type": contentType },
    }).formData();
    files = formData.getAll("file");
  } catch {
    return invalidUploadResponse();
  }

  const file = files[0];
  if (files.length !== 1 || !(file instanceof File) || file.size === 0) {
    return invalidUploadResponse();
  }
  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    return payloadTooLargeResponse();
  }

  const upstreamForm = new FormData();
  upstreamForm.append(
    "file",
    new File([file], "photo", {
      type: IMAGE_MIME_TYPES.has(file.type)
        ? file.type
        : "application/octet-stream",
    }),
  );

  const upstreamRes = await fetchCommerce(
    `${upstream.backend}${upstreamPath}`,
    { method: "POST", headers: upstream.headers, body: upstreamForm },
    UPSTREAM_MEDIA_TIMEOUT_MS,
  );

  if (!upstreamRes) {
    return backendUnavailableResponse();
  }

  if (!upstreamRes.ok) {
    if (upstreamRes.status === 503) {
      const error = await safeParseJson<{ type?: unknown }>(upstreamRes);
      if (error?.type === "media_storage_unavailable") {
        return NextResponse.json(
          {
            code: "media_storage_unavailable",
            message: "Photo storage is temporarily unavailable.",
          },
          { status: 503 },
        );
      }
    }
    return sanitizeUpstreamErrorResponse(upstreamRes.status);
  }

  const data = await safeParseJson<unknown>(upstreamRes);
  if (data === null) {
    return invalidUpstreamResponse();
  }

  return NextResponse.json(data, { status: upstreamRes.status });
}

/** Streams a private image from commerce to the signed-in artisan. */
export async function proxyAuthorizedCommerceImage(
  request: NextRequest,
  upstreamPath: string,
): Promise<NextResponse> {
  const upstream = resolveAuthorizedUpstream(request);
  if (upstream instanceof NextResponse) {
    return upstream;
  }

  const upstreamRes = await fetchCommerce(
    `${upstream.backend}${upstreamPath}`,
    { method: "GET", headers: upstream.headers },
    UPSTREAM_MEDIA_TIMEOUT_MS,
  );

  if (!upstreamRes) {
    return backendUnavailableResponse();
  }

  if (!upstreamRes.ok) {
    void upstreamRes.body?.cancel().catch(() => undefined);
    return sanitizeUpstreamErrorResponse(upstreamRes.status);
  }

  const mimeType = (upstreamRes.headers.get("content-type") ?? "")
    .replace(/;.*$/, "")
    .trim()
    .toLowerCase();
  if (!upstreamRes.body || !IMAGE_MIME_TYPES.has(mimeType)) {
    void upstreamRes.body?.cancel().catch(() => undefined);
    return invalidUpstreamResponse();
  }

  const headers = new Headers({
    "Content-Type": mimeType,
    "Content-Disposition": "inline",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  });
  const contentLength = upstreamRes.headers.get("content-length");
  // fetch decodes a compressed body, which would make its length wrong.
  if (
    contentLength &&
    /^\d+$/.test(contentLength) &&
    !upstreamRes.headers.has("content-encoding")
  ) {
    headers.set("Content-Length", contentLength);
  }

  return new NextResponse(upstreamRes.body, { status: 200, headers });
}
