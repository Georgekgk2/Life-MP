import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as buyerReviewRoute } from "../app/inquiry/api/review/route";
import { GET as teamListingReviewsRoute } from "../app/team/api/listing-reviews/route";
import { POST as teamListingReviewModerationRoute } from "../app/team/api/listing-reviews/[id]/moderation/route";
import {
  InquiryApiError,
  submitBuyerServiceReview,
} from "../src/lib/inquiry-api";
import {
  isServiceReviewsEnabled,
  LIFE_BUYER_THREAD_COOKIE,
} from "../src/lib/inquiry-bff";
import { TEAM_SESSION_COOKIE } from "../src/lib/team-bff";
import {
  fetchTeamServiceReviews,
  moderateTeamServiceReview,
} from "../src/lib/team-reviews-api";
import { fetchPublicListingServiceReviews } from "../src/showcase/server";
import {
  adminServiceReviewSchema,
  buyerInquiryThreadSchema,
  buyerOwnReviewSchema,
  buyerReviewStateSchema,
  publicServiceReviewSchema,
  ratingSummarySchema,
  type AdminServiceReview,
  type BuyerInquiryThread,
  type BuyerOwnReview,
} from "../src/schema/inquiry-chat";

const BACKEND = "http://medusa.test";
const ORIGIN = "http://localhost:3100";
// Low-entropy tokens so secret scanners never flag these fixtures.
const TOKEN = "a".repeat(43);
const LEAK_MARKER = "upstream-body-must-not-leak";
const LISTING_ID = "lst_01";
const REVIEW_ID = "rev_01";

const buyerCookie = `${LIFE_BUYER_THREAD_COOKIE}=${TOKEN}`;
const teamCookie = `${TEAM_SESSION_COOKIE}=${TOKEN}`;
const sameOrigin = { "sec-fetch-site": "same-origin" };
const crossSite = { "sec-fetch-site": "cross-site" };

const ownReview: BuyerOwnReview = {
  id: REVIEW_ID,
  rating: 5,
  body: "Майстер виконав усе вчасно та охайно.",
  author_display_name: "Олена",
  moderation_status: "pending",
  created_at: "2026-12-14T10:00:00.000Z",
  published_at: null,
};

const adminReview: AdminServiceReview = {
  id: REVIEW_ID,
  listing_id: LISTING_ID,
  listing_title: "Ремонт кераміки",
  vendor_id: "ven_01",
  vendor_name: "Майстерня «Глина»",
  inquiry_id: "inq_01",
  rating: 5,
  body: "Майстер виконав усе вчасно та охайно.",
  author_display_name: "Олена",
  moderation_status: "pending",
  moderation_reason: null,
  compliance_flags: null,
  created_at: "2026-12-14T10:00:00.000Z",
  published_at: null,
  moderated_by: null,
  moderated_at: null,
};

const publicReview = {
  id: REVIEW_ID,
  rating: 5,
  body: "Майстер виконав усе вчасно та охайно.",
  author_display_name: "Олена",
  published_at: "2026-12-14T11:00:00.000Z",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init: init ?? {} });
      return handler(url, init);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

function initHeaders(init: RequestInit): Headers {
  return new Headers(init.headers ?? {});
}

function bffRequest(
  path: string,
  options: {
    method?: "GET" | "POST";
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
): NextRequest {
  const headers: Record<string, string> = {
    host: "localhost:3100",
    ...options.headers,
  };
  let bodyString: string | undefined;
  if (options.body !== undefined) {
    bodyString = JSON.stringify(options.body);
    headers["content-type"] = "application/json";
  }
  if (options.cookie) {
    headers["cookie"] = options.cookie;
  }
  return new NextRequest(`${ORIGIN}${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(bodyString !== undefined ? { body: bodyString } : {}),
  });
}

function routeContext<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

beforeEach(() => {
  vi.stubEnv("INQUIRY_CHAT_ENABLED", "true");
  vi.stubEnv("SERVICE_REVIEWS_ENABLED", "true");
  vi.stubEnv("TEAM_PORTAL_ENABLED", "true");
  vi.stubEnv("MEDUSA_BACKEND_URL", BACKEND);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("service reviews feature gate", () => {
  it("requires both SERVICE_REVIEWS_ENABLED and the inquiry chat flag", () => {
    expect(
      isServiceReviewsEnabled({
        SERVICE_REVIEWS_ENABLED: "true",
        INQUIRY_CHAT_ENABLED: "true",
      }),
    ).toBe(true);
    expect(
      isServiceReviewsEnabled({
        SERVICE_REVIEWS_ENABLED: "true",
        INQUIRY_CHAT_ENABLED: "false",
      }),
    ).toBe(false);
    expect(
      isServiceReviewsEnabled({
        SERVICE_REVIEWS_ENABLED: "false",
        INQUIRY_CHAT_ENABLED: "true",
      }),
    ).toBe(false);
    expect(isServiceReviewsEnabled({})).toBe(false);
  });
});

describe("service review schemas", () => {
  it("defaults a sparse buyer review state to disabled", () => {
    expect(buyerReviewStateSchema.parse({})).toEqual({
      enabled: false,
      eligible: false,
      reason: "disabled",
      existing_review: null,
    });
  });

  it("keeps buyer threads backwards-compatible without review_state", () => {
    const thread: BuyerInquiryThread = {
      id: "inq_01",
      listing_id: LISTING_ID,
      listing_title: "Ремонт кераміки",
      listing_type: "service",
      vendor_name: "Майстерня «Глина»",
      buyer_name: "Олена",
      quote_label: null,
      quote_price_uah: null,
      status: "completed",
      completed_at: "2026-12-14T09:00:00.000Z",
      last_message_at: "2026-12-14T10:00:00.000Z",
      messages: [],
    };
    const parsed = buyerInquiryThreadSchema.parse(thread);
    expect(parsed.review_state).toBeUndefined();

    const withState = buyerInquiryThreadSchema.parse({
      ...thread,
      review_state: {
        enabled: true,
        eligible: true,
        reason: "ok",
        existing_review: ownReview,
      },
    });
    expect(withState.review_state?.existing_review?.id).toBe(REVIEW_ID);
  });

  it("rejects out-of-range ratings and empty summaries", () => {
    expect(
      buyerOwnReviewSchema.safeParse({ ...ownReview, rating: 0 }).success,
    ).toBe(false);
    expect(
      buyerOwnReviewSchema.safeParse({ ...ownReview, rating: 6 }).success,
    ).toBe(false);
    expect(
      buyerOwnReviewSchema.safeParse({ ...ownReview, rating: 4.5 }).success,
    ).toBe(false);
    expect(
      ratingSummarySchema.safeParse({ average_rating: 0, review_count: 3 })
        .success,
    ).toBe(false);
    expect(
      ratingSummarySchema.safeParse({ average_rating: 5, review_count: 0 })
        .success,
    ).toBe(false);
    expect(
      ratingSummarySchema.safeParse({ average_rating: 4.8, review_count: 12 })
        .success,
    ).toBe(true);
    expect(publicServiceReviewSchema.safeParse(publicReview).success).toBe(
      true,
    );
  });

  it("defaults optional admin review fields instead of failing the queue", () => {
    const parsed = adminServiceReviewSchema.parse({
      id: REVIEW_ID,
      listing_id: LISTING_ID,
      vendor_id: "ven_01",
      inquiry_id: "inq_01",
      rating: 4,
      body: "Гарна робота",
      author_display_name: "Олена",
      moderation_status: "pending",
      created_at: "2026-12-14T10:00:00.000Z",
    });
    expect(parsed.listing_title).toBe("");
    expect(parsed.vendor_name).toBe("");
    expect(parsed.moderation_reason).toBeNull();
    expect(parsed.compliance_flags).toBeNull();
    expect(parsed.published_at).toBeNull();
  });
});

describe("buyer review BFF (POST /inquiry/api/review)", () => {
  const validBody = {
    rating: 5,
    body: "Майстер виконав усе вчасно та охайно.",
    display_name: "Олена",
  };

  it("forwards the review with the thread token and returns 201 no-store", async () => {
    const { calls } = stubFetch((url) =>
      url === `${BACKEND}/public/inquiry/thread/review`
        ? json({ review: ownReview }, 201)
        : json({}, 500),
    );

    const res = await buyerReviewRoute(
      bffRequest("/inquiry/api/review", {
        method: "POST",
        body: validBody,
        cookie: buyerCookie,
        headers: sameOrigin,
      }),
    );

    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ review: ownReview });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BACKEND}/public/inquiry/thread/review`);
    expect(initHeaders(calls[0]?.init ?? {}).get("x-buyer-thread-token")).toBe(
      TOKEN,
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(validBody);
  });

  it("answers 404 without upstream when the feature or chat is off", async () => {
    const { fetchMock } = stubFetch(() => json({ review: ownReview }, 201));

    vi.stubEnv("SERVICE_REVIEWS_ENABLED", "false");
    const reviewsOff = await buyerReviewRoute(
      bffRequest("/inquiry/api/review", {
        method: "POST",
        body: validBody,
        cookie: buyerCookie,
        headers: sameOrigin,
      }),
    );
    expect(reviewsOff.status).toBe(404);

    vi.stubEnv("SERVICE_REVIEWS_ENABLED", "true");
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "false");
    const chatOff = await buyerReviewRoute(
      bffRequest("/inquiry/api/review", {
        method: "POST",
        body: validBody,
        cookie: buyerCookie,
        headers: sameOrigin,
      }),
    );
    expect(chatOff.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects cross-site requests with 403 before upstream", async () => {
    const { fetchMock } = stubFetch(() => json({ review: ownReview }, 201));
    const res = await buyerReviewRoute(
      bffRequest("/inquiry/api/review", {
        method: "POST",
        body: validBody,
        cookie: buyerCookie,
        headers: crossSite,
      }),
    );
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 404 when the buyer thread cookie is missing", async () => {
    const { fetchMock } = stubFetch(() => json({ review: ownReview }, 201));
    const res = await buyerReviewRoute(
      bffRequest("/inquiry/api/review", {
        method: "POST",
        body: validBody,
        headers: sameOrigin,
      }),
    );
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects invalid rating/body before upstream", async () => {
    const { fetchMock } = stubFetch(() => json({ review: ownReview }, 201));
    const res = await buyerReviewRoute(
      bffRequest("/inquiry/api/review", {
        method: "POST",
        body: { rating: 6, body: "Задоволено" },
        cookie: buyerCookie,
        headers: sameOrigin,
      }),
    );
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards an allowlisted 409 code and strips raw upstream text", async () => {
    stubFetch(() =>
      json({ code: "review_exists", detail: LEAK_MARKER, token: TOKEN }, 409),
    );
    const res = await buyerReviewRoute(
      bffRequest("/inquiry/api/review", {
        method: "POST",
        body: validBody,
        cookie: buyerCookie,
        headers: sameOrigin,
      }),
    );
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ code: "review_exists" });
    expect(text).not.toContain(LEAK_MARKER);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("detail");
  });

  it("collapses a non-allowlisted 409 code to the generic conflict", async () => {
    stubFetch(() => json({ code: "weird_upstream", detail: LEAK_MARKER }, 409));
    const res = await buyerReviewRoute(
      bffRequest("/inquiry/api/review", {
        method: "POST",
        body: validBody,
        cookie: buyerCookie,
        headers: sameOrigin,
      }),
    );
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ code: "conflict" });
    expect(text).not.toContain(LEAK_MARKER);
    expect(text).not.toContain("weird_upstream");
  });

  it("sanitizes 404/422/429 upstream errors", async () => {
    const cases: [number, number][] = [
      [404, 404],
      [422, 422],
      [429, 429],
    ];
    for (const [upstreamStatus, expectedStatus] of cases) {
      stubFetch(() => json({ detail: LEAK_MARKER }, upstreamStatus));
      const res = await buyerReviewRoute(
        bffRequest("/inquiry/api/review", {
          method: "POST",
          body: validBody,
          cookie: buyerCookie,
          headers: sameOrigin,
        }),
      );
      expect(res.status).toBe(expectedStatus);
      expect(await res.text()).not.toContain(LEAK_MARKER);
    }
  });
});

describe("submitBuyerServiceReview client helper", () => {
  it("posts the rating/body and returns the validated own review", async () => {
    const { calls } = stubFetch(() => json({ review: ownReview }, 201));
    const review = await submitBuyerServiceReview({
      rating: 5,
      body: "Майстер виконав усе вчасно та охайно.",
      display_name: "Олена",
    });
    expect(review).toEqual(ownReview);
    expect(calls[0]?.url).toBe("/inquiry/api/review");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.credentials).toBe("include");
  });

  it("maps every allowlisted 409 code to an accurate Ukrainian message", async () => {
    const cases: [string, string][] = [
      ["inquiry_not_completed", "після підтвердження надання послуги"],
      ["review_window_closed", "Термін для відгуку вже минув"],
      ["service_only", "лише для послуг"],
      ["review_exists", "Ви вже залишили відгук"],
      ["self_review_forbidden", "власну послугу"],
    ];
    for (const [code, fragment] of cases) {
      stubFetch(() => json({ code, detail: LEAK_MARKER }, 409));
      const error = await submitBuyerServiceReview({
        rating: 4,
        body: "Гарна робота, дякую!",
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(InquiryApiError);
      expect(error).toMatchObject({ status: 409, code });
      expect((error as InquiryApiError).message).toContain(fragment);
      expect((error as InquiryApiError).message).not.toContain(LEAK_MARKER);
    }
  });

  it("maps 422/429/404 to validation, rate_limited and not_found", async () => {
    const cases: [number, string, string][] = [
      [422, "validation", "Перевірте оцінку та текст відгуку"],
      [429, "rate_limited", "Забагато спроб"],
      [404, "not_found", "недоступні"],
    ];
    for (const [status, code, fragment] of cases) {
      stubFetch(() => json({ detail: LEAK_MARKER }, status));
      const error = await submitBuyerServiceReview({
        rating: 4,
        body: "Гарна робота, дякую!",
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(InquiryApiError);
      expect(error).toMatchObject({ status, code });
      expect((error as InquiryApiError).message).toContain(fragment);
      expect((error as InquiryApiError).message).not.toContain(LEAK_MARKER);
    }
  });
});

describe("team service review routes and client helpers", () => {
  it("GET forwards status with the team session token", async () => {
    const { calls } = stubFetch(() => json({ reviews: [adminReview] }));
    const res = await teamListingReviewsRoute(
      bffRequest("/team/api/listing-reviews?status=pending", {
        cookie: teamCookie,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reviews: [adminReview] });
    const upstreamUrl = new URL(calls[0]?.url ?? "");
    expect(upstreamUrl.pathname).toBe("/admin/marketplace/listing-reviews");
    expect(upstreamUrl.searchParams.get("status")).toBe("pending");
    expect(initHeaders(calls[0]?.init ?? {}).get("authorization")).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  it("GET rejects an unknown moderation status before upstream", async () => {
    const { fetchMock } = stubFetch(() => json({ reviews: [] }));
    const res = await teamListingReviewsRoute(
      bffRequest("/team/api/listing-reviews?status=bogus", {
        cookie: teamCookie,
      }),
    );
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POST moderation rejects cross-site and malformed ids, forwards same-origin", async () => {
    const { calls, fetchMock } = stubFetch(() =>
      json({ review: { ...adminReview, moderation_status: "approved" } }),
    );

    const cross = await teamListingReviewModerationRoute(
      bffRequest(`/team/api/listing-reviews/${REVIEW_ID}/moderation`, {
        method: "POST",
        body: { target_status: "approved", rationale: "Все гаразд" },
        cookie: teamCookie,
        headers: crossSite,
      }),
      routeContext({ id: REVIEW_ID }),
    );
    expect(cross.status).toBe(403);

    const badId = await teamListingReviewModerationRoute(
      bffRequest("/team/api/listing-reviews/bad%20id/moderation", {
        method: "POST",
        body: { target_status: "approved" },
        cookie: teamCookie,
        headers: sameOrigin,
      }),
      routeContext({ id: "bad id" }),
    );
    expect(badId.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();

    const res = await teamListingReviewModerationRoute(
      bffRequest(`/team/api/listing-reviews/${REVIEW_ID}/moderation`, {
        method: "POST",
        body: { target_status: "approved", rationale: "Все гаразд" },
        cookie: teamCookie,
        headers: sameOrigin,
      }),
      routeContext({ id: REVIEW_ID }),
    );
    expect(res.status).toBe(200);
    expect(calls[0]?.url).toBe(
      `${BACKEND}/admin/marketplace/listing-reviews/${REVIEW_ID}/moderation`,
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      target_status: "approved",
      rationale: "Все гаразд",
    });
  });

  it("fetchTeamServiceReviews builds the status query and drops malformed items", async () => {
    const { calls } = stubFetch(() =>
      json({ reviews: [adminReview, { id: "broken" }] }),
    );
    const reviews = await fetchTeamServiceReviews("pending");
    expect(reviews).toEqual([adminReview]);
    expect(calls[0]?.url).toBe("/team/api/listing-reviews?status=pending");
  });

  it("fetchTeamServiceReviews omits the query without a status", async () => {
    const { calls } = stubFetch(() => json([adminReview]));
    const reviews = await fetchTeamServiceReviews();
    expect(reviews).toEqual([adminReview]);
    expect(calls[0]?.url).toBe("/team/api/listing-reviews");
  });

  it("moderateTeamServiceReview posts the decision and validates the review", async () => {
    const { calls } = stubFetch(() =>
      json({ review: { ...adminReview, moderation_status: "hidden" } }),
    );
    const review = await moderateTeamServiceReview(REVIEW_ID, {
      target_status: "hidden",
      rationale: "Образа в тексті",
    });
    expect(review.moderation_status).toBe("hidden");
    expect(calls[0]?.url).toBe(
      `/team/api/listing-reviews/${REVIEW_ID}/moderation`,
    );
    expect(calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      target_status: "hidden",
      rationale: "Образа в тексті",
    });
  });

  it("moderateTeamServiceReview accepts a bare review object too", async () => {
    stubFetch(() => json({ ...adminReview, moderation_status: "approved" }));
    const review = await moderateTeamServiceReview(REVIEW_ID, {
      target_status: "approved",
      rationale: "Текст відповідає правилам",
    });
    expect(review.moderation_status).toBe("approved");
  });
});

describe("fetchPublicListingServiceReviews", () => {
  it("returns null without calling upstream when the feature is off", async () => {
    vi.stubEnv("SERVICE_REVIEWS_ENABLED", "false");
    const { fetchMock } = stubFetch(() => json({ reviews: [publicReview] }));
    expect(await fetchPublicListingServiceReviews(LISTING_ID)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches and validates published reviews plus the rating summary", async () => {
    const { calls } = stubFetch(() =>
      json({
        reviews: [publicReview, { id: "broken" }],
        rating_summary: { average_rating: 4.8, review_count: 12 },
      }),
    );
    const result = await fetchPublicListingServiceReviews(LISTING_ID);
    expect(result).toEqual({
      reviews: [publicReview],
      rating_summary: { average_rating: 4.8, review_count: 12 },
    });
    expect(calls[0]?.url).toBe(
      `${BACKEND}/public/showcase/listings/${LISTING_ID}/reviews`,
    );
  });

  it("fails open to null on upstream errors and network failures", async () => {
    stubFetch(() => json({ detail: LEAK_MARKER }, 500));
    expect(await fetchPublicListingServiceReviews(LISTING_ID)).toBeNull();

    stubFetch(() => {
      throw new Error("socket closed");
    });
    expect(await fetchPublicListingServiceReviews(LISTING_ID)).toBeNull();
  });

  it("keeps reviews when the summary is missing or empty", async () => {
    stubFetch(() =>
      json({
        reviews: [publicReview],
        rating_summary: { average_rating: 5, review_count: 0 },
      }),
    );
    const result = await fetchPublicListingServiceReviews(LISTING_ID);
    expect(result?.reviews).toEqual([publicReview]);
    expect(result?.rating_summary).toBeNull();
  });
});
