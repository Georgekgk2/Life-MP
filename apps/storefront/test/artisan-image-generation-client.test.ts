import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as generateRoute } from "../app/artisan/api/listings/[id]/media/generate/route";
import { POST as attachRoute } from "../app/artisan/api/listings/[id]/media/generate/attach/route";
import {
  ArtisanApiError,
  attachGeneratedListingPhoto,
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
