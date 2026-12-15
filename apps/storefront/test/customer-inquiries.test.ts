import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as listRoute } from "../app/account/api/inquiries/route";
import { GET as detailRoute } from "../app/account/api/inquiries/[id]/route";
import { POST as messageRoute } from "../app/account/api/inquiries/[id]/messages/route";
import { POST as showcaseInquiryRoute } from "../app/showcase/api/listings/[id]/inquiry/route";
import {
  CustomerApiError,
  fetchCustomerInquiry,
  fetchCustomerInquiries,
  fetchCustomerMe,
  isCookieInquiryThread,
  postCustomerInquiryMessage,
} from "../src/lib/customer-api";
import { CUSTOMER_SESSION_COOKIE } from "../src/lib/customer-bff";

const BASE = "http://localhost:3100";
const BACKEND = "http://127.0.0.1:9000";
const LEAK = "upstream-secret-must-not-leak";
const TOKEN = "tok123";
const INQUIRY_ID = "inq_01";
const LISTING_ID = "lst_01";
const sessionCookie = `${CUSTOMER_SESSION_COOKIE}=${TOKEN}`;
const sameOrigin = { "sec-fetch-site": "same-origin" };
const crossSite = { "sec-fetch-site": "cross-site" };

const summary = {
  id: INQUIRY_ID,
  listing_id: LISTING_ID,
  listing_title: "Керамічна ваза",
  vendor_name: "Майстерня «Глина»",
  status: "in_progress",
  quote_label: "Стандарт",
  quote_price_uah: 1200,
  last_message_at: "2026-12-14T10:00:00.000Z",
  created_at: "2026-12-14T09:00:00.000Z",
  completed_at: null,
  latest_message_preview: "Доброго дня!",
  unread_count: 2,
};

const message = {
  id: "msg_01",
  inquiry_id: INQUIRY_ID,
  sender: "vendor",
  body: "Доброго дня! Ваза є в наявності.",
  created_at: "2026-12-14T10:00:00.000Z",
};

const thread = {
  id: INQUIRY_ID,
  listing_id: LISTING_ID,
  listing_title: "Керамічна ваза",
  vendor_name: "Майстерня «Глина»",
  buyer_name: "Олена",
  quote_label: "Стандарт",
  quote_price_uah: 1200,
  status: "in_progress",
  completed_at: null,
  last_message_at: "2026-12-14T10:00:00.000Z",
  messages: [message],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Call = { url: string; init?: RequestInit | undefined };

function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      return handler(url, init);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

function header(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

function req(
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
  if (options.cookie) headers["cookie"] = options.cookie;
  let bodyString: string | undefined;
  if (options.body !== undefined) {
    bodyString = JSON.stringify(options.body);
    headers["content-type"] = "application/json";
    headers["content-length"] = String(Buffer.byteLength(bodyString));
  }
  return new NextRequest(`${BASE}${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(bodyString !== undefined ? { body: bodyString } : {}),
  });
}

const ctx = (id = INQUIRY_ID) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.stubEnv("MEDUSA_BACKEND_URL", BACKEND);
  vi.stubEnv("MEDUSA_PUBLISHABLE_KEY", "pk_test_secret");
  vi.stubEnv("SHOWCASE_ENABLED", "true");
  vi.stubEnv("NODE_ENV", "test");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("customer inquiries BFF list", () => {
  it("401 without a session and never calls upstream", async () => {
    const { fetchMock } = stubFetch(() => jsonResponse({}));
    const res = await listRoute(req("/account/api/inquiries"));
    expect(res.status).toBe(401);
    expect(JSON.parse(await res.text()).code).toBe("unauthorized");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("proxies shape, forwards only limit/cursor, injects Bearer + publishable", async () => {
    const { calls } = stubFetch(() =>
      jsonResponse({ inquiries: [summary], next_cursor: "cur2" }),
    );
    const res = await listRoute(
      req("/account/api/inquiries?limit=5&cursor=cur1&status=evil&x=1", {
        cookie: sessionCookie,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      inquiries: [summary],
      next_cursor: "cur2",
    });
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe("/store/customer/inquiries");
    expect(url.searchParams.get("limit")).toBe("5");
    expect(url.searchParams.get("cursor")).toBe("cur1");
    expect(url.searchParams.get("status")).toBeNull();
    expect(url.searchParams.get("x")).toBeNull();
    expect(header(calls[0]?.init, "authorization")).toBe(`Bearer ${TOKEN}`);
    expect(header(calls[0]?.init, "x-publishable-api-key")).toBe(
      "pk_test_secret",
    );
  });

  it("sanitizes upstream errors", async () => {
    stubFetch(() => jsonResponse({ message: LEAK }, 503));
    const res = await listRoute(
      req("/account/api/inquiries", { cookie: sessionCookie }),
    );
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toContain(LEAK);
    expect(JSON.parse(text).code).toBe("service_unavailable");
  });

  it("rejects malformed upstream payloads as 502", async () => {
    stubFetch(() => jsonResponse({ nope: true }));
    const res = await listRoute(
      req("/account/api/inquiries", { cookie: sessionCookie }),
    );
    expect(res.status).toBe(502);
  });

  it("rejects a malformed upstream list item as a sanitized 502 without leaking raw fields", async () => {
    stubFetch(() =>
      jsonResponse({
        inquiries: [{ ...summary, id: 12345, status: "bogus", secret: LEAK }],
        next_cursor: "cur2",
      }),
    );
    const res = await listRoute(
      req("/account/api/inquiries", { cookie: sessionCookie }),
    );
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain(LEAK);
    expect(text).not.toContain("12345");
    expect(JSON.parse(text).code).toBe("server");
  });
});

describe("customer inquiries BFF detail", () => {
  it("401 without a session", async () => {
    const { fetchMock } = stubFetch(() => jsonResponse({}));
    const res = await detailRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}`),
      ctx(),
    );
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("normalizes a {thread, messages} envelope to {thread, messages}", async () => {
    const { calls } = stubFetch(() =>
      jsonResponse({ thread, messages: thread.messages }),
    );
    const res = await detailRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}`, { cookie: sessionCookie }),
      ctx(),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.thread.id).toBe(INQUIRY_ID);
    expect(body.thread.listing_title).toBe("Керамічна ваза");
    expect(body.messages).toEqual([message]);
    expect(new URL(calls[0]!.url).pathname).toBe(
      `/store/customer/inquiries/${INQUIRY_ID}`,
    );
  });

  it("accepts a bare thread carrying messages", async () => {
    stubFetch(() => jsonResponse(thread));
    const res = await detailRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}`, { cookie: sessionCookie }),
      ctx(),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.messages).toEqual([message]);
  });

  it("passes a sanitized 404 through for foreign/missing threads", async () => {
    stubFetch(() => jsonResponse({ message: LEAK }, 404));
    const res = await detailRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}`, { cookie: sessionCookie }),
      ctx(),
    );
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).not.toContain(LEAK);
    expect(JSON.parse(text).code).toBe("not_found");
  });
});

describe("customer inquiries BFF post message", () => {
  it("rejects cross-site POSTs before any upstream call (CSRF)", async () => {
    const { fetchMock } = stubFetch(() => jsonResponse({}));
    const res = await messageRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}/messages`, {
        method: "POST",
        body: { body: "Привіт" },
        cookie: sessionCookie,
        headers: crossSite,
      }),
      ctx(),
    );
    expect(res.status).toBe(403);
    expect(JSON.parse(await res.text()).code).toBe("cross_site");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("401 without a session", async () => {
    const { fetchMock } = stubFetch(() => jsonResponse({}));
    const res = await messageRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}/messages`, {
        method: "POST",
        body: { body: "Привіт" },
        headers: sameOrigin,
      }),
      ctx(),
    );
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts and normalizes {message, thread_status}", async () => {
    const created = {
      ...message,
      id: "msg_02",
      sender: "buyer",
      body: "Дякую!",
    };
    const { calls } = stubFetch(() =>
      jsonResponse({ message: created, thread_status: "in_progress" }, 201),
    );
    const res = await messageRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}/messages`, {
        method: "POST",
        body: { body: "Дякую!" },
        cookie: sessionCookie,
        headers: sameOrigin,
      }),
      ctx(),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      message: created,
      thread_status: "in_progress",
    });
    expect(new URL(calls[0]!.url).pathname).toBe(
      `/store/customer/inquiries/${INQUIRY_ID}/messages`,
    );
    expect(header(calls[0]?.init, "authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("maps upstream 409 inquiry_closed to the sanitized code without leaking", async () => {
    stubFetch(() =>
      jsonResponse({ code: "inquiry_closed", message: LEAK }, 409),
    );
    const res = await messageRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}/messages`, {
        method: "POST",
        body: { body: "Привіт" },
        cookie: sessionCookie,
        headers: sameOrigin,
      }),
      ctx(),
    );
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(text).not.toContain(LEAK);
    expect(JSON.parse(text).code).toBe("inquiry_closed");
  });

  it("collapses other upstream 409s to generic conflict", async () => {
    stubFetch(() => jsonResponse({ message: LEAK }, 409));
    const res = await messageRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}/messages`, {
        method: "POST",
        body: { body: "Привіт" },
        cookie: sessionCookie,
        headers: sameOrigin,
      }),
      ctx(),
    );
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(text).not.toContain(LEAK);
    expect(JSON.parse(text).code).toBe("conflict");
  });

  it("validates the body before proxying", async () => {
    const { fetchMock } = stubFetch(() => jsonResponse({}));
    const res = await messageRoute(
      req(`/account/api/inquiries/${INQUIRY_ID}/messages`, {
        method: "POST",
        body: { body: "   " },
        cookie: sessionCookie,
        headers: sameOrigin,
      }),
      ctx(),
    );
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("showcase creation Bearer forwarding", () => {
  const body = {
    name: "Олена",
    reply_contact: "olena@example.ua",
    message: "Доброго дня!",
  };

  it("forwards Bearer when a valid customer cookie is present, never echoes it", async () => {
    const { calls } = stubFetch(() => jsonResponse({}, 202));
    const res = await showcaseInquiryRoute(
      req(`/showcase/api/listings/${LISTING_ID}/inquiry`, {
        method: "POST",
        body,
        cookie: sessionCookie,
        headers: sameOrigin,
      }),
      ctx(LISTING_ID),
    );
    expect(res.status).toBe(202);
    expect(header(calls[0]?.init, "authorization")).toBe(`Bearer ${TOKEN}`);
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    expect(String(calls[0]?.init?.body)).not.toContain(TOKEN);
  });

  it("omits Authorization without a customer cookie", async () => {
    const { calls } = stubFetch(() => jsonResponse({}, 202));
    const res = await showcaseInquiryRoute(
      req(`/showcase/api/listings/${LISTING_ID}/inquiry`, {
        method: "POST",
        body,
        headers: sameOrigin,
      }),
      ctx(LISTING_ID),
    );
    expect(res.status).toBe(202);
    expect(header(calls[0]?.init, "authorization")).toBeNull();
  });

  it("omits Authorization for an invalid-token cookie", async () => {
    const { calls } = stubFetch(() => jsonResponse({}, 202));
    const res = await showcaseInquiryRoute(
      req(`/showcase/api/listings/${LISTING_ID}/inquiry`, {
        method: "POST",
        body,
        cookie: `${CUSTOMER_SESSION_COOKIE}=bad!token`,
        headers: sameOrigin,
      }),
      ctx(LISTING_ID),
    );
    expect(res.status).toBe(202);
    expect(header(calls[0]?.init, "authorization")).toBeNull();
  });
});

describe("review CTA cookie-thread matching", () => {
  it("matches only when the cookie thread id equals the selected thread id", () => {
    expect(isCookieInquiryThread(INQUIRY_ID, INQUIRY_ID)).toBe(true);
    expect(isCookieInquiryThread("inq_other", INQUIRY_ID)).toBe(false);
    expect(isCookieInquiryThread(null, INQUIRY_ID)).toBe(false);
    expect(isCookieInquiryThread(undefined, INQUIRY_ID)).toBe(false);
    expect(isCookieInquiryThread("", INQUIRY_ID)).toBe(false);
    expect(isCookieInquiryThread(INQUIRY_ID, "")).toBe(false);
  });
});

describe("customer-api inquiries client", () => {
  it("fetchCustomerInquiries builds limit/cursor query and parses DTOs", async () => {
    const { calls } = stubFetch(() =>
      jsonResponse({ inquiries: [summary], next_cursor: null }),
    );
    const result = await fetchCustomerInquiries({ limit: 5, cursor: "cur1" });
    expect(result).toEqual({ inquiries: [summary], next_cursor: null });
    expect(calls[0]!.url).toBe("/account/api/inquiries?limit=5&cursor=cur1");
  });

  it("fetchCustomerInquiry parses {thread, messages}", async () => {
    stubFetch(() => jsonResponse({ thread, messages: thread.messages }));
    const result = await fetchCustomerInquiry(INQUIRY_ID);
    expect(result.thread.listing_title).toBe("Керамічна ваза");
    expect(result.messages).toEqual([message]);
  });

  it("postCustomerInquiryMessage parses message + thread_status", async () => {
    const created = {
      ...message,
      id: "msg_02",
      sender: "buyer" as const,
      body: "Дякую!",
    };
    stubFetch(() =>
      jsonResponse({ message: created, thread_status: "in_progress" }, 201),
    );
    const result = await postCustomerInquiryMessage(INQUIRY_ID, "Дякую!");
    expect(result).toEqual({ message: created, thread_status: "in_progress" });
  });

  it("maps inquiry_closed 409s to a Ukrainian CustomerApiError", async () => {
    stubFetch(() => jsonResponse({ code: "inquiry_closed" }, 409));
    await expect(
      postCustomerInquiryMessage(INQUIRY_ID, "Привіт"),
    ).rejects.toMatchObject({
      name: "CustomerApiError",
      status: 409,
      code: "inquiry_closed",
    });
    await expect(
      postCustomerInquiryMessage(INQUIRY_ID, "Привіт"),
    ).rejects.toBeInstanceOf(CustomerApiError);
  });

  it("fetchCustomerMe anonymous null and 401 passthrough stay unchanged", async () => {
    stubFetch(() => jsonResponse({ customer: null }));
    await expect(fetchCustomerMe()).resolves.toBeNull();

    stubFetch(() => jsonResponse({ code: "unauthorized" }, 401));
    await expect(fetchCustomerMe()).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    });
  });
});
