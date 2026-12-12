import { NextResponse, type NextRequest } from "next/server";
import {
  ARTISAN_SESSION_COOKIE,
  backendUnavailableResponse,
  getCommerceBackendUrl,
  rejectCrossSiteRequest,
  sanitizeUpstreamErrorResponse,
  unauthorizedResponse,
} from "@/lib/artisan-bff";

const MAX_JSON_BYTES = 64 * 1024;
const UPSTREAM_TIMEOUT_MS = 120_000;

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json(
    { code, message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = rejectCrossSiteRequest(request);
  if (rejected) return rejected;

  const token = request.cookies.get(ARTISAN_SESSION_COOKIE)?.value;
  if (!token) return unauthorizedResponse();
  const backend = getCommerceBackendUrl();
  if (!backend) return backendUnavailableResponse();

  const mediaType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  const length = Number(request.headers.get("content-length"));
  if (
    mediaType !== "application/json" ||
    !request.body ||
    length > MAX_JSON_BYTES
  ) {
    return errorResponse(
      400,
      "validation",
      "Перевірте повідомлення та спробуйте ще раз.",
    );
  }

  let bytes = 0;
  let exceedsLimit = false;
  const body = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > MAX_JSON_BYTES) {
          exceedsLimit = true;
          controller.error(new Error("assistant_body_too_large"));
        } else {
          controller.enqueue(chunk);
        }
      },
    }),
  );
  const timeout = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(`${backend}/vendor/marketplace/ai/assistant`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body,
      duplex: "half",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([timeout, request.signal]),
    } as RequestInit & { duplex: "half" });

    if (!upstream.ok) {
      void upstream.body?.cancel().catch(() => undefined);
      if (
        upstream.status === 400 ||
        upstream.status === 413 ||
        upstream.status === 422
      ) {
        return errorResponse(
          400,
          "validation",
          "Перевірте повідомлення та спробуйте ще раз.",
        );
      }
      if (upstream.status === 401 || upstream.status === 403) {
        return sanitizeUpstreamErrorResponse(upstream.status);
      }
      if (upstream.status === 429) {
        const response = errorResponse(
          429,
          "rate_limited",
          "Ліміт запитів вичерпано. Спробуйте пізніше.",
        );
        const retryAfter = upstream.headers.get("retry-after");
        if (retryAfter && /^\d+$/.test(retryAfter))
          response.headers.set("Retry-After", retryAfter);
        return response;
      }
      if (upstream.status === 503)
        return errorResponse(
          503,
          "ai_unavailable",
          "AI-асистент тимчасово недоступний.",
        );
      if (upstream.status === 504)
        return errorResponse(
          504,
          "ai_timeout",
          "Відповідь зайняла забагато часу. Спробуйте ще раз.",
        );
      return errorResponse(
        502,
        "ai_failed",
        "Не вдалося отримати відповідь асистента.",
      );
    }

    const data = (await upstream.json()) as {
      reply?: unknown;
      suggestions?: unknown;
    } | null;
    if (typeof data?.reply !== "string" || !Array.isArray(data.suggestions)) {
      return errorResponse(
        502,
        "ai_failed",
        "Не вдалося прочитати відповідь асистента.",
      );
    }
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    if (exceedsLimit)
      return errorResponse(
        400,
        "validation",
        "Перевірте повідомлення та спробуйте ще раз.",
      );
    if (request.signal.aborted)
      return errorResponse(499, "cancelled", "Запит зупинено.");
    if (timeout.aborted)
      return errorResponse(
        504,
        "ai_timeout",
        "Відповідь зайняла забагато часу. Спробуйте ще раз.",
      );
    return errorResponse(
      502,
      "ai_failed",
      "Не вдалося отримати відповідь асистента.",
    );
  }
}
