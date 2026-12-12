import { NextResponse, type NextRequest } from "next/server";
import {
  ARTISAN_SESSION_COOKIE,
  backendUnavailableResponse,
  getCommerceBackendUrl,
  rejectCrossSiteRequest,
  sanitizeUpstreamErrorResponse,
  unauthorizedResponse,
} from "@/lib/artisan-bff";

const MAX_MULTIPART_BYTES = 3 * 8 * 1024 * 1024 + 128 * 1024;
const MAX_JSON_BYTES = 64 * 1024;
const UPSTREAM_TIMEOUT_MS = 105_000;

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ code, message }, { status });
}

function invalidInputResponse() {
  return errorResponse(400, "validation", "Invalid draft input.");
}

function timeoutResponse() {
  return errorResponse(504, "ai_timeout", "AI draft request timed out.");
}

function draftFailedResponse() {
  return errorResponse(502, "ai_failed", "Could not generate a draft.");
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  const token = request.cookies.get(ARTISAN_SESSION_COOKIE)?.value;
  if (!token) return unauthorizedResponse();
  const backend = getCommerceBackendUrl();
  if (!backend) return backendUnavailableResponse();

  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "multipart/form-data" && mediaType !== "application/json") {
    return invalidInputResponse();
  }
  const maxBytes =
    mediaType === "multipart/form-data" ? MAX_MULTIPART_BYTES : MAX_JSON_BYTES;
  if (
    !request.body ||
    Number(request.headers.get("content-length")) > maxBytes
  ) {
    return invalidInputResponse();
  }

  // Keep multipart framing intact, cap chunked input as well as declared
  // lengths, and avoid holding multiple entire photos in the storefront.
  let bytes = 0;
  let exceedsLimit = false;
  const body = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) {
          exceedsLimit = true;
          controller.error(new Error("ai_draft_body_too_large"));
        } else {
          controller.enqueue(chunk);
        }
      },
    }),
  );
  const timeout = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": contentType,
    },
    body,
    duplex: "half",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([timeout, request.signal]),
  };

  try {
    const upstream = await fetch(
      `${backend}/vendor/marketplace/ai/draft`,
      init,
    );
    if (!upstream.ok) {
      void upstream.body?.cancel().catch(() => undefined);
      switch (upstream.status) {
        case 400:
        case 413:
        case 415:
        case 422:
          return invalidInputResponse();
        case 401:
        case 403:
          return sanitizeUpstreamErrorResponse(upstream.status);
        case 429: {
          const response = sanitizeUpstreamErrorResponse(429);
          const retryAfter = upstream.headers.get("retry-after");
          if (retryAfter && /^\d+$/.test(retryAfter)) {
            response.headers.set("Retry-After", retryAfter);
          }
          return response;
        }
        case 503:
          return errorResponse(
            503,
            "ai_unavailable",
            "AI draft assistant is unavailable.",
          );
        case 504:
          return timeoutResponse();
        default:
          return draftFailedResponse();
      }
    }

    const data = (await upstream.json()) as { draft?: unknown } | null;
    if (
      !data?.draft ||
      typeof data.draft !== "object" ||
      Array.isArray(data.draft)
    ) {
      return draftFailedResponse();
    }
    return NextResponse.json(
      { draft: data.draft },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    if (exceedsLimit) return invalidInputResponse();
    return timeout.aborted ? timeoutResponse() : draftFailedResponse();
  }
}
