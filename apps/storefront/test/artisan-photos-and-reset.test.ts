import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DELETE as deleteMediaRoute,
  GET as getMediaRoute,
} from "../app/artisan/api/listings/[id]/media/[mediaId]/route";
import { POST as uploadMediaRoute } from "../app/artisan/api/listings/[id]/media/route";
import { POST as requestResetRoute } from "../app/artisan/api/password-reset/request/route";
import { POST as confirmResetRoute } from "../app/artisan/api/password-reset/confirm/route";
import {
  ArtisanApiError,
  confirmArtisanPasswordReset,
  getArtisanListings,
  replaceListing,
  requestArtisanPasswordReset,
  uploadListingPhoto,
  type VendorListing,
} from "../src/lib/artisan-api";
import {
  ARTISAN_SESSION_COOKIE,
  isValidResourceId,
  rejectCrossSiteRequest,
  sanitizeUpstreamErrorResponse,
} from "../src/lib/artisan-bff";
import {
  HEIC_MESSAGE,
  UNSUPPORTED_TYPE_MESSAGE,
  fitPhotoToLimit,
  formatMegabytes,
  getPhotoTypeError,
} from "../src/lib/photo-file";
import {
  artisanForgotPasswordSchema,
  artisanListingExtrasSchema,
  artisanMediaUploadSchema,
  artisanPasswordResetConfirmSchema,
  artisanResetPasswordSchema,
} from "../src/schema/artisan-cabinet";

const BASE = "http://localhost:3100";
const SESSION_COOKIE = `${ARTISAN_SESSION_COOKIE}=session-jwt-123`;
const VALID_RESET_TOKEN = "aaaa.bbbb.cccc";
const MB = 1024 * 1024;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function routeContext<Params extends Record<string, string>>(params: Params) {
  return { params: Promise.resolve(params) };
}

function uploadRequest(file: File | null, extra: File[] = []): NextRequest {
  const form = new FormData();
  if (file) form.append("file", file);
  for (const item of extra) form.append("file", item);
  return new NextRequest(`${BASE}/artisan/api/listings/lst_1/media`, {
    method: "POST",
    headers: { cookie: SESSION_COOKIE },
    body: form,
  });
}

function photoFile(size: number, name = "photo.jpg", type = "image/jpeg") {
  return new File([new Uint8Array(size)], name, { type });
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("artisan BFF guards", () => {
  it("accepts only conservative resource ids", () => {
    expect(isValidResourceId("lst_01J-abc")).toBe(true);
    expect(isValidResourceId("")).toBe(false);
    expect(isValidResourceId("../admin")).toBe(false);
    expect(isValidResourceId("a?b=c")).toBe(false);
    expect(isValidResourceId("x".repeat(129))).toBe(false);
  });

  it("rejects cross-site requests by Sec-Fetch-Site and allows same-origin", () => {
    const cross = new Request(`${BASE}/artisan/api/listings/lst_1/media`, {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(rejectCrossSiteRequest(cross)?.status).toBe(403);

    const sameSite = new Request(`${BASE}/artisan/api/listings/lst_1/media`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-site" },
    });
    expect(rejectCrossSiteRequest(sameSite)?.status).toBe(403);

    const same = new Request(`${BASE}/artisan/api/listings/lst_1/media`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(rejectCrossSiteRequest(same)).toBeNull();
  });

  it("falls back to Origin compared with the visitor host when Sec-Fetch-Site is absent", () => {
    const foreign = new Request(`${BASE}/artisan/api/password-reset/request`, {
      method: "POST",
      headers: { origin: "https://evil.example", host: "life-mp.pp.ua" },
    });
    expect(rejectCrossSiteRequest(foreign)?.status).toBe(403);

    const own = new Request(`${BASE}/artisan/api/password-reset/request`, {
      method: "POST",
      headers: { origin: "https://life-mp.pp.ua", host: "life-mp.pp.ua" },
    });
    expect(rejectCrossSiteRequest(own)).toBeNull();
  });

  it("maps upstream statuses to distinct cabinet error codes", async () => {
    const cases: [number, number, string][] = [
      [409, 409, "conflict"],
      [413, 413, "payload_too_large"],
      [415, 415, "unsupported_media_type"],
      [429, 429, "rate_limited"],
      [503, 503, "service_unavailable"],
      [404, 404, "not_found"],
      [500, 502, "server"],
    ];
    for (const [upstream, status, code] of cases) {
      const res = sanitizeUpstreamErrorResponse(upstream);
      expect(res.status).toBe(status);
      expect((await res.json()).code).toBe(code);
    }
  });

  it("clears the session cookie on upstream 401", () => {
    const res = sanitizeUpstreamErrorResponse(401);
    expect(res.status).toBe(401);
    expect(res.cookies.get(ARTISAN_SESSION_COOKIE)?.value).toBe("");
  });
});

describe("listing photo BFF routes", () => {
  it("rejects an upload without a session cookie before touching upstream", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 500));
    const form = new FormData();
    form.append("file", photoFile(10));
    const req = new NextRequest(`${BASE}/artisan/api/listings/lst_1/media`, {
      method: "POST",
      body: form,
    });
    const res = await uploadMediaRoute(req, routeContext({ id: "lst_1" }));
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a cross-site upload and an invalid listing id", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 500));
    const form = new FormData();
    form.append("file", photoFile(10));
    const crossSite = new NextRequest(
      `${BASE}/artisan/api/listings/lst_1/media`,
      {
        method: "POST",
        headers: { cookie: SESSION_COOKIE, "sec-fetch-site": "cross-site" },
        body: form,
      },
    );
    expect(
      (await uploadMediaRoute(crossSite, routeContext({ id: "lst_1" }))).status,
    ).toBe(403);

    const badId = uploadRequest(photoFile(10));
    expect(
      (await uploadMediaRoute(badId, routeContext({ id: "a..b" }))).status,
    ).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a non-multipart body with 400", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 500));
    const req = new NextRequest(`${BASE}/artisan/api/listings/lst_1/media`, {
      method: "POST",
      headers: { cookie: SESSION_COOKIE, "content-type": "application/json" },
      body: JSON.stringify({ file: "x" }),
    });
    expect(
      (await uploadMediaRoute(req, routeContext({ id: "lst_1" }))).status,
    ).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires exactly one file", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 500));
    const res = await uploadMediaRoute(
      uploadRequest(photoFile(10), [photoFile(10, "second.jpg")]),
      routeContext({ id: "lst_1" }),
    );
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards one image under a neutral name and returns upstream media", async () => {
    let forwarded: FormData | null = null;
    let forwardedAuth: string | null = null;
    const fetchMock = stubFetch((url, init) => {
      expect(url).toBe(
        "http://127.0.0.1:9000/vendor/marketplace/listings/lst_1/media",
      );
      forwarded = init?.body as FormData;
      forwardedAuth = new Headers(init?.headers).get("authorization");
      return jsonResponse(
        { media: { id: "med_1", position: 0, width: 800, height: 600 } },
        201,
      );
    });

    const res = await uploadMediaRoute(
      uploadRequest(photoFile(1234, "../../secret name.jpg")),
      routeContext({ id: "lst_1" }),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(forwardedAuth).toBe("Bearer session-jwt-123");
    const entries = [...(forwarded as unknown as FormData).entries()];
    expect(entries.map(([key]) => key)).toEqual(["file"]);
    const upstreamFile = (forwarded as unknown as FormData).get("file");
    expect(upstreamFile).toBeInstanceOf(File);
    expect((upstreamFile as File).name).toBe("photo");
    expect(res.status).toBe(201);
    expect((await res.json()).media.id).toBe("med_1");
  });

  it("rejects an upload whose declared length is over the cap without reading it", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 500));
    const req = new NextRequest(`${BASE}/artisan/api/listings/lst_1/media`, {
      method: "POST",
      headers: {
        cookie: SESSION_COOKIE,
        "content-type": "multipart/form-data; boundary=x",
        "content-length": String(10 * MB),
      },
      body: "x",
    });
    const res = await uploadMediaRoute(req, routeContext({ id: "lst_1" }));
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a single file over 8 MiB with 413 before upstream", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 500));
    const res = await uploadMediaRoute(
      uploadRequest(photoFile(8 * MB + 1)),
      routeContext({ id: "lst_1" }),
    );
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps upstream storage outage and file rejection to distinct codes", async () => {
    stubFetch(
      () =>
        new Response(JSON.stringify({ type: "media_storage_unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const storage = await uploadMediaRoute(
      uploadRequest(photoFile(10)),
      routeContext({ id: "lst_1" }),
    );
    expect(storage.status).toBe(503);
    expect((await storage.json()).code).toBe("media_storage_unavailable");

    vi.unstubAllGlobals();
    stubFetch(() => jsonResponse({ message: "bad" }, 415));
    const wrongType = await uploadMediaRoute(
      uploadRequest(photoFile(10)),
      routeContext({ id: "lst_1" }),
    );
    expect(wrongType.status).toBe(415);
    expect((await wrongType.json()).code).toBe("unsupported_media_type");
  });

  it("streams a webp photo with private, nosniff headers", async () => {
    const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
    stubFetch(
      () =>
        new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": "image/webp",
            "Content-Length": String(bytes.byteLength),
          },
        }),
    );
    const req = new NextRequest(
      `${BASE}/artisan/api/listings/lst_1/media/med_1`,
      { headers: { cookie: SESSION_COOKIE } },
    );
    const res = await getMediaRoute(
      req,
      routeContext({ id: "lst_1", mediaId: "med_1" }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(res.headers.get("content-disposition")).toBe("inline");
    expect(res.headers.get("content-length")).toBe("8");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  });

  it("never streams a non-image upstream body", async () => {
    stubFetch(
      () =>
        new Response("<html>not an image</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
    );
    const req = new NextRequest(
      `${BASE}/artisan/api/listings/lst_1/media/med_1`,
      { headers: { cookie: SESSION_COOKIE } },
    );
    const res = await getMediaRoute(
      req,
      routeContext({ id: "lst_1", mediaId: "med_1" }),
    );
    expect(res.status).toBe(502);
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("returns 404 for a foreign or missing photo", async () => {
    stubFetch(() => jsonResponse({}, 404));
    const req = new NextRequest(
      `${BASE}/artisan/api/listings/lst_1/media/med_9`,
      { headers: { cookie: SESSION_COOKIE } },
    );
    const res = await getMediaRoute(
      req,
      routeContext({ id: "lst_1", mediaId: "med_9" }),
    );
    expect(res.status).toBe(404);
  });

  it("deletes a photo through upstream DELETE and refuses cross-site deletes", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ id: "med_1", deleted: true }, 200),
    );
    const req = new NextRequest(
      `${BASE}/artisan/api/listings/lst_1/media/med_1`,
      {
        method: "DELETE",
        headers: { cookie: SESSION_COOKIE, "sec-fetch-site": "same-origin" },
      },
    );
    const res = await deleteMediaRoute(
      req,
      routeContext({ id: "lst_1", mediaId: "med_1" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "med_1", deleted: true });
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("DELETE");

    const cross = new NextRequest(
      `${BASE}/artisan/api/listings/lst_1/media/med_1`,
      {
        method: "DELETE",
        headers: { cookie: SESSION_COOKIE, "sec-fetch-site": "cross-site" },
      },
    );
    const blocked = await deleteMediaRoute(
      cross,
      routeContext({ id: "lst_1", mediaId: "med_1" }),
    );
    expect(blocked.status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("password reset BFF routes", () => {
  it("rejects a malformed email without calling upstream", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 201));
    const req = new Request(`${BASE}/artisan/api/password-reset/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    const res = await requestResetRoute(req as NextRequest);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a trimmed, lowercased email upstream and answers neutrally", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 201));
    const req = new Request(`${BASE}/artisan/api/password-reset/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "  Olena@Craft.UA " }),
    });
    const res = await requestResetRoute(req as NextRequest);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(
      /\/auth\/vendor\/emailpass\/reset-password$/,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      identifier: "olena@craft.ua",
    });
  });

  it("hides other upstream failures behind a 503 and keeps 429 visible", async () => {
    stubFetch(() => jsonResponse({}, 500));
    const failed = await requestResetRoute(
      new Request(`${BASE}/artisan/api/password-reset/request`, {
        method: "POST",
        body: JSON.stringify({ email: "a@b.ua" }),
      }) as NextRequest,
    );
    expect(failed.status).toBe(503);

    vi.unstubAllGlobals();
    stubFetch(() => jsonResponse({}, 429));
    const limited = await requestResetRoute(
      new Request(`${BASE}/artisan/api/password-reset/request`, {
        method: "POST",
        body: JSON.stringify({ email: "a@b.ua" }),
      }) as NextRequest,
    );
    expect(limited.status).toBe(429);
    expect((await limited.json()).code).toBe("rate_limited");
  });

  it("confirms with the token as Bearer and only the password in the body", async () => {
    const fetchMock = stubFetch(() => jsonResponse({ success: true }, 200));
    const req = new Request(`${BASE}/artisan/api/password-reset/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        token: VALID_RESET_TOKEN,
        password: "NewStrongPass1",
      }),
    });
    const res = await confirmResetRoute(req as NextRequest);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    // Never log the artisan in automatically: no session cookie is issued.
    expect(res.headers.get("set-cookie")).toBeNull();

    const call = fetchMock.mock.calls[0];
    expect(String(call?.[0])).toMatch(/\/auth\/vendor\/emailpass\/update$/);
    expect(new Headers(call?.[1]?.headers).get("authorization")).toBe(
      `Bearer ${VALID_RESET_TOKEN}`,
    );
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      password: "NewStrongPass1",
    });
  });

  it("returns invalid_token for a malformed or rejected token without clearing the session", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 401));
    const malformed = await confirmResetRoute(
      new Request(`${BASE}/artisan/api/password-reset/confirm`, {
        method: "POST",
        body: JSON.stringify({ token: "bad", password: "NewStrongPass1" }),
      }) as NextRequest,
    );
    expect(malformed.status).toBe(401);
    expect((await malformed.json()).code).toBe("invalid_token");
    expect(fetchMock).not.toHaveBeenCalled();

    const rejected = await confirmResetRoute(
      new Request(`${BASE}/artisan/api/password-reset/confirm`, {
        method: "POST",
        body: JSON.stringify({
          token: VALID_RESET_TOKEN,
          password: "NewStrongPass1",
        }),
      }) as NextRequest,
    );
    expect(rejected.status).toBe(401);
    expect((await rejected.json()).code).toBe("invalid_token");
    expect(rejected.headers.get("set-cookie")).toBeNull();
  });

  it("rejects passwords outside 8-128 characters and extra keys", async () => {
    const fetchMock = stubFetch(() => jsonResponse({}, 200));
    const short = await confirmResetRoute(
      new Request(`${BASE}/artisan/api/password-reset/confirm`, {
        method: "POST",
        body: JSON.stringify({ token: VALID_RESET_TOKEN, password: "short7x" }),
      }) as NextRequest,
    );
    expect(short.status).toBe(400);

    const extra = await confirmResetRoute(
      new Request(`${BASE}/artisan/api/password-reset/confirm`, {
        method: "POST",
        body: JSON.stringify({
          token: VALID_RESET_TOKEN,
          password: "NewStrongPass1",
          email: "x@y.ua",
        }),
      }) as NextRequest,
    );
    expect(extra.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("artisan photo and reset schemas", () => {
  it("normalizes the forgot-password email", () => {
    const parsed = artisanForgotPasswordSchema.safeParse({
      email: "  Olena@Craft.UA ",
    });
    expect(parsed.success && parsed.data.email).toBe("olena@craft.ua");
    expect(artisanForgotPasswordSchema.safeParse({ email: "" }).success).toBe(
      false,
    );
  });

  it("requires matching passwords of 8 to 128 characters", () => {
    const mismatch = artisanResetPasswordSchema.safeParse({
      password: "NewStrongPass1",
      passwordConfirm: "NewStrongPass2",
    });
    expect(mismatch.success).toBe(false);
    expect(
      artisanResetPasswordSchema.safeParse({
        password: "1234567",
        passwordConfirm: "1234567",
      }).success,
    ).toBe(false);
    expect(
      artisanResetPasswordSchema.safeParse({
        password: "a".repeat(129),
        passwordConfirm: "a".repeat(129),
      }).success,
    ).toBe(false);
    expect(
      artisanPasswordResetConfirmSchema.safeParse({
        token: VALID_RESET_TOKEN,
        password: "a".repeat(8),
      }).success,
    ).toBe(true);
  });

  it("treats an older backend as uploads disabled and no photos", () => {
    expect(artisanMediaUploadSchema.parse({}).enabled).toBe(false);
    expect(artisanMediaUploadSchema.parse({}).max_files).toBe(5);
    const extras = artisanListingExtrasSchema.parse({});
    expect(extras.media).toEqual([]);
    expect(extras.latest_decision).toBeNull();
    const broken = artisanListingExtrasSchema.parse({
      media: "not-a-list",
      latest_decision: 42,
    });
    expect(broken.media).toEqual([]);
    expect(broken.latest_decision).toBeNull();
  });
});

describe("photo file helpers", () => {
  const limits = { mime_types: ["image/jpeg", "image/png", "image/webp"] };

  it("explains HEIC files and unsupported types in Ukrainian", () => {
    expect(getPhotoTypeError(photoFile(10, "IMG_0001.HEIC", ""), limits)).toBe(
      HEIC_MESSAGE,
    );
    expect(getPhotoTypeError(photoFile(10, "a.gif", "image/gif"), limits)).toBe(
      UNSUPPORTED_TYPE_MESSAGE,
    );
    expect(
      getPhotoTypeError(photoFile(10, "a.webp", "image/webp"), limits),
    ).toBeNull();
  });

  it("formats megabytes with a comma decimal separator", () => {
    expect(formatMegabytes(8 * MB)).toBe("8 МБ");
    expect(formatMegabytes(1.5 * MB)).toBe("1,5 МБ");
  });

  it("passes small files through and refuses oversized ones that cannot be reduced", async () => {
    const small = photoFile(100);
    expect(await fitPhotoToLimit(small, 8 * MB)).toBe(small);
    // Node has no canvas, so an oversized photo cannot be reduced here.
    expect(await fitPhotoToLimit(photoFile(9 * MB), 8 * MB)).toBeNull();
  });
});

describe("artisan API client for photos and reset", () => {
  const baseListing = {
    id: "lst_1",
    vendor_id: "vnd_1",
    title: "Глечик",
    description: "Опис",
    listing_type: "product",
    category_slug: null,
    price_uah: 500,
    service_format: null,
    duration: null,
    state: "draft",
  } as unknown as VendorListing;

  it("defaults media upload to disabled when the listing feed omits it", async () => {
    stubFetch(() => jsonResponse({ listings: [{ ...baseListing }] }, 200));
    const cabinet = await getArtisanListings();
    expect(cabinet.mediaUpload.enabled).toBe(false);
    expect(cabinet.listings[0]?.media).toEqual([]);
    expect(cabinet.listings[0]?.latest_decision).toBeNull();
  });

  it("keeps loaded photos when a save response omits them", () => {
    const media = [
      {
        id: "med_1",
        position: 0,
        width: 10,
        height: 10,
      },
    ];
    const current = [
      {
        ...baseListing,
        media,
        latest_decision: null,
      } as VendorListing,
    ];
    const next = replaceListing(current, {
      ...baseListing,
      title: "Новий глечик",
    } as never);
    expect(next[0]?.title).toBe("Новий глечик");
    expect(next[0]?.media).toEqual(media);
  });

  it("maps a 503 storage outage on upload to media_unavailable", async () => {
    stubFetch(() => jsonResponse({ type: "media_storage_unavailable" }, 503));
    const error = await uploadListingPhoto("lst_1", photoFile(10)).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).code).toBe("media_unavailable");
  });

  it("maps a rate-limited reset request and an expired reset link", async () => {
    stubFetch(() => jsonResponse({}, 429));
    const limited = await requestArtisanPasswordReset("a@b.ua").catch(
      (caught: unknown) => caught,
    );
    expect((limited as ArtisanApiError).code).toBe("rate_limited");

    vi.unstubAllGlobals();
    stubFetch(() => jsonResponse({}, 401));
    const expired = await confirmArtisanPasswordReset(
      VALID_RESET_TOKEN,
      "NewStrongPass1",
    ).catch((caught: unknown) => caught);
    expect((expired as ArtisanApiError).code).toBe("invalid_token");
  });
});
