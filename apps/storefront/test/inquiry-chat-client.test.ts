import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as vendorInquiryThreadRoute } from "../app/artisan/api/inquiries/[id]/route";
import { POST as vendorInquiryMessageRoute } from "../app/artisan/api/inquiries/[id]/messages/route";
import { GET as vendorInquiriesRoute } from "../app/artisan/api/inquiries/route";
import { PATCH as vendorInquiryStatusRoute } from "../app/artisan/api/inquiries/[id]/status/route";
import { POST as exchangeRoute } from "../app/inquiry/api/exchange/route";
import {
  GET as getBuyerThreadRoute,
  POST as postBuyerThreadRoute,
} from "../app/inquiry/api/thread/route";
import { POST as showcaseInquiryRoute } from "../app/showcase/api/listings/[id]/inquiry/route";
import { ARTISAN_SESSION_COOKIE } from "../src/lib/artisan-bff";
import {
  exchangeBuyerInquiryToken,
  fetchBuyerInquiryThread,
  fetchVendorInquiries,
  fetchVendorInquiryThread,
  InquiryApiError,
  postBuyerInquiryMessage,
  postVendorInquiryMessage,
  updateVendorInquiryStatus,
} from "../src/lib/inquiry-api";
import {
  isInquiryChatEnabled,
  LIFE_BUYER_THREAD_COOKIE,
  setBuyerThreadCookie,
} from "../src/lib/inquiry-bff";
import {
  buyerInquiryThreadSchema,
  vendorInquiryThreadSchema,
  type BuyerInquiryThread,
  type InquiryMessage,
  type VendorInquirySummary,
  type VendorInquiryThread,
} from "../src/schema/inquiry-chat";

const BACKEND = "http://medusa.test";
const ORIGIN = "http://localhost:3100";
// Low-entropy token so secret scanners never flag this fixture.
const TOKEN = "a".repeat(43);
const LEAK_MARKER = "upstream-body-must-not-leak";
const LISTING_ID = "lst_01";
const INQUIRY_ID = "inq_01";
const SINCE = "2026-12-14T10:00:00.000Z";

const buyerMessage: InquiryMessage = {
  id: "msg_01",
  inquiry_id: INQUIRY_ID,
  sender: "buyer",
  body: "Доброго дня! Чи є ця ваза в наявності?",
  created_at: "2026-12-14T10:00:00.000Z",
};

const buyerThread: BuyerInquiryThread = {
  id: INQUIRY_ID,
  listing_id: LISTING_ID,
  listing_title: "Керамічна ваза",
  listing_type: "product",
  vendor_name: "Майстерня «Глина»",
  buyer_name: "Олена",
  quote_label: "Стандарт",
  quote_price_uah: 1200,
  status: "new",
  completed_at: null,
  last_message_at: "2026-12-14T10:00:00.000Z",
  messages: [buyerMessage],
};

const vendorSummary: VendorInquirySummary = {
  id: INQUIRY_ID,
  listing_id: LISTING_ID,
  listing_title: "Керамічна ваза",
  buyer_name: "Олена",
  buyer_contact_channel: "email",
  buyer_contact_value: "olena@example.ua",
  quote_label: "Стандарт",
  quote_price_uah: 1200,
  status: "new",
  completed_at: null,
  last_message_at: "2026-12-14T10:00:00.000Z",
  latest_message_preview: "Доброго дня!",
  unread_count: 1,
  created_at: "2026-12-14T09:00:00.000Z",
};

const vendorThread: VendorInquiryThread = {
  id: INQUIRY_ID,
  listing_id: LISTING_ID,
  listing_title: "Керамічна ваза",
  buyer_name: "Олена",
  buyer_contact_channel: "email",
  buyer_contact_value: "olena@example.ua",
  quote_label: "Стандарт",
  quote_price_uah: 1200,
  status: "new",
  completed_at: null,
  last_message_at: "2026-12-14T10:00:00.000Z",
  created_at: "2026-12-14T09:00:00.000Z",
  messages: [buyerMessage],
};

const buyerCookie = `${LIFE_BUYER_THREAD_COOKIE}=${TOKEN}`;
const sessionCookie = `${ARTISAN_SESSION_COOKIE}=vendor-session`;
const sameOrigin = { "sec-fetch-site": "same-origin" };
const crossSite = { "sec-fetch-site": "cross-site" };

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
    method?: "GET" | "POST" | "PATCH";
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
    bodyString =
      typeof options.body === "string"
        ? options.body
        : JSON.stringify(options.body);
    headers["content-type"] = "application/json";
    headers["content-length"] = String(Buffer.byteLength(bodyString));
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
  vi.stubEnv("MEDUSA_BACKEND_URL", BACKEND);
  vi.stubEnv("SHOWCASE_ENABLED", "true");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("inquiry chat feature gate", () => {
  it("is on only when INQUIRY_CHAT_ENABLED is exactly 'true'", () => {
    expect(isInquiryChatEnabled({ INQUIRY_CHAT_ENABLED: "true" })).toBe(true);
    expect(isInquiryChatEnabled({ INQUIRY_CHAT_ENABLED: "TRUE" })).toBe(false);
    expect(isInquiryChatEnabled({ INQUIRY_CHAT_ENABLED: "1" })).toBe(false);
    expect(isInquiryChatEnabled({})).toBe(false);
  });
});

describe("schemas", () => {
  it("defaults a missing listing_type and messages on the buyer thread", () => {
    const parsed = buyerInquiryThreadSchema.parse({
      ...buyerThread,
      listing_type: undefined,
      messages: undefined,
    });
    expect(parsed.listing_type).toBe("service");
    expect(parsed.messages).toEqual([]);
  });

  it("omits preview/unread fields from the vendor thread", () => {
    const parsed = vendorInquiryThreadSchema.parse(vendorThread);
    expect(parsed.messages).toEqual([buyerMessage]);
    expect(parsed).not.toHaveProperty("unread_count");
    expect(parsed).not.toHaveProperty("latest_message_preview");
  });
});

describe("buyer exchange BFF (POST /inquiry/api/exchange)", () => {
  it("sets an httpOnly SameSite=Lax Path=/inquiry cookie and strips the raw token from the body", async () => {
    const { calls } = stubFetch((url) =>
      url === `${BACKEND}/public/inquiry/exchange`
        ? json({ thread: buyerThread })
        : json({}, 500),
    );

    const res = await exchangeRoute(
      bffRequest("/inquiry/api/exchange", {
        method: "POST",
        body: { token: TOKEN },
        headers: sameOrigin,
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text)).toEqual({ thread: buyerThread });

    const cookie = res.cookies.get(LIFE_BUYER_THREAD_COOKIE);
    expect(cookie?.value).toBe(TOKEN);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.path).toBe("/inquiry");
    expect(cookie?.maxAge).toBe(365 * 24 * 60 * 60);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(setCookie).toContain("Path=/inquiry");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BACKEND}/public/inquiry/exchange`);
    expect(calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ token: TOKEN });
  });

  it("fills a missing message inquiry_id from the parent thread", async () => {
    const threadWithoutIds = {
      ...buyerThread,
      messages: [
        {
          id: buyerMessage.id,
          sender: buyerMessage.sender,
          body: buyerMessage.body,
          created_at: buyerMessage.created_at,
        },
      ],
    };
    stubFetch(() => json({ thread: threadWithoutIds }));
    const res = await exchangeRoute(
      bffRequest("/inquiry/api/exchange", {
        method: "POST",
        body: { token: TOKEN },
        headers: sameOrigin,
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { thread: BuyerInquiryThread };
    expect(body.thread.messages[0]?.inquiry_id).toBe(INQUIRY_ID);
  });

  it("marks the buyer cookie Secure in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = NextResponse.json({});
    setBuyerThreadCookie(res, TOKEN);
    expect(res.cookies.get(LIFE_BUYER_THREAD_COOKIE)?.secure).toBe(true);
  });

  it("answers 404 without calling upstream when the chat is disabled", async () => {
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "false");
    const { fetchMock } = stubFetch(() => json({ thread: buyerThread }));
    const res = await exchangeRoute(
      bffRequest("/inquiry/api/exchange", {
        method: "POST",
        body: { token: TOKEN },
        headers: sameOrigin,
      }),
    );
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects cross-site exchanges and short tokens before upstream", async () => {
    const { fetchMock } = stubFetch(() => json({ thread: buyerThread }));

    const cross = await exchangeRoute(
      bffRequest("/inquiry/api/exchange", {
        method: "POST",
        body: { token: TOKEN },
        headers: crossSite,
      }),
    );
    expect(cross.status).toBe(403);

    const short = await exchangeRoute(
      bffRequest("/inquiry/api/exchange", {
        method: "POST",
        body: { token: "short" },
        headers: sameOrigin,
      }),
    );
    expect(short.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns sanitized errors for upstream 404/429/5xx without leaking bodies", async () => {
    const cases: [number, number][] = [
      [404, 404],
      [429, 429],
      [500, 502],
      [503, 503],
    ];
    for (const [upstreamStatus, expectedStatus] of cases) {
      stubFetch(() =>
        json({ detail: LEAK_MARKER, token: TOKEN }, upstreamStatus),
      );
      const res = await exchangeRoute(
        bffRequest("/inquiry/api/exchange", {
          method: "POST",
          body: { token: TOKEN },
          headers: sameOrigin,
        }),
      );
      expect(res.status).toBe(expectedStatus);
      const text = await res.text();
      expect(text).not.toContain(LEAK_MARKER);
      expect(text).not.toContain(TOKEN);
    }
  });
});

describe("buyer thread BFF (GET/POST /inquiry/api/thread)", () => {
  it("GET forwards since/limit and the X-Buyer-Thread-Token header", async () => {
    const { calls } = stubFetch((url) =>
      url.startsWith(`${BACKEND}/public/inquiry/thread`)
        ? json({ thread: buyerThread })
        : json({}, 500),
    );

    const res = await getBuyerThreadRoute(
      bffRequest(`/inquiry/api/thread?since=${SINCE}&limit=10`, {
        cookie: buyerCookie,
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ thread: buyerThread });

    expect(calls).toHaveLength(1);
    const upstreamUrl = new URL(calls[0]?.url ?? "");
    expect(upstreamUrl.pathname).toBe("/public/inquiry/thread");
    expect(upstreamUrl.searchParams.get("since")).toBe(SINCE);
    expect(upstreamUrl.searchParams.get("limit")).toBe("10");
    expect(initHeaders(calls[0]?.init ?? {}).get("x-buyer-thread-token")).toBe(
      TOKEN,
    );
  });

  it("GET drops an invalid since and an out-of-range limit", async () => {
    const { calls } = stubFetch(() => json({ thread: buyerThread }));
    const res = await getBuyerThreadRoute(
      bffRequest("/inquiry/api/thread?since=not-a-date&limit=999", {
        cookie: buyerCookie,
      }),
    );
    expect(res.status).toBe(200);
    const upstreamUrl = new URL(calls[0]?.url ?? "");
    expect(upstreamUrl.searchParams.get("since")).toBeNull();
    expect(upstreamUrl.searchParams.get("limit")).toBeNull();
  });

  it("GET answers 404 when disabled or the cookie is missing", async () => {
    const { fetchMock } = stubFetch(() => json({ thread: buyerThread }));

    const missing = await getBuyerThreadRoute(
      bffRequest("/inquiry/api/thread"),
    );
    expect(missing.status).toBe(404);

    vi.stubEnv("INQUIRY_CHAT_ENABLED", "false");
    const disabled = await getBuyerThreadRoute(
      bffRequest("/inquiry/api/thread", { cookie: buyerCookie }),
    );
    expect(disabled.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POST forwards the message with the thread token and returns 201", async () => {
    const { calls } = stubFetch(() =>
      json({ message: buyerMessage, thread_status: "in_progress" }, 201),
    );

    const res = await postBuyerThreadRoute(
      bffRequest("/inquiry/api/thread", {
        method: "POST",
        body: { body: "Дякую за відповідь!" },
        cookie: buyerCookie,
        headers: sameOrigin,
      }),
    );

    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      message: buyerMessage,
      thread_status: "in_progress",
    });
    expect(calls[0]?.url).toBe(`${BACKEND}/public/inquiry/thread/messages`);
    expect(initHeaders(calls[0]?.init ?? {}).get("x-buyer-thread-token")).toBe(
      TOKEN,
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      body: "Дякую за відповідь!",
    });
  });

  it("POST rejects cross-site, disabled and cookie-less requests before upstream", async () => {
    const { fetchMock } = stubFetch(() => json({}, 201));

    const cross = await postBuyerThreadRoute(
      bffRequest("/inquiry/api/thread", {
        method: "POST",
        body: { body: "Привіт" },
        cookie: buyerCookie,
        headers: crossSite,
      }),
    );
    expect(cross.status).toBe(403);

    const missingCookie = await postBuyerThreadRoute(
      bffRequest("/inquiry/api/thread", {
        method: "POST",
        body: { body: "Привіт" },
        headers: sameOrigin,
      }),
    );
    expect(missingCookie.status).toBe(404);

    vi.stubEnv("INQUIRY_CHAT_ENABLED", "false");
    const disabled = await postBuyerThreadRoute(
      bffRequest("/inquiry/api/thread", {
        method: "POST",
        body: { body: "Привіт" },
        cookie: buyerCookie,
        headers: sameOrigin,
      }),
    );
    expect(disabled.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POST sanitizes an upstream 409 without leaking its body", async () => {
    stubFetch(() => json({ detail: LEAK_MARKER }, 409));
    const res = await postBuyerThreadRoute(
      bffRequest("/inquiry/api/thread", {
        method: "POST",
        body: { body: "Привіт" },
        cookie: buyerCookie,
        headers: sameOrigin,
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.text()).not.toContain(LEAK_MARKER);
  });
});

describe("showcase inquiry pass-through", () => {
  const inquiryBody = {
    name: "Олена",
    reply_contact: "olena@example.ua",
    message: "Доброго дня!",
  };

  it("forwards a valid /inquiry#t=... thread_url on upstream 202", async () => {
    stubFetch(() => json({ thread_url: `/inquiry#t=${TOKEN}` }, 202));
    const res = await showcaseInquiryRoute(
      bffRequest(`/showcase/api/listings/${LISTING_ID}/inquiry`, {
        method: "POST",
        body: inquiryBody,
        headers: sameOrigin,
      }),
      routeContext({ id: LISTING_ID }),
    );
    expect(res.status).toBe(202);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      status: "sent",
      thread_url: `/inquiry#t=${TOKEN}`,
    });
  });

  it("drops invalid thread_url values and keeps the plain 202 sent response", async () => {
    const invalidValues: unknown[] = [
      `https://evil.example/inquiry#t=${TOKEN}`,
      `/inquiry#t=${"a".repeat(10)}`,
      `/inquiry#t=${TOKEN}/extra`,
      `/other#t=${TOKEN}`,
      `/inquiry#t=${"a".repeat(20)}!`,
      12345,
      null,
    ];
    for (const value of invalidValues) {
      stubFetch(() => json({ thread_url: value }, 202));
      const res = await showcaseInquiryRoute(
        bffRequest(`/showcase/api/listings/${LISTING_ID}/inquiry`, {
          method: "POST",
          body: inquiryBody,
          headers: sameOrigin,
        }),
        routeContext({ id: LISTING_ID }),
      );
      expect(res.status).toBe(202);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toEqual({ status: "sent" });
      expect(body).not.toHaveProperty("thread_url");
    }
  });

  it("keeps the plain sent response when upstream returns no thread_url", async () => {
    stubFetch(() => json({}, 202));
    const res = await showcaseInquiryRoute(
      bffRequest(`/showcase/api/listings/${LISTING_ID}/inquiry`, {
        method: "POST",
        body: inquiryBody,
        headers: sameOrigin,
      }),
      routeContext({ id: LISTING_ID }),
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: "sent" });
  });
});

describe("vendor inquiry BFF routes", () => {
  it("GET list forwards listing_id/status with the artisan session", async () => {
    const { calls } = stubFetch(() =>
      json({ inquiries: [vendorSummary], chat_enabled: true }),
    );
    const res = await vendorInquiriesRoute(
      bffRequest(`/artisan/api/inquiries?listing_id=${LISTING_ID}&status=new`, {
        cookie: sessionCookie,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      inquiries: [vendorSummary],
      chat_enabled: true,
    });
    const upstreamUrl = new URL(calls[0]?.url ?? "");
    expect(upstreamUrl.pathname).toBe("/vendor/marketplace/inquiries");
    expect(upstreamUrl.searchParams.get("listing_id")).toBe(LISTING_ID);
    expect(upstreamUrl.searchParams.get("status")).toBe("new");
    expect(initHeaders(calls[0]?.init ?? {}).get("authorization")).toBe(
      "Bearer vendor-session",
    );
  });

  it("GET thread rejects a malformed inquiry id", async () => {
    const { fetchMock } = stubFetch(() => json({}));
    const res = await vendorInquiryThreadRoute(
      bffRequest(`/artisan/api/inquiries/bad%20id`, { cookie: sessionCookie }),
      routeContext({ id: "bad id" }),
    );
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POST message and PATCH status reject cross-site requests, then forward same-origin ones", async () => {
    const { calls, fetchMock } = stubFetch(() =>
      json({ message: buyerMessage, status: "in_progress" }),
    );

    const crossPost = await vendorInquiryMessageRoute(
      bffRequest(`/artisan/api/inquiries/${INQUIRY_ID}/messages`, {
        method: "POST",
        body: { body: "Відповідь майстра" },
        cookie: sessionCookie,
        headers: crossSite,
      }),
      routeContext({ id: INQUIRY_ID }),
    );
    expect(crossPost.status).toBe(403);

    const post = await vendorInquiryMessageRoute(
      bffRequest(`/artisan/api/inquiries/${INQUIRY_ID}/messages`, {
        method: "POST",
        body: { body: "Відповідь майстра" },
        cookie: sessionCookie,
        headers: sameOrigin,
      }),
      routeContext({ id: INQUIRY_ID }),
    );
    expect(post.status).toBe(200);
    expect(calls[0]?.url).toBe(
      `${BACKEND}/vendor/marketplace/inquiries/${INQUIRY_ID}/messages`,
    );

    stubFetch(() =>
      json({ id: INQUIRY_ID, status: "completed", completed_at: SINCE }),
    );
    const patch = await vendorInquiryStatusRoute(
      bffRequest(`/artisan/api/inquiries/${INQUIRY_ID}/status`, {
        method: "PATCH",
        body: { status: "completed" },
        cookie: sessionCookie,
        headers: sameOrigin,
      }),
      routeContext({ id: INQUIRY_ID }),
    );
    expect(patch.status).toBe(200);
    expect(fetchMock).toHaveBeenCalled();
  });
});

describe("inquiry client helpers", () => {
  it("exchangeBuyerInquiryToken posts the token and returns the thread", async () => {
    const { calls } = stubFetch(() => json({ thread: buyerThread }));
    const thread = await exchangeBuyerInquiryToken(TOKEN);
    expect(thread).toEqual(buyerThread);
    expect(calls[0]?.url).toBe("/inquiry/api/exchange");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.credentials).toBe("include");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ token: TOKEN });
  });

  it("fetchBuyerInquiryThread encodes the optional since parameter", async () => {
    const { calls } = stubFetch(() => json({ thread: buyerThread }));
    const thread = await fetchBuyerInquiryThread(SINCE);
    expect(thread).toEqual(buyerThread);
    const url = new URL(calls[0]?.url ?? "", ORIGIN);
    expect(url.pathname).toBe("/inquiry/api/thread");
    expect(url.searchParams.get("since")).toBe(SINCE);
  });

  it("postBuyerInquiryMessage accepts both thread_status and status shapes", async () => {
    stubFetch(() =>
      json({ message: buyerMessage, thread_status: "in_progress" }, 201),
    );
    expect(await postBuyerInquiryMessage("Дякую!")).toEqual({
      message: buyerMessage,
      thread_status: "in_progress",
    });

    stubFetch(() => json({ message: buyerMessage, status: "completed" }, 201));
    expect(await postBuyerInquiryMessage("Дякую!")).toEqual({
      message: buyerMessage,
      thread_status: "completed",
    });
  });

  it("vendor helpers build the right URLs and parse envelopes", async () => {
    const { calls } = stubFetch((url) => {
      if (url.startsWith("/artisan/api/inquiries?")) {
        return json({ inquiries: [vendorSummary], chat_enabled: true });
      }
      if (url.endsWith("/messages")) {
        return json({ message: buyerMessage, status: "in_progress" });
      }
      if (url.endsWith("/status")) {
        return json({
          id: INQUIRY_ID,
          status: "completed",
          completed_at: SINCE,
        });
      }
      return json({ thread: vendorThread });
    });

    const list = await fetchVendorInquiries({
      listingId: LISTING_ID,
      status: "new",
    });
    expect(list).toEqual({ inquiries: [vendorSummary], chat_enabled: true });
    expect(calls[0]?.url).toBe(
      `/artisan/api/inquiries?listing_id=${LISTING_ID}&status=new`,
    );

    const thread = await fetchVendorInquiryThread(INQUIRY_ID);
    expect(thread).toEqual(vendorThread);
    expect(calls[1]?.url).toBe(`/artisan/api/inquiries/${INQUIRY_ID}`);

    const posted = await postVendorInquiryMessage(
      INQUIRY_ID,
      "Ваза вже готова до відправлення",
    );
    expect(posted).toEqual({ message: buyerMessage, status: "in_progress" });
    expect(calls[2]?.init.method).toBe("POST");

    const updated = await updateVendorInquiryStatus(INQUIRY_ID, "completed");
    expect(updated).toEqual({
      id: INQUIRY_ID,
      status: "completed",
      completed_at: SINCE,
    });
    expect(calls[3]?.init.method).toBe("PATCH");
    expect(JSON.parse(String(calls[3]?.init.body))).toEqual({
      status: "completed",
    });
  });

  it("fills a missing message inquiry_id from the vendor thread context", async () => {
    const threadWithoutIds = {
      ...vendorThread,
      messages: [
        {
          id: buyerMessage.id,
          sender: buyerMessage.sender,
          body: buyerMessage.body,
          created_at: buyerMessage.created_at,
        },
      ],
    };
    stubFetch(() => json({ thread: threadWithoutIds }));
    const thread = await fetchVendorInquiryThread(INQUIRY_ID);
    expect(thread.messages[0]?.inquiry_id).toBe(INQUIRY_ID);

    stubFetch(() =>
      json({
        message: {
          id: buyerMessage.id,
          sender: buyerMessage.sender,
          body: buyerMessage.body,
          created_at: buyerMessage.created_at,
        },
        status: "in_progress",
      }),
    );
    const posted = await postVendorInquiryMessage(INQUIRY_ID, "Відповідь");
    expect(posted.message.inquiry_id).toBe(INQUIRY_ID);
  });

  it("maps 404/409/429/503 to clean Ukrainian InquiryApiErrors", async () => {
    const cases: [number, string, string][] = [
      [404, "not_found", "не знайдено"],
      [409, "conflict", "завершено"],
      [429, "rate_limited", "Забагато запитів"],
      [503, "server", "тимчасово недоступний"],
    ];
    for (const [status, code, fragment] of cases) {
      stubFetch(() =>
        json({ code: "upstream", message: "English upstream leak" }, status),
      );
      const error = await exchangeBuyerInquiryToken(TOKEN).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(InquiryApiError);
      expect(error).toMatchObject({ status, code });
      expect((error as InquiryApiError).message).toContain(fragment);
      expect((error as InquiryApiError).message).not.toContain(
        "English upstream leak",
      );
    }
  });

  it("maps network failures and malformed success payloads", async () => {
    stubFetch(() => {
      throw new Error("socket closed");
    });
    const networkError = await fetchBuyerInquiryThread().catch(
      (caught: unknown) => caught,
    );
    expect(networkError).toBeInstanceOf(InquiryApiError);
    expect(networkError).toMatchObject({ status: 0, code: "network" });

    stubFetch(() => json({ nope: true }));
    const serverError = await exchangeBuyerInquiryToken(TOKEN).catch(
      (caught: unknown) => caught,
    );
    expect(serverError).toBeInstanceOf(InquiryApiError);
    expect(serverError).toMatchObject({ status: 502, code: "server" });
  });
});
