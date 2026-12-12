import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as meRoute } from "../app/team/api/me/route";
import { GET as applicationsRoute } from "../app/team/api/applications/route";
import { POST as reviewRoute } from "../app/team/api/applications/[id]/review/route";
import { GET as listingsRoute } from "../app/team/api/listings/route";
import { POST as moderationRoute } from "../app/team/api/listings/[id]/moderation/route";
import { GET as photoRoute } from "../app/team/api/listings/[id]/media/[mediaId]/route";
import { POST as loginRoute } from "../app/team/api/login/route";
import { POST as logoutRoute } from "../app/team/api/logout/route";
import { ARTISAN_SESSION_COOKIE } from "../src/lib/artisan-bff";
import {
  formatListingParticipation,
  formatListingPrice,
  formatListingServiceFormats,
  formatListingVariants,
} from "../src/lib/artisan-listing-display";
import { getTeamListings } from "../src/lib/team-api";
import {
  isSameOriginRequest,
  isTeamPortalEnabled,
  isTeamToken,
  setTeamSessionCookie,
  TEAM_SESSION_COOKIE,
} from "../src/lib/team-bff";
import {
  isTeamResourceId,
  teamApplicationReviewSchema,
  teamListingModerationSchema,
  teamLoginSchema,
  toSafeHttpUrl,
} from "../src/schema/team-portal";

const BACKEND = "http://medusa.test";
const TOKEN = "staff-jwt.part-2_3~4+5/6=";
const ORIGIN = "http://localhost:3100";
const PHOTO_ID = "med_photo_01";
const LISTING_ID = "lst_01";
const APPLICATION_ID = "app_01";

type UpstreamReply = Response | ((init: RequestInit) => Response);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Routes upstream calls by "METHOD path" and records every call. */
function stubUpstream(routes: Record<string, UpstreamReply>) {
  const calls: { method: string; url: string; init: RequestInit }[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url, init: init ?? {} });
      const path = url.slice(BACKEND.length).split("?")[0];
      const reply = routes[`${method} ${path}`];
      if (!reply) {
        return json({ message: `unexpected ${method} ${path}` }, 500);
      }
      return typeof reply === "function" ? reply(init ?? {}) : reply;
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

function request(
  path: string,
  init: {
    method?: "GET" | "POST";
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
): NextRequest {
  const headers: Record<string, string> = {
    host: "localhost:3100",
    ...init.headers,
  };
  if (init.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (init.cookie) {
    headers["cookie"] = init.cookie;
  }
  return new NextRequest(`${ORIGIN}${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
}

/** Same-origin browser POST, as the portal's own fetch() sends it. */
function sameOriginHeaders(): Record<string, string> {
  return { origin: ORIGIN, "sec-fetch-site": "same-origin" };
}

const sessionCookie = `${TEAM_SESSION_COOKIE}=${TOKEN}`;
const staffMe = {
  user: { id: "usr_01", email: "moderator@life.ua" },
  role: "compliance_reviewer",
};

function routeContext<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

beforeEach(() => {
  vi.stubEnv("TEAM_PORTAL_ENABLED", "true");
  vi.stubEnv("MEDUSA_BACKEND_URL", BACKEND);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("team portal gate", () => {
  it("is off unless TEAM_PORTAL_ENABLED is exactly 'true'", () => {
    vi.stubEnv("TEAM_PORTAL_ENABLED", "false");
    expect(isTeamPortalEnabled()).toBe(false);
    vi.stubEnv("TEAM_PORTAL_ENABLED", "TRUE");
    expect(isTeamPortalEnabled()).toBe(false);
    vi.stubEnv("TEAM_PORTAL_ENABLED", "");
    expect(isTeamPortalEnabled()).toBe(false);
    vi.stubEnv("TEAM_PORTAL_ENABLED", "true");
    expect(isTeamPortalEnabled()).toBe(true);
  });

  it("answers every team API route with 404 and never calls upstream when off", async () => {
    vi.stubEnv("TEAM_PORTAL_ENABLED", "false");
    const { fetchMock } = stubUpstream({});
    const cookie = { cookie: sessionCookie };

    const responses = await Promise.all([
      meRoute(request("/team/api/me", { headers: {}, cookie: sessionCookie })),
      applicationsRoute(request("/team/api/applications", cookie)),
      listingsRoute(request("/team/api/listings", cookie)),
      loginRoute(
        request("/team/api/login", {
          method: "POST",
          body: { email: "a@b.ua", password: "x" },
          headers: sameOriginHeaders(),
        }),
      ),
      logoutRoute(
        request("/team/api/logout", {
          method: "POST",
          headers: sameOriginHeaders(),
        }),
      ),
      reviewRoute(
        request(`/team/api/applications/${APPLICATION_ID}/review`, {
          method: "POST",
          body: { status: "approved" },
          cookie: sessionCookie,
          headers: sameOriginHeaders(),
        }),
        routeContext({ id: APPLICATION_ID }),
      ),
      moderationRoute(
        request(`/team/api/listings/${LISTING_ID}/moderation`, {
          method: "POST",
          body: {
            target_state: "approved",
            expected_updated_at: "2026-12-12T12:00:00.000Z",
          },
          cookie: sessionCookie,
          headers: sameOriginHeaders(),
        }),
        routeContext({ id: LISTING_ID }),
      ),
      photoRoute(
        request(`/team/api/listings/${LISTING_ID}/media/${PHOTO_ID}`, {
          cookie: sessionCookie,
        }),
        routeContext({ id: LISTING_ID, mediaId: PHOTO_ID }),
      ),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("team session cookie", () => {
  it("is HttpOnly, SameSite=Strict, scoped to /team and lasts 8 hours", () => {
    const next = NextResponse.json({});
    setTeamSessionCookie(next, TOKEN);

    const cookie = next.cookies.get(TEAM_SESSION_COOKIE);
    expect(cookie?.value).toBe(TOKEN);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("strict");
    expect(cookie?.path).toBe("/team");
    expect(cookie?.maxAge).toBe(60 * 60 * 8);
  });

  it("is marked Secure in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const next = NextResponse.json({});
    setTeamSessionCookie(next, TOKEN);
    expect(next.cookies.get(TEAM_SESSION_COOKIE)?.secure).toBe(true);
  });

  it("uses its own cookie name, not the artisan session cookie", () => {
    expect(TEAM_SESSION_COOKIE).toBe("life_team_session");
    expect(TEAM_SESSION_COOKIE).not.toBe(ARTISAN_SESSION_COOKIE);
  });

  it("accepts only conservative token characters", () => {
    expect(isTeamToken(TOKEN)).toBe(true);
    expect(isTeamToken("")).toBe(false);
    expect(isTeamToken("a b")).toBe(false);
    expect(isTeamToken("a\r\nSet-Cookie: x=1")).toBe(false);
    expect(isTeamToken("x".repeat(3501))).toBe(false);
    expect(isTeamToken(undefined)).toBe(false);
  });
});

describe("team login", () => {
  const credentials = { email: "Moderator@Life.ua", password: "correct-horse" };

  it("verifies the staff role before setting the cookie and never returns the token", async () => {
    const { calls } = stubUpstream({
      "POST /auth/user/emailpass": json({ token: TOKEN }),
      "GET /admin/marketplace/me": json(staffMe),
    });

    const res = await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: credentials,
        headers: sameOriginHeaders(),
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text)).toEqual(staffMe);

    const cookie = res.cookies.get(TEAM_SESSION_COOKIE);
    expect(cookie?.value).toBe(TOKEN);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("strict");
    expect(cookie?.path).toBe("/team");

    // The role check happens upstream before the cookie exists.
    expect(
      calls.map((call) => `${call.method} ${call.url.slice(BACKEND.length)}`),
    ).toEqual(["POST /auth/user/emailpass", "GET /admin/marketplace/me"]);
    const meHeaders = new Headers(calls[1]?.init.headers);
    expect(meHeaders.get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("normalizes the email before sending it upstream", async () => {
    const { calls } = stubUpstream({
      "POST /auth/user/emailpass": json({ token: TOKEN }),
      "GET /admin/marketplace/me": json(staffMe),
    });
    await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: credentials,
        headers: sameOriginHeaders(),
      }),
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      email: "moderator@life.ua",
      password: "correct-horse",
    });
  });

  it("returns the same neutral 401 for a wrong password and for a user without a staff role", async () => {
    stubUpstream({
      "POST /auth/user/emailpass": json(
        { message: "Invalid credentials" },
        401,
      ),
    });
    const wrongPassword = await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: credentials,
        headers: sameOriginHeaders(),
      }),
    );

    stubUpstream({
      "POST /auth/user/emailpass": json({ token: TOKEN }),
      "GET /admin/marketplace/me": json(
        { type: "not_allowed", message: "no role" },
        400,
      ),
    });
    const noRole = await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: credentials,
        headers: sameOriginHeaders(),
      }),
    );

    expect(wrongPassword.status).toBe(401);
    expect(noRole.status).toBe(401);
    expect(await noRole.text()).toEqual(await wrongPassword.text());
    expect(noRole.cookies.get(TEAM_SESSION_COOKIE)?.value ?? "").toBe("");
    expect(noRole.cookies.get(TEAM_SESSION_COOKIE)?.maxAge).toBe(0);
  });

  it("rejects an upstream auth response without a token (for example a redirect shape)", async () => {
    stubUpstream({
      "POST /auth/user/emailpass": json({
        location: "https://idp.example/login",
      }),
    });
    const res = await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: credentials,
        headers: sameOriginHeaders(),
      }),
    );
    expect(res.status).toBe(502);
    expect(res.cookies.get(TEAM_SESSION_COOKIE)?.value).toBeUndefined();
  });

  it("returns 400 for unexpected keys or a missing password without calling upstream", async () => {
    const { fetchMock } = stubUpstream({});
    const extraKey = await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: { ...credentials, role: "platform_admin" },
        headers: sameOriginHeaders(),
      }),
    );
    const noPassword = await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: { email: credentials.email },
        headers: sameOriginHeaders(),
      }),
    );
    expect(extraKey.status).toBe(400);
    expect(noPassword.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps upstream rate limiting to 429 instead of the neutral 401", async () => {
    stubUpstream({
      "POST /auth/user/emailpass": json({ message: "slow down" }, 429),
    });
    const res = await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: credentials,
        headers: sameOriginHeaders(),
      }),
    );
    expect(res.status).toBe(429);
  });

  it("returns 503 when the commerce backend is not configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MEDUSA_BACKEND_URL", "");
    vi.stubEnv("MEDUSA_API_URL", "");
    const { fetchMock } = stubUpstream({});
    const res = await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: credentials,
        headers: sameOriginHeaders(),
      }),
    );
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("team session checks", () => {
  it("returns 401 without a cookie and does not call upstream", async () => {
    const { fetchMock } = stubUpstream({});
    const res = await meRoute(request("/team/api/me"));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 401 for a forged cookie value without calling upstream", async () => {
    const { fetchMock } = stubUpstream({});
    const res = await applicationsRoute(
      request("/team/api/applications", {
        cookie: `${TEAM_SESSION_COOKIE}=a%0D%0Ab`,
      }),
    );
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clears the cookie when the upstream token has expired", async () => {
    stubUpstream({
      "GET /admin/marketplace/me": json({ message: "expired" }, 401),
    });
    const res = await meRoute(
      request("/team/api/me", { cookie: sessionCookie }),
    );
    expect(res.status).toBe(401);
    expect(res.cookies.get(TEAM_SESSION_COOKIE)?.maxAge).toBe(0);
  });

  it("turns a revoked staff role (upstream 400) into 403 for the portal", async () => {
    stubUpstream({
      "GET /admin/marketplace/me": json({ type: "not_allowed" }, 400),
    });
    const res = await meRoute(
      request("/team/api/me", { cookie: sessionCookie }),
    );
    expect(res.status).toBe(403);
  });

  it("returns the staff profile on /me with no token in the body", async () => {
    stubUpstream({ "GET /admin/marketplace/me": json(staffMe) });
    const res = await meRoute(
      request("/team/api/me", { cookie: sessionCookie }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text)).toEqual(staffMe);
  });

  it("logs out and clears the cookie", async () => {
    const res = await logoutRoute(
      request("/team/api/logout", {
        method: "POST",
        headers: sameOriginHeaders(),
        cookie: sessionCookie,
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const cookie = res.cookies.get(TEAM_SESSION_COOKIE);
    expect(cookie?.maxAge).toBe(0);
    expect(cookie?.path).toBe("/team");
  });
});

describe("team CSRF protection", () => {
  it("rejects a cross-site mutating request before any upstream call", async () => {
    const { fetchMock } = stubUpstream({});
    const res = await loginRoute(
      request("/team/api/login", {
        method: "POST",
        body: { email: "a@b.ua", password: "x" },
        headers: {
          origin: "https://evil.example",
          "sec-fetch-site": "cross-site",
        },
      }),
    );
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a mismatched Origin even without Sec-Fetch-Site", async () => {
    const req = request("/team/api/logout", {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
    expect(isSameOriginRequest(req)).toBe(false);
    expect((await logoutRoute(req)).status).toBe(403);
  });

  it("rejects the opaque null origin", () => {
    expect(
      isSameOriginRequest(
        request("/team/api/logout", {
          method: "POST",
          headers: { origin: "null" },
        }),
      ),
    ).toBe(false);
  });

  it("accepts the public host taken from X-Forwarded-Host behind the proxy", () => {
    const req = request("/team/api/logout", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3100",
        "x-forwarded-host": "life-mp.pp.ua",
        origin: "https://life-mp.pp.ua",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(isSameOriginRequest(req)).toBe(true);
  });

  it("does not block reads that carry a cross-site Sec-Fetch-Site", async () => {
    stubUpstream({ "GET /admin/marketplace/me": json(staffMe) });
    const res = await meRoute(
      request("/team/api/me", {
        cookie: sessionCookie,
        headers: { "sec-fetch-site": "cross-site" },
      }),
    );
    expect(res.status).toBe(200);
  });
});

describe("team queue routes", () => {
  it("forwards only whitelisted query parameters upstream", async () => {
    const { calls } = stubUpstream({
      "GET /admin/marketplace/artisan-applications": json({
        artisan_applications: [],
        count: 0,
      }),
    });
    const res = await applicationsRoute(
      request(
        "/team/api/applications?status=pending&limit=20&offset=40&evil=1&x=%0D%0A",
        {
          cookie: sessionCookie,
        },
      ),
    );
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);

    const ok = await applicationsRoute(
      request(
        "/team/api/applications?status=pending&limit=20&offset=40&evil=1",
        {
          cookie: sessionCookie,
        },
      ),
    );
    expect(ok.status).toBe(200);
    const upstreamUrl = new URL(calls[0]?.url ?? "");
    expect(upstreamUrl.pathname).toBe(
      "/admin/marketplace/artisan-applications",
    );
    expect([...upstreamUrl.searchParams.keys()].sort()).toEqual([
      "limit",
      "offset",
      "status",
    ]);
    expect(upstreamUrl.searchParams.get("status")).toBe("pending");
  });

  it("rejects an unknown status filter and out-of-range pagination", async () => {
    const { fetchMock } = stubUpstream({});
    const badStatus = await applicationsRoute(
      request("/team/api/applications?status=published", {
        cookie: sessionCookie,
      }),
    );
    const badLimit = await listingsRoute(
      request("/team/api/listings?limit=500", { cookie: sessionCookie }),
    );
    const badOffset = await listingsRoute(
      request("/team/api/listings?offset=-1", { cookie: sessionCookie }),
    );
    expect(badStatus.status).toBe(400);
    expect(badLimit.status).toBe(400);
    expect(badOffset.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("applies the default page size of 20 when no limit is given", async () => {
    const { calls } = stubUpstream({
      "GET /admin/marketplace/listings": json({ listings: [], count: 0 }),
    });
    await listingsRoute(
      request("/team/api/listings", { cookie: sessionCookie }),
    );
    expect(new URL(calls[0]?.url ?? "").searchParams.get("limit")).toBe("20");
  });

  it("rejects ids that could change the upstream path", async () => {
    const { fetchMock } = stubUpstream({});
    const traversal = await reviewRoute(
      request("/team/api/applications/x/review", {
        method: "POST",
        body: { status: "approved" },
        cookie: sessionCookie,
        headers: sameOriginHeaders(),
      }),
      routeContext({ id: "..%2Fadmin" }),
    );
    const dots = await moderationRoute(
      request("/team/api/listings/x/moderation", {
        method: "POST",
        body: {
          target_state: "approved",
          expected_updated_at: "2026-12-12T12:00:00.000Z",
        },
        cookie: sessionCookie,
        headers: sameOriginHeaders(),
      }),
      routeContext({ id: "../secret" }),
    );
    const photo = await photoRoute(
      request("/team/api/listings/x/media/y", { cookie: sessionCookie }),
      routeContext({ id: LISTING_ID, mediaId: "a?b" }),
    );
    expect(traversal.status).toBe(400);
    expect(dots.status).toBe(400);
    expect(photo.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("validates the review body before calling upstream", async () => {
    const { fetchMock } = stubUpstream({});
    const res = await reviewRoute(
      request(`/team/api/applications/${APPLICATION_ID}/review`, {
        method: "POST",
        body: { status: "pending" },
        cookie: sessionCookie,
        headers: sameOriginHeaders(),
      }),
      routeContext({ id: APPLICATION_ID }),
    );
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards a valid application review and maps upstream 409 to conflict", async () => {
    const { calls } = stubUpstream({
      [`POST /admin/marketplace/artisan-applications/${APPLICATION_ID}/review`]:
        json({
          artisan_application: { id: APPLICATION_ID },
          notification: "queued",
        }),
    });
    const ok = await reviewRoute(
      request(`/team/api/applications/${APPLICATION_ID}/review`, {
        method: "POST",
        body: { status: "approved", reviewer_notes: "Перевірено" },
        cookie: sessionCookie,
        headers: sameOriginHeaders(),
      }),
      routeContext({ id: APPLICATION_ID }),
    );
    expect(ok.status).toBe(200);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      status: "approved",
      reviewer_notes: "Перевірено",
    });

    stubUpstream({
      [`POST /admin/marketplace/artisan-applications/${APPLICATION_ID}/review`]:
        json({ message: "already decided" }, 409),
    });
    const conflict = await reviewRoute(
      request(`/team/api/applications/${APPLICATION_ID}/review`, {
        method: "POST",
        body: { status: "approved" },
        cookie: sessionCookie,
        headers: sameOriginHeaders(),
      }),
      routeContext({ id: APPLICATION_ID }),
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.text()).not.toContain("already decided");
  });

  it("requires a rationale for changes_requested and rejected listings", async () => {
    const { fetchMock } = stubUpstream({});
    for (const target_state of ["changes_requested", "rejected"]) {
      const res = await moderationRoute(
        request(`/team/api/listings/${LISTING_ID}/moderation`, {
          method: "POST",
          body: { target_state, rationale: "   " },
          cookie: sessionCookie,
          headers: sameOriginHeaders(),
        }),
        routeContext({ id: LISTING_ID }),
      );
      expect(res.status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards an approval without a rationale", async () => {
    const { calls } = stubUpstream({
      [`POST /admin/marketplace/listings/${LISTING_ID}/moderation`]: json({
        listing: { id: LISTING_ID },
        decision: { to_state: "approved" },
        notification: "skipped",
      }),
    });
    const res = await moderationRoute(
      request(`/team/api/listings/${LISTING_ID}/moderation`, {
        method: "POST",
        body: {
          target_state: "approved",
          expected_updated_at: "2026-12-12T12:00:00.000Z",
        },
        cookie: sessionCookie,
        headers: sameOriginHeaders(),
      }),
      routeContext({ id: LISTING_ID }),
    );
    expect(res.status).toBe(200);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      target_state: "approved",
      expected_updated_at: "2026-12-12T12:00:00.000Z",
    });
  });

  it("maps upstream 429 on the listing queue to rate_limited", async () => {
    stubUpstream({
      "GET /admin/marketplace/listings": json({ message: "slow" }, 429),
    });
    const res = await listingsRoute(
      request("/team/api/listings", { cookie: sessionCookie }),
    );
    expect(res.status).toBe(429);
  });
});

describe("team photo proxy", () => {
  const photoPath = `/admin/marketplace/listings/${LISTING_ID}/media/${PHOTO_ID}/content`;

  it("streams webp bytes with nosniff and private caching", async () => {
    stubUpstream({
      [`GET ${photoPath}`]: new Response(new Uint8Array([82, 73, 70, 70]), {
        status: 200,
        headers: { "Content-Type": "image/webp; charset=binary" },
      }),
    });
    const res = await photoRoute(
      request(`/team/api/listings/${LISTING_ID}/media/${PHOTO_ID}`, {
        cookie: sessionCookie,
      }),
      routeContext({ id: LISTING_ID, mediaId: PHOTO_ID }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(res.headers.get("content-disposition")).toBe("inline");
  });

  it("refuses to proxy anything that is not a photo", async () => {
    stubUpstream({
      [`GET ${photoPath}`]: new Response("<script>alert(1)</script>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    });
    const res = await photoRoute(
      request(`/team/api/listings/${LISTING_ID}/media/${PHOTO_ID}`, {
        cookie: sessionCookie,
      }),
      routeContext({ id: LISTING_ID, mediaId: PHOTO_ID }),
    );
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("<script>");
  });

  it("requires a session", async () => {
    const { fetchMock } = stubUpstream({});
    const res = await photoRoute(
      request(`/team/api/listings/${LISTING_ID}/media/${PHOTO_ID}`),
      routeContext({ id: LISTING_ID, mediaId: PHOTO_ID }),
    );
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("team schemas", () => {
  it("retains moderation listing details and normalizes legacy service formats", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          count: 3,
          listings: [
            {
              id: LISTING_ID,
              updated_at: "2026-12-12T12:00:00.000Z",
              listing_type: "service",
              category_slug: "tilesni-praktyky",
              service_formats: ["online", "on_site"],
              service_format: "offline_studio",
              service_participation: ["individual", "group"],
              min_participants: 2,
              max_participants: 6,
              price_uah: 1500,
              price_unit: "per_person",
            },
            {
              id: "lst_legacy",
              updated_at: "2026-12-12T12:00:00.000Z",
              listing_type: "service",
              service_format: "offline_studio",
            },
            {
              id: "lst_product",
              updated_at: "2026-12-12T12:00:00.000Z",
              listing_type: "product",
              category_slug: "svichky-i-aromaty",
              price_variants: [
                { label: "10 мл", price_uah: 250 },
                { label: "30 мл", price_uah: 500 },
              ],
            },
          ],
        }),
      ),
    );

    try {
      const { items } = await getTeamListings(undefined);
      const [service, legacy, product] = items;
      if (!service || !legacy || !product)
        throw new Error("Missing listing fixture");
      expect(service.category_slug).toBe("tilesni-praktyky");
      expect(formatListingServiceFormats(service)).toBe(
        "Онлайн · Виїзна послуга",
      );
      expect(formatListingParticipation(service)).toBe(
        "Індивідуально · У групі (2–6 осіб)",
      );
      expect(formatListingPrice(service)?.replace(/\u00a0/g, " ")).toBe(
        "1 500 ₴ / за 1 людину",
      );
      expect(formatListingServiceFormats(legacy)).toBe("Офлайн у майстерні");
      expect(formatListingVariants(product)).toBe(
        "10 мл — 250 ₴ · 30 мл — 500 ₴",
      );
      expect(formatListingPrice(product)).toBe("від 250 ₴");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects login payloads with extra keys", () => {
    expect(
      teamLoginSchema.safeParse({ email: "a@b.ua", password: "x", extra: 1 })
        .success,
    ).toBe(false);
  });

  it("only accepts the review statuses the commerce API knows", () => {
    expect(
      teamApplicationReviewSchema.safeParse({ status: "under_review" }).success,
    ).toBe(true);
    expect(
      teamApplicationReviewSchema.safeParse({ status: "pending" }).success,
    ).toBe(false);
    expect(
      teamApplicationReviewSchema.safeParse({
        status: "approved",
        reviewer_notes: "x".repeat(1001),
      }).success,
    ).toBe(false);
  });

  it("requires a rationale only for the two states that show one to the artisan", () => {
    const updatedAt = "2026-12-12T12:00:00.000Z";
    expect(
      teamListingModerationSchema.safeParse({
        target_state: "approved",
        expected_updated_at: updatedAt,
      }).success,
    ).toBe(true);
    expect(
      teamListingModerationSchema.safeParse({
        target_state: "under_review",
        expected_updated_at: updatedAt,
      }).success,
    ).toBe(true);
    expect(
      teamListingModerationSchema.safeParse({
        target_state: "changes_requested",
        expected_updated_at: updatedAt,
      }).success,
    ).toBe(false);
    expect(
      teamListingModerationSchema.safeParse({
        target_state: "rejected",
        expected_updated_at: updatedAt,
      }).success,
    ).toBe(false);
    expect(
      teamListingModerationSchema.safeParse({
        target_state: "rejected",
        rationale: "Не відповідає.",
        expected_updated_at: updatedAt,
      }).success,
    ).toBe(true);
  });

  it("uses a conservative id charset", () => {
    expect(isTeamResourceId("lst_01-abc")).toBe(true);
    expect(isTeamResourceId("../x")).toBe(false);
    expect(isTeamResourceId("")).toBe(false);
    expect(isTeamResourceId("a".repeat(129))).toBe(false);
  });

  it("only turns http(s) portfolio links into hrefs", () => {
    expect(toSafeHttpUrl("https://portfolio.example/work")).toBe(
      "https://portfolio.example/work",
    );
    expect(toSafeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(toSafeHttpUrl("data:text/html,hi")).toBeNull();
    expect(toSafeHttpUrl("not a url")).toBeNull();
    expect(toSafeHttpUrl(null)).toBeNull();
  });
});
