import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as generateRoute } from "../app/artisan/api/listings/[id]/media/generate/route";
import { POST as attachRoute } from "../app/artisan/api/listings/[id]/media/generate/attach/route";
import {
  IMAGE_GENERATION_DEFAULT_VENDOR_DAILY_LIMIT,
  IMAGE_GENERATION_LOW_REMAINING_THRESHOLD,
  ArtisanApiError,
  attachGeneratedListingPhoto,
  formatGenerationCountUk,
  formatImageQuotaExhaustedMessage,
  formatKyivResetTime,
  formatQuotaResetRemaining,
  generateListingPhoto,
} from "../src/lib/artisan-api";
import { ARTISAN_SESSION_COOKIE } from "../src/lib/artisan-bff";
import {
  artisanGeneratedImagePreviewSchema,
  artisanListingMediaSchema,
  artisanMediaUploadSchema,
} from "../src/schema/artisan-cabinet";

const BASE = "http://localhost:3100";
const SESSION_COOKIE = `${ARTISAN_SESSION_COOKIE}=session-jwt-123`;

const preview = {
  preview_data_url: "data:image/webp;base64,UklGRg==",
  preview_token: "preview-token-123",
  expires_at: "2026-12-14T12:00:00.000Z",
  model: "@cf/black-forest-labs/flux-1-schnell",
  remaining_vendor_daily: 4,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) =>
      handler(String(input), init),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function routeContext(id: string) {
  return { params: Promise.resolve({ id }) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("artisan listing media schema with generated-photo fields", () => {
  it("stays backwards compatible without the new fields", () => {
    const media = artisanListingMediaSchema.parse({
      id: "med_1",
      position: 0,
      width: 1024,
      height: 1024,
    });
    expect(media.source).toBeUndefined();
    expect(media.moderation_status).toBeUndefined();
    expect(media.moderation_advisory).toBeUndefined();
  });

  it("keeps source, moderation status and advisory when sent", () => {
    const media = artisanListingMediaSchema.parse({
      id: "med_2",
      position: 1,
      width: null,
      height: null,
      source: "generated",
      moderation_status: "flagged",
      moderation_advisory: "Перевірте фото перед публікацією.",
    });
    expect(media.source).toBe("generated");
    expect(media.moderation_status).toBe("flagged");
    expect(media.moderation_advisory).toBe("Перевірте фото перед публікацією.");
  });

  it("falls back safely on unknown enum values instead of breaking", () => {
    const media = artisanListingMediaSchema.parse({
      id: "med_3",
      source: "evil",
      moderation_status: "evil",
      moderation_advisory: 123,
    });
    expect(media.source).toBeUndefined();
    expect(media.moderation_status).toBeUndefined();
    expect(media.moderation_advisory).toBeNull();
  });

  it("defaults image generation to unset when the backend omits it", () => {
    const settings = artisanMediaUploadSchema.parse({});
    expect(settings.enabled).toBe(false);
    expect(settings.image_generation_enabled).toBeUndefined();
    expect(
      artisanMediaUploadSchema.parse({ image_generation_enabled: true })
        .image_generation_enabled,
    ).toBe(true);
    expect(
      artisanMediaUploadSchema.parse({ image_generation_enabled: "yes" })
        .image_generation_enabled,
    ).toBe(false);
  });

  it("validates the generated image preview contract", () => {
    expect(artisanGeneratedImagePreviewSchema.parse(preview)).toEqual(preview);
    expect(
      artisanGeneratedImagePreviewSchema.safeParse({
        ...preview,
        remaining_vendor_daily: -1,
      }).success,
    ).toBe(false);
    expect(
      artisanGeneratedImagePreviewSchema.safeParse({
        ...preview,
        preview_token: "",
      }).success,
    ).toBe(false);
  });

  it("keeps vendor_daily_limit and quota_reset_at when sent", () => {
    const parsed = artisanGeneratedImagePreviewSchema.parse({
      ...preview,
      vendor_daily_limit: 30,
      quota_reset_at: "2026-12-15T00:00:00.000Z",
    });
    expect(parsed.vendor_daily_limit).toBe(30);
    expect(parsed.quota_reset_at).toBe("2026-12-15T00:00:00.000Z");
  });

  it("stays backwards compatible without vendor_daily_limit and quota_reset_at", () => {
    const parsed = artisanGeneratedImagePreviewSchema.parse(preview);
    expect(parsed.vendor_daily_limit).toBeUndefined();
    expect(parsed.quota_reset_at).toBeUndefined();
  });

  it("falls back to undefined on invalid quota fields instead of breaking", () => {
    const parsed = artisanGeneratedImagePreviewSchema.parse({
      ...preview,
      vendor_daily_limit: 0,
      quota_reset_at: 123,
    });
    expect(parsed.vendor_daily_limit).toBeUndefined();
    expect(parsed.quota_reset_at).toBeUndefined();
    expect(
      artisanGeneratedImagePreviewSchema.parse({
        ...preview,
        vendor_daily_limit: "30",
        quota_reset_at: "",
      }).vendor_daily_limit,
    ).toBeUndefined();
    expect(
      artisanGeneratedImagePreviewSchema.parse({
        ...preview,
        vendor_daily_limit: "30",
        quota_reset_at: "",
      }).quota_reset_at,
    ).toBeUndefined();
  });
});

describe("image generation quota formatting helpers", () => {
  const nowMs = Date.parse("2026-12-14T22:00:00.000Z");

  it("exposes the low-remaining threshold and the default daily limit", () => {
    expect(IMAGE_GENERATION_LOW_REMAINING_THRESHOLD).toBe(5);
    expect(IMAGE_GENERATION_DEFAULT_VENDOR_DAILY_LIMIT).toBe(30);
  });

  it("formats the remaining quota reset time", () => {
    expect(
      formatQuotaResetRemaining(
        { resetAt: new Date(nowMs + 45_000).toISOString() },
        nowMs,
      ),
    ).toBe("менше 1 хв");
    expect(formatQuotaResetRemaining({ retryAfterSeconds: 45 }, nowMs)).toBe(
      "менше 1 хв",
    );
    expect(
      formatQuotaResetRemaining(
        { resetAt: new Date(nowMs + 15 * 60_000).toISOString() },
        nowMs,
      ),
    ).toBe("15 хв");
    expect(formatQuotaResetRemaining({ retryAfterSeconds: 900 }, nowMs)).toBe(
      "15 хв",
    );
    expect(formatQuotaResetRemaining({ retryAfterSeconds: 7_200 }, nowMs)).toBe(
      "2 год",
    );
    expect(
      formatQuotaResetRemaining({ retryAfterSeconds: 19_200 }, nowMs),
    ).toBe("5 год 20 хв");
    expect(
      formatQuotaResetRemaining(
        { resetAt: "not-a-date", retryAfterSeconds: 900 },
        nowMs,
      ),
    ).toBe("15 хв");
  });

  it("returns null for a missing, invalid or past reset", () => {
    expect(formatQuotaResetRemaining({}, nowMs)).toBeNull();
    expect(
      formatQuotaResetRemaining({ resetAt: "not-a-date" }, nowMs),
    ).toBeNull();
    expect(formatQuotaResetRemaining({ resetAt: null }, nowMs)).toBeNull();
    expect(
      formatQuotaResetRemaining(
        { resetAt: new Date(nowMs - 60_000).toISOString() },
        nowMs,
      ),
    ).toBeNull();
    expect(
      formatQuotaResetRemaining({ retryAfterSeconds: 0 }, nowMs),
    ).toBeNull();
  });

  it("formats the Kyiv reset time", () => {
    expect(formatKyivResetTime("2026-12-15T00:00:00.000Z")).toBe("02:00");
    expect(formatKyivResetTime("not-a-date")).toBeNull();
    expect(formatKyivResetTime(null)).toBeNull();
    expect(formatKyivResetTime(undefined)).toBeNull();
    expect(formatKyivResetTime()).toBeNull();
  });

  it("pluralizes the generation count in Ukrainian", () => {
    expect(formatGenerationCountUk(1)).toBe("1 генерація");
    expect(formatGenerationCountUk(2)).toBe("2 генерації");
    expect(formatGenerationCountUk(4)).toBe("4 генерації");
    expect(formatGenerationCountUk(5)).toBe("5 генерацій");
    expect(formatGenerationCountUk(21)).toBe("21 генерація");
    expect(formatGenerationCountUk(22)).toBe("22 генерації");
    expect(formatGenerationCountUk(30)).toBe("30 генерацій");
    expect(formatGenerationCountUk(0)).toBe("0 генерацій");
    expect(formatGenerationCountUk(11)).toBe("11 генерацій");
  });

  it("builds the exhausted-quota message with remaining and Kyiv time", () => {
    expect(
      formatImageQuotaExhaustedMessage(
        {
          resetAt: "2026-12-15T00:00:00.000Z",
          retryAfterSeconds: 7_200,
          limit: 30,
        },
        Date.parse("2026-12-14T22:00:00.000Z"),
      ),
    ).toBe(
      "Денний ліміт генерації фото вичерпано (30 із 30). Ліміт оновиться через 2 год (о 02:00 за київським часом). Поки що ви можете завантажити власне фото.",
    );
    expect(formatImageQuotaExhaustedMessage({}, nowMs)).toBe(
      "Денний ліміт генерації фото вичерпано. Спробуйте завтра або завантажте власне фото.",
    );
    expect(formatImageQuotaExhaustedMessage(undefined, nowMs)).toBe(
      "Денний ліміт генерації фото вичерпано. Спробуйте завтра або завантажте власне фото.",
    );
  });
});

describe("generateListingPhoto client", () => {
  it("posts consent and note and returns the parsed preview", async () => {
    const fetchMock = stubFetch(() => jsonResponse(preview, 200));

    const result = await generateListingPhoto("lst_1", {
      consent: true,
      note: "глиняний глечик на столі",
    });

    expect(result).toEqual(preview);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/artisan/api/listings/lst_1/media/generate");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      consent: true,
      note: "глиняний глечик на столі",
    });
  });

  it("maps the daily quota 429 to a Ukrainian rate-limited error", async () => {
    stubFetch(() => jsonResponse({ code: "rate_limited" }, 429));

    const error = await generateListingPhoto("lst_1", {
      consent: true,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).status).toBe(429);
    expect((error as ArtisanApiError).code).toBe("rate_limited");
    expect((error as ArtisanApiError).message).toBe(
      "Денний ліміт генерації фото вичерпано. Спробуйте завтра або завантажте власне фото.",
    );
  });

  it("maps a 429 with reset_at to a Ukrainian message with remaining time and Kyiv reset time", async () => {
    const resetAt = new Date(Date.now() + 19_200_000).toISOString();
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            code: "rate_limited",
            message: "Too many requests.",
            reset_at: resetAt,
            retry_after_seconds: 19_200,
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "19200",
            },
          },
        ),
    );

    const error = await generateListingPhoto("lst_1", {
      consent: true,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ArtisanApiError);
    const apiError = error as ArtisanApiError;
    expect(apiError.status).toBe(429);
    expect(apiError.code).toBe("rate_limited");
    expect(apiError.resetAt).toBe(resetAt);
    expect(apiError.retryAfterSeconds).toBe(19_200);
    expect(apiError.message).toContain("Денний ліміт генерації фото вичерпано");
    expect(apiError.message).toContain("5 год 20 хв");
    expect(apiError.message).toContain(
      `(о ${formatKyivResetTime(resetAt)} за київським часом)`,
    );
    expect(apiError.message).toContain(
      "Поки що ви можете завантажити власне фото.",
    );
  });

  it("maps a 429 with only Retry-After to a Ukrainian message and exposes retryAfterSeconds", async () => {
    stubFetch(
      () =>
        new Response(JSON.stringify({ code: "rate_limited" }), {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "900",
          },
        }),
    );

    const error = await generateListingPhoto("lst_1", {
      consent: true,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ArtisanApiError);
    const apiError = error as ArtisanApiError;
    expect(apiError.retryAfterSeconds).toBe(900);
    expect(apiError.resetAt).toBeUndefined();
    expect(apiError.message).toContain("15 хв");
    expect(apiError.message).toContain(
      "Поки що ви можете завантажити власне фото.",
    );
  });

  it("maps a disabled or busy 503 to media_unavailable", async () => {
    stubFetch(() => jsonResponse({ code: "service_unavailable" }, 503));

    const error = await generateListingPhoto("lst_1", {
      consent: true,
    }).catch((caught: unknown) => caught);

    expect((error as ArtisanApiError).code).toBe("media_unavailable");
    expect((error as ArtisanApiError).message).toContain(
      "Генерація фото тимчасово недоступна",
    );
  });

  it("maps a 504 timeout to a clean Ukrainian server error", async () => {
    stubFetch(() => jsonResponse({ code: "gateway_timeout" }, 504));

    const error = await generateListingPhoto("lst_1", {
      consent: true,
    }).catch((caught: unknown) => caught);

    expect((error as ArtisanApiError).status).toBe(504);
    expect((error as ArtisanApiError).message).toContain(
      "зайняла забагато часу",
    );
  });

  it("surfaces an expired session as a 401 ArtisanApiError", async () => {
    stubFetch(() => jsonResponse({ code: "unauthorized" }, 401));

    const error = await generateListingPhoto("lst_1", {
      consent: true,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).status).toBe(401);
    expect((error as ArtisanApiError).code).toBe("unauthorized");
  });
});

describe("attachGeneratedListingPhoto client", () => {
  const generatedMedia = {
    id: "med_gen_1",
    position: 0,
    width: 1024,
    height: 1024,
    source: "generated",
    moderation_status: "ok",
    moderation_advisory: null,
  };

  it("posts the preview and returns the attached generated media", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ media: generatedMedia }, 201),
    );

    const result = await attachGeneratedListingPhoto("lst_1", {
      preview_data_url: preview.preview_data_url,
      preview_token: preview.preview_token,
    });

    expect(result.source).toBe("generated");
    expect(result.moderation_advisory).toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/artisan/api/listings/lst_1/media/generate/attach");
    expect(JSON.parse(String(init.body))).toEqual({
      preview_data_url: preview.preview_data_url,
      preview_token: preview.preview_token,
    });
  });

  it("keeps an optional moderation advisory on attached media", async () => {
    stubFetch(() =>
      jsonResponse(
        {
          media: {
            ...generatedMedia,
            moderation_status: "flagged",
            moderation_advisory: "Фото схоже на інші позиції, перевірте його.",
          },
        },
        201,
      ),
    );

    const result = await attachGeneratedListingPhoto("lst_1", {
      preview_data_url: preview.preview_data_url,
      preview_token: preview.preview_token,
    });

    expect(result.moderation_status).toBe("flagged");
    expect(result.moderation_advisory).toContain("перевірте");
  });

  it("maps an expired preview token to a regenerate prompt", async () => {
    stubFetch(() => jsonResponse({ code: "validation" }, 422));

    const error = await attachGeneratedListingPhoto("lst_1", {
      preview_data_url: preview.preview_data_url,
      preview_token: "expired-token",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).code).toBe("invalid_token");
    expect((error as ArtisanApiError).message).toBe(
      "Термін дії попереднього перегляду минув. Згенеруйте фото ще раз.",
    );
  });
});

describe("image generation BFF routes", () => {
  beforeEach(() => {
    vi.stubEnv("MEDUSA_BACKEND_URL", "http://commerce.test");
  });

  function jsonRouteRequest(path: string, body: unknown, extra = {}) {
    return new NextRequest(`${BASE}${path}`, {
      method: "POST",
      headers: {
        cookie: SESSION_COOKIE,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        ...extra,
      },
      body: JSON.stringify(body),
    });
  }

  it("proxies generate with the artisan token and returns the preview", async () => {
    const fetchMock = stubFetch(() => jsonResponse(preview, 200));

    const response = await generateRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate", {
        consent: true,
        note: "глиняний глечик",
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(preview);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "http://commerce.test/vendor/marketplace/listings/lst_1/media/generate",
    );
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer session-jwt-123",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init.body))).toEqual({
      consent: true,
      note: "глиняний глечик",
    });
  });

  it("rejects generation without consent before calling commerce", async () => {
    const fetchMock = stubFetch(() => jsonResponse(preview, 200));

    const response = await generateRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate", {
        consent: false,
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects cross-site and unknown-listing generation requests", async () => {
    const fetchMock = stubFetch(() => jsonResponse(preview, 200));

    const crossSite = await generateRoute(
      jsonRouteRequest(
        "/artisan/api/listings/lst_1/media/generate",
        { consent: true },
        { "sec-fetch-site": "cross-site" },
      ),
      routeContext("lst_1"),
    );
    expect(crossSite.status).toBe(403);

    const unknown = await generateRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate", {
        consent: true,
      }),
      routeContext("../admin"),
    );
    expect(unknown.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sanitizes upstream quota errors without leaking upstream details", async () => {
    stubFetch(() =>
      jsonResponse(
        {
          code: "quota",
          message: "vendor vnd_secret daily limit",
          accountId: "acc_1",
        },
        429,
      ),
    );

    const response = await generateRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate", {
        consent: true,
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(429);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({
      code: "rate_limited",
      message: "Too many requests.",
    });
  });

  it("forwards sanitized reset_at and retry_after_seconds on 429 and strips raw upstream fields", async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            code: "quota",
            message: "vendor vnd_secret daily limit",
            accountId: "acc_1",
            reset_at: "2026-12-15T00:00:00.000Z",
            retry_after_seconds: 7_200,
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "7200",
            },
          },
        ),
    );

    const response = await generateRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate", {
        consent: true,
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("7200");
    const text = await response.text();
    expect(text).not.toContain("vnd_secret");
    expect(text).not.toContain("acc_1");
    expect(JSON.parse(text) as Record<string, unknown>).toEqual({
      code: "rate_limited",
      message: "Too many requests.",
      reset_at: "2026-12-15T00:00:00.000Z",
      retry_after_seconds: 7_200,
    });
  });

  it("forwards a clamped Retry-After header on 429 without body reset metadata", async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            message: "vendor vnd_secret daily limit",
            accountId: "acc_1",
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "3600",
            },
          },
        ),
    );

    const response = await generateRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate", {
        consent: true,
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("3600");
    const text = await response.text();
    expect(text).not.toContain("vnd_secret");
    expect(JSON.parse(text) as Record<string, unknown>).toEqual({
      code: "rate_limited",
      message: "Too many requests.",
      retry_after_seconds: 3600,
    });
  });

  it("forwards validated vendor_daily_limit on 429 and strips out-of-range values", async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            message: "vendor vnd_secret daily limit",
            reset_at: "2026-12-15T00:00:00.000Z",
            retry_after_seconds: 1200,
            vendor_daily_limit: 45,
          }),
          { status: 429, headers: { "Content-Type": "application/json" } },
        ),
    );

    const response = await generateRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate", {
        consent: true,
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(429);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({
      code: "rate_limited",
      message: "Too many requests.",
      reset_at: "2026-12-15T00:00:00.000Z",
      retry_after_seconds: 1200,
      vendor_daily_limit: 45,
    });

    stubFetch(
      () =>
        new Response(JSON.stringify(body), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        }),
    );
    await expect(
      generateListingPhoto("lst_1", { consent: true }),
    ).rejects.toMatchObject({
      status: 429,
      code: "rate_limited",
      vendorDailyLimit: 45,
      resetAt: "2026-12-15T00:00:00.000Z",
      retryAfterSeconds: 1200,
    });
  });

  it("strips invalid reset_at and retry_after_seconds on 429", async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            message: "vendor vnd_secret daily limit",
            reset_at: "not-an-iso-date",
            retry_after_seconds: 999_999,
          }),
          { status: 429, headers: { "Content-Type": "application/json" } },
        ),
    );

    const response = await generateRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate", {
        consent: true,
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBeNull();
    const text = await response.text();
    expect(text).not.toContain("vnd_secret");
    expect(JSON.parse(text) as Record<string, unknown>).toEqual({
      code: "rate_limited",
      message: "Too many requests.",
    });
  });

  it("maps an unreachable upstream on generate to 504", async () => {
    stubFetch(() => {
      throw new Error("connect ECONNREFUSED");
    });

    const response = await generateRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate", {
        consent: true,
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(504);
  });

  it("proxies attach and returns 201 with the generated media", async () => {
    const media = {
      id: "med_gen_1",
      position: 0,
      width: 1024,
      height: 1024,
      source: "generated",
      moderation_status: "ok",
      moderation_advisory: null,
    };
    const fetchMock = stubFetch(() => jsonResponse({ media }, 201));

    const response = await attachRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate/attach", {
        preview_data_url: preview.preview_data_url,
        preview_token: preview.preview_token,
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as { media: { source?: string } };
    expect(body.media.source).toBe("generated");
    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "http://commerce.test/vendor/marketplace/listings/lst_1/media/generate/attach",
    );
  });

  it("sanitizes an expired preview token from commerce", async () => {
    stubFetch(() =>
      jsonResponse({ code: "preview_expired", token: "secret" }, 422),
    );

    const response = await attachRoute(
      jsonRouteRequest("/artisan/api/listings/lst_1/media/generate/attach", {
        preview_data_url: preview.preview_data_url,
        preview_token: "expired-token",
      }),
      routeContext("lst_1"),
    );

    expect(response.status).toBe(422);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({ code: "validation", message: "Validation failed." });
  });
});
