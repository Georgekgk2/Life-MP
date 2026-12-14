import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GET as insightsGet,
  POST as insightsPost,
} from "../app/artisan/api/ai/insights/route";
import {
  ArtisanApiError,
  fetchArtisanAiInsights,
  generateArtisanAiInsights,
} from "../src/lib/artisan-api";
import { ARTISAN_SESSION_COOKIE } from "../src/lib/artisan-bff";
import { artisanAiInsightsResponseSchema } from "../src/schema/artisan-cabinet";

const BASE = "http://localhost:3100";
const SESSION_COOKIE = `${ARTISAN_SESSION_COOKIE}=session-jwt-123`;

const insightsPayload = {
  run: {
    id: "run_1",
    day_utc: "2026-12-14",
    advice: {
      summary: "Кілька позицій чекають на фото.",
      cards: [
        {
          title: "Фото для позицій",
          why: "Позиції без фото привертають менше уваги.",
          action: "Завантажте фото для позицій без медіа.",
          priority: "high",
          metric_label: "2 позиції без фото",
        },
        {
          title: "Непрочитані звернення",
          why: "Є звернення без відповіді.",
          action: "Перегляньте непрочитані звернення.",
          priority: "medium",
          metric_label: "1 непрочитане звернення",
        },
      ],
    },
    updated_at: "2026-12-14T10:00:00.000Z",
  },
  stale: false,
  has_updates_since_run: true,
  metrics: {
    window_days: 30,
    profile: {
      summary_missing: false,
      location_missing: true,
      public_contacts_missing: false,
    },
    listings: {
      total: 5,
      approved_public: 3,
      approved_without_media: 2,
      draft_count: 1,
    },
    inquiries_30d: {
      new_threads: 4,
      unread_threads: 1,
      completed_threads: 2,
      response_rate: 0.5,
    },
    reviews: {
      average_rating: 4.5,
      review_count: 6,
    },
    extra_top_level: "keep-me",
  },
  generations_used: 1,
  generations_limit: 6,
  generations_left: 5,
};

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: HeadersInit,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("artisan AI insights response schema", () => {
  it("parses a full payload and keeps passthrough metric extras", () => {
    const parsed = artisanAiInsightsResponseSchema.parse(insightsPayload);

    expect(parsed).toEqual(insightsPayload);
    expect(parsed.run?.advice.cards[0]?.priority).toBe("high");
    expect(parsed.metrics.listings).toMatchObject({ draft_count: 1 });
    expect(parsed.metrics.inquiries_30d).toMatchObject({ response_rate: 0.5 });
    expect(parsed.metrics).toMatchObject({ extra_top_level: "keep-me" });
  });

  it("fills safe defaults for a minimal metrics-only payload", () => {
    const parsed = artisanAiInsightsResponseSchema.parse({
      metrics: {
        profile: {},
        listings: {},
        inquiries_30d: {},
        reviews: {},
      },
    });

    expect(parsed.run).toBeNull();
    expect(parsed.stale).toBe(false);
    expect(parsed.generations_used).toBe(0);
    expect(parsed.generations_limit).toBe(6);
    expect(parsed.generations_left).toBe(0);
    expect(parsed.metrics.window_days).toBe(30);
    expect(parsed.metrics.profile).toEqual({
      summary_missing: false,
      location_missing: false,
      public_contacts_missing: false,
    });
    expect(parsed.metrics.listings).toMatchObject({
      total: 0,
      approved_public: 0,
      approved_without_media: 0,
    });
    expect(parsed.metrics.inquiries_30d).toMatchObject({
      new_threads: 0,
      unread_threads: 0,
      completed_threads: 0,
    });
    expect(parsed.metrics.reviews.average_rating).toBeNull();
    expect(parsed.metrics.reviews.review_count).toBe(0);
  });

  it("falls back on an unknown card priority and drops invalid cards", () => {
    const withUnknownPriority = artisanAiInsightsResponseSchema.parse({
      ...insightsPayload,
      run: {
        ...insightsPayload.run,
        advice: {
          summary: "Підсумок",
          cards: [
            {
              title: "Заголовок",
              why: "Чому",
              action: "Дія",
              priority: "urgent",
              metric_label: "мітка",
            },
          ],
        },
      },
    });
    expect(withUnknownPriority.run?.advice.cards[0]?.priority).toBe("medium");

    const withInvalidCards = artisanAiInsightsResponseSchema.parse({
      ...insightsPayload,
      run: {
        ...insightsPayload.run,
        advice: { summary: "Підсумок", cards: [{ title: 1 }] },
      },
    });
    expect(withInvalidCards.run?.advice.cards).toEqual([]);
  });

  it("falls back to null run, false stale and the daily generation limit on invalid fields", () => {
    const parsed = artisanAiInsightsResponseSchema.parse({
      run: { id: 123 },
      stale: "yes",
      has_updates_since_run: "yes",
      generations_used: -1,
      generations_limit: 0,
      generations_left: "many",
      metrics: insightsPayload.metrics,
    });

    expect(parsed.run).toBeNull();
    expect(parsed.stale).toBe(false);
    expect(parsed.has_updates_since_run).toBe(false);
    expect(parsed.generations_used).toBe(0);
    expect(parsed.generations_limit).toBe(6);
    expect(parsed.generations_left).toBe(0);
  });

  it("rejects payloads without metrics", () => {
    expect(artisanAiInsightsResponseSchema.safeParse({}).success).toBe(false);
    expect(
      artisanAiInsightsResponseSchema.safeParse({ metrics: "nope" }).success,
    ).toBe(false);
  });
});

describe("artisan AI insights BFF GET", () => {
  beforeEach(() => {
    vi.stubEnv("MEDUSA_BACKEND_URL", "http://commerce.test");
  });

  function getRequest(extra: Record<string, string> = {}) {
    return new NextRequest(`${BASE}/artisan/api/ai/insights`, {
      method: "GET",
      headers: { cookie: SESSION_COOKIE, ...extra },
    });
  }

  it("proxies GET with the artisan token and returns validated insights without caching", async () => {
    const fetchMock = stubFetch(() => jsonResponse(insightsPayload, 200));

    const response = await insightsGet(getRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(insightsPayload);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://commerce.test/vendor/marketplace/ai/insights");
    expect(init.method).toBe("GET");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer session-jwt-123",
    });
  });

  it("rejects unauthenticated GET before calling commerce", async () => {
    const fetchMock = stubFetch(() => jsonResponse(insightsPayload, 200));

    const response = await insightsGet(
      new NextRequest(`${BASE}/artisan/api/ai/insights`, { method: "GET" }),
    );

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sanitizes upstream 401, 403, 503 and 502 errors without leaking details", async () => {
    const cases = [
      { upstream: 401, expected: 401 },
      { upstream: 403, expected: 403 },
      { upstream: 503, expected: 503 },
      { upstream: 500, expected: 502 },
    ];
    for (const { upstream, expected } of cases) {
      stubFetch(() =>
        jsonResponse(
          { code: "upstream_secret", message: "vendor vnd_secret failed" },
          upstream,
        ),
      );

      const response = await insightsGet(getRequest());

      expect(response.status).toBe(expected);
      const text = await response.text();
      expect(text).not.toContain("vnd_secret");
      expect(text).not.toContain("upstream_secret");
    }
  });

  it("maps an upstream timeout status and an unreachable upstream to 504", async () => {
    stubFetch(() => jsonResponse({ message: "vendor vnd_secret slow" }, 504));
    const timedOut = await insightsGet(getRequest());
    expect(timedOut.status).toBe(504);
    expect(await timedOut.text()).not.toContain("vnd_secret");

    stubFetch(() => {
      throw new Error("connect ECONNREFUSED vnd_secret");
    });
    const unreachable = await insightsGet(getRequest());
    expect(unreachable.status).toBe(504);
  });

  it("returns 502 for an invalid upstream success payload", async () => {
    stubFetch(() => jsonResponse({}, 200));

    const response = await insightsGet(getRequest());

    expect(response.status).toBe(502);
    const body = (await response.json()) as { code?: unknown };
    expect(body.code).toBe("server");
  });
});

describe("artisan AI insights BFF POST", () => {
  beforeEach(() => {
    vi.stubEnv("MEDUSA_BACKEND_URL", "http://commerce.test");
  });

  function postRequest(body: unknown, extra: Record<string, string> = {}) {
    return new NextRequest(`${BASE}/artisan/api/ai/insights`, {
      method: "POST",
      headers: {
        cookie: SESSION_COOKIE,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        ...extra,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }

  it("proxies generation with consent and returns validated insights without caching", async () => {
    const fetchMock = stubFetch(() => jsonResponse(insightsPayload, 200));

    const response = await insightsPost(postRequest({ consent: true }));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(insightsPayload);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://commerce.test/vendor/marketplace/ai/insights");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer session-jwt-123",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init.body))).toEqual({ consent: true });
  });

  it("rejects cross-site generation before calling commerce", async () => {
    const fetchMock = stubFetch(() => jsonResponse(insightsPayload, 200));

    const response = await insightsPost(
      postRequest({ consent: true }, { "sec-fetch-site": "cross-site" }),
    );

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects missing or false consent and extra fields without calling commerce", async () => {
    const fetchMock = stubFetch(() => jsonResponse(insightsPayload, 200));

    for (const body of [
      {},
      { consent: false },
      { consent: true, note: "зайве поле" },
    ]) {
      const response = await insightsPost(postRequest(body));
      expect(response.status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated generation before calling commerce", async () => {
    const fetchMock = stubFetch(() => jsonResponse(insightsPayload, 200));

    const response = await insightsPost(
      new NextRequest(`${BASE}/artisan/api/ai/insights`, {
        method: "POST",
        headers: {
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: JSON.stringify({ consent: true }),
      }),
    );

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves the ai_insight_limit code on 429 and forwards Retry-After", async () => {
    stubFetch(() =>
      jsonResponse(
        { code: "ai_insight_limit", message: "vendor vnd_secret daily limit" },
        429,
        { "Retry-After": "3600" },
      ),
    );

    const response = await insightsPost(postRequest({ consent: true }));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("3600");
    const text = await response.text();
    expect(text).not.toContain("vnd_secret");
    expect(JSON.parse(text) as Record<string, unknown>).toEqual({
      code: "ai_insight_limit",
      message: "Too many requests.",
    });
  });

  it("sanitizes a generic 429 to rate_limited and preserves an explicit rate_limited code", async () => {
    stubFetch(() =>
      jsonResponse(
        { code: "quota", message: "vendor vnd_secret daily limit" },
        429,
      ),
    );
    const generic = await insightsPost(postRequest({ consent: true }));
    expect(generic.status).toBe(429);
    const genericText = await generic.text();
    expect(genericText).not.toContain("vnd_secret");
    expect(JSON.parse(genericText) as Record<string, unknown>).toEqual({
      code: "rate_limited",
      message: "Too many requests.",
    });

    stubFetch(() =>
      jsonResponse({ code: "rate_limited", message: "vendor secret" }, 429),
    );
    const explicit = await insightsPost(postRequest({ consent: true }));
    expect(explicit.status).toBe(429);
    await expect(explicit.json()).resolves.toMatchObject({
      code: "rate_limited",
    });
  });

  it("sanitizes upstream 401, 403 and 503 on generation", async () => {
    for (const status of [401, 403, 503]) {
      stubFetch(() =>
        jsonResponse(
          { code: "upstream_secret", message: "vendor vnd_secret" },
          status,
        ),
      );
      const response = await insightsPost(postRequest({ consent: true }));
      expect(response.status).toBe(status);
      expect(await response.text()).not.toContain("vnd_secret");
    }
  });

  it("maps an upstream 504 and an unreachable upstream to 504", async () => {
    stubFetch(() => jsonResponse({ message: "vendor vnd_secret slow" }, 504));
    const timedOut = await insightsPost(postRequest({ consent: true }));
    expect(timedOut.status).toBe(504);
    expect(await timedOut.text()).not.toContain("vnd_secret");

    stubFetch(() => {
      throw new Error("connect ECONNREFUSED");
    });
    const unreachable = await insightsPost(postRequest({ consent: true }));
    expect(unreachable.status).toBe(504);
  });

  it("returns 502 for an invalid upstream generation payload", async () => {
    stubFetch(() => jsonResponse({ nope: true }, 200));

    const response = await insightsPost(postRequest({ consent: true }));

    expect(response.status).toBe(502);
  });
});

describe("fetchArtisanAiInsights client", () => {
  it("gets insights and returns the parsed response", async () => {
    const fetchMock = stubFetch(() => jsonResponse(insightsPayload, 200));

    const result = await fetchArtisanAiInsights();

    expect(result).toEqual(insightsPayload);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/artisan/api/ai/insights");
    expect(init.method).toBe("GET");
  });

  it("surfaces an expired session as a clean 401", async () => {
    stubFetch(() => jsonResponse({ code: "unauthorized" }, 401));

    const error = await fetchArtisanAiInsights().catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).status).toBe(401);
    expect((error as ArtisanApiError).code).toBe("unauthorized");
    expect((error as ArtisanApiError).message).toContain("Сесія завершилася");
  });

  it("maps a 504 to a clean Ukrainian timeout error", async () => {
    stubFetch(() => jsonResponse({ code: "gateway_timeout" }, 504));

    const error = await fetchArtisanAiInsights().catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).status).toBe(504);
    expect((error as ArtisanApiError).message).toContain(
      "зайняла забагато часу",
    );
  });

  it("throws a server error for an unreadable success payload", async () => {
    stubFetch(() => jsonResponse({}, 200));

    const error = await fetchArtisanAiInsights().catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).status).toBe(502);
    expect((error as ArtisanApiError).code).toBe("server");
  });
});

describe("generateArtisanAiInsights client", () => {
  it("posts consent and returns the parsed response", async () => {
    const fetchMock = stubFetch(() => jsonResponse(insightsPayload, 200));

    const result = await generateArtisanAiInsights({ consent: true });

    expect(result).toEqual(insightsPayload);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/artisan/api/ai/insights");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ consent: true });
  });

  it("maps the ai_insight_limit 429 to the daily insights limit message", async () => {
    stubFetch(() =>
      jsonResponse({ code: "ai_insight_limit", message: "vendor secret" }, 429),
    );

    const error = await generateArtisanAiInsights({ consent: true }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).status).toBe(429);
    expect((error as ArtisanApiError).code).toBe("rate_limited");
    expect((error as ArtisanApiError).message).toBe(
      "Денний ліміт оновлення ШІ-порад (6 на день) вичерпано. Повертайтеся завтра.",
    );
  });

  it("maps a generic 429 to the daily AI request limit message without leaking upstream details", async () => {
    stubFetch(() =>
      jsonResponse({ code: "quota", message: "vendor vnd_secret" }, 429),
    );

    const error = await generateArtisanAiInsights({ consent: true }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).status).toBe(429);
    expect((error as ArtisanApiError).code).toBe("rate_limited");
    expect((error as ArtisanApiError).message).toBe(
      "Денний ліміт ШІ-запитів вичерпано. Спробуйте завтра.",
    );
    expect((error as ArtisanApiError).message).not.toContain("vnd_secret");
  });

  it("maps 503 and 504 to clean Ukrainian server errors", async () => {
    stubFetch(() => jsonResponse({ code: "service_unavailable" }, 503));
    const unavailable = await generateArtisanAiInsights({
      consent: true,
    }).catch((caught: unknown) => caught);
    expect(unavailable).toBeInstanceOf(ArtisanApiError);
    expect((unavailable as ArtisanApiError).status).toBe(503);
    expect((unavailable as ArtisanApiError).code).toBe("server");
    expect((unavailable as ArtisanApiError).message).toBe(
      "AI-поради тимчасово недоступні.",
    );

    stubFetch(() => jsonResponse({ code: "gateway_timeout" }, 504));
    const timedOut = await generateArtisanAiInsights({ consent: true }).catch(
      (caught: unknown) => caught,
    );
    expect((timedOut as ArtisanApiError).status).toBe(504);
    expect((timedOut as ArtisanApiError).message).toContain(
      "зайняла забагато часу",
    );
  });

  it("surfaces an expired session as a clean 401", async () => {
    stubFetch(() => jsonResponse({ code: "unauthorized" }, 401));

    const error = await generateArtisanAiInsights({ consent: true }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ArtisanApiError);
    expect((error as ArtisanApiError).status).toBe(401);
    expect((error as ArtisanApiError).code).toBe("unauthorized");
    expect((error as ArtisanApiError).message).toContain("Сесія завершилася");
  });
});
