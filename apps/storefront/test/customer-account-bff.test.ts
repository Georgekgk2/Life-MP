import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as loginRoute } from "../app/account/api/login/route";
import { POST as logoutRoute } from "../app/account/api/logout/route";
import { GET as meRoute } from "../app/account/api/me/route";
import { GET as ordersRoute } from "../app/account/api/orders/route";
import { POST as confirmResetRoute } from "../app/account/api/password-reset/confirm/route";
import { POST as requestResetRoute } from "../app/account/api/password-reset/request/route";
import { POST as registerRoute } from "../app/account/api/register/route";
import {
  CUSTOMER_SESSION_COOKIE,
  customerError,
  getPublishableKey,
  SYNTHETIC_PUBLISHABLE_KEY,
  rejectCustomerCrossSiteRequest,
  sanitizeUpstreamErrorResponse,
  setCustomerSessionCookie,
} from "../src/lib/customer-bff";

const BASE = "http://localhost:3100";
const CUSTOMER = {
  id: "cus_1",
  email: "buyer@example.ua",
  first_name: "Олена",
  last_name: null,
  phone: null,
  company_name: null,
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
  const headers = new Headers(init?.headers);
  return headers.get(name);
}

function postReq(
  path: string,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): NextRequest {
  return new NextRequest(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}

const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of [
    "MEDUSA_BACKEND_URL",
    "MEDUSA_PUBLISHABLE_KEY",
    "NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY",
    "NODE_ENV",
  ]) {
    savedEnv[key] = process.env[key];
  }
  process.env["MEDUSA_BACKEND_URL"] = "http://127.0.0.1:9000";
  process.env["MEDUSA_PUBLISHABLE_KEY"] = "pk_test_secret";
  delete process.env["NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY"];
  vi.stubEnv("NODE_ENV", "test");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (key === "NODE_ENV") continue;
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("customer BFF cookie flags", () => {
  it("sets httpOnly lax path=/ maxAge=10h, Secure only in production", async () => {
    const res = customerError("validation");
    setCustomerSessionCookie(res, "tok123");
    const cookie = res.cookies.get(CUSTOMER_SESSION_COOKIE);
    expect(cookie?.value).toBe("tok123");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.path).toBe("/");
    expect(cookie?.maxAge).toBe(60 * 60 * 10);
    expect(cookie?.secure).toBe(false);

    vi.stubEnv("NODE_ENV", "production");
    const prodRes = customerError("validation");
    setCustomerSessionCookie(prodRes, "tok123");
    expect(prodRes.cookies.get(CUSTOMER_SESSION_COOKIE)?.secure).toBe(true);
  });

  it("clears the cookie on logout and on upstream 401, with no-store", async () => {
    stubFetch(() => jsonResponse({}, 500));
    const res = await logoutRoute(postReq("/account/api/logout", {}));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    const cleared = res.cookies.get(CUSTOMER_SESSION_COOKIE);
    expect(cleared?.value).toBe("");
    expect(cleared?.maxAge).toBe(0);
    // `.get()` returns the last-written entry (legacy /account clear), so
    // path coverage is asserted on the raw Set-Cookie headers below.
    // Legacy Path=/account cookies must also be cleared, or a pre-upgrade
    // session would survive logout on the same browser until expiry.
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => /Path=\/(;|$)/.test(c))).toBe(true);
    expect(setCookies.some((c) => c.includes("Path=/account"))).toBe(true);

    const unauthorized = sanitizeUpstreamErrorResponse(401);
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.cookies.get(CUSTOMER_SESSION_COOKIE)?.value).toBe("");
    expect(unauthorized.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects cross-site POSTs and allows same-origin", () => {
    const cross = new Request(`${BASE}/account/api/login`, {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(rejectCustomerCrossSiteRequest(cross)?.status).toBe(403);

    const same = new Request(`${BASE}/account/api/login`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(rejectCustomerCrossSiteRequest(same)).toBeNull();
  });
});

describe("customer login BFF", () => {
  it("logs in, verifies via /store/customers/me, sets cookie, hides JWT and pubkey", async () => {
    const { calls } = stubFetch((url) => {
      if (url.endsWith("/auth/customer/emailpass")) {
        return jsonResponse({ token: "actorful-jwt-111" });
      }
      if (url.endsWith("/store/customers/me")) {
        return jsonResponse({ customer: CUSTOMER });
      }
      return jsonResponse({}, 404);
    });

    const res = await loginRoute(
      postReq("/account/api/login", {
        email: "  Buyer@Example.UA ",
        password: "secret123",
      }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("actorful-jwt-111");
    expect(text).not.toContain("pk_test_secret");
    expect(JSON.parse(text)).toEqual({ customer: CUSTOMER });
    expect(res.cookies.get(CUSTOMER_SESSION_COOKIE)?.value).toBe(
      "actorful-jwt-111",
    );

    const authBody = JSON.parse(String(calls[0]?.init?.body));
    expect(authBody.email).toBe("buyer@example.ua");
    expect(header(calls[0]?.init, "x-publishable-api-key")).toBeNull();
    expect(header(calls[1]?.init, "x-publishable-api-key")).toBe(
      "pk_test_secret",
    );
    expect(header(calls[1]?.init, "authorization")).toBe(
      "Bearer actorful-jwt-111",
    );
  });

  it("maps upstream 401 to sanitized unauthorized without leaking the body", async () => {
    stubFetch(() =>
      jsonResponse({ message: "SECRET_DETAIL", token: "x" }, 401),
    );
    const res = await loginRoute(
      postReq("/account/api/login", {
        email: "buyer@example.ua",
        password: "wrong-password",
      }),
    );
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).not.toContain("SECRET_DETAIL");
    expect(JSON.parse(text).code).toBe("unauthorized");
  });
});

describe("customer register BFF choreography", () => {
  it("runs identity -> create -> re-login in order and sessions only the actor-ful token", async () => {
    const { calls } = stubFetch((url) => {
      if (url.endsWith("/auth/customer/emailpass/register")) {
        return jsonResponse({ token: "actorless-jwt-222" });
      }
      if (url.endsWith("/store/customers")) {
        return jsonResponse({ customer: CUSTOMER }, 201);
      }
      if (url.endsWith("/auth/customer/emailpass")) {
        return jsonResponse({ token: "actorful-jwt-333" });
      }
      if (url.endsWith("/store/customers/me")) {
        return jsonResponse({ customer: CUSTOMER });
      }
      return jsonResponse({}, 404);
    });

    const res = await registerRoute(
      postReq("/account/api/register", {
        email: "buyer@example.ua",
        password: "Strong123!",
        first_name: "Олена",
      }),
    );
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toContain("actorless-jwt-222");
    expect(text).not.toContain("actorful-jwt-333");

    const paths = calls.map((c) => new URL(c.url).pathname);
    expect(paths).toEqual([
      "/auth/customer/emailpass/register",
      "/store/customers",
      "/auth/customer/emailpass",
      "/store/customers/me",
    ]);
    // Actorless token is used for create, never as the session cookie.
    expect(header(calls[1]?.init, "authorization")).toBe(
      "Bearer actorless-jwt-222",
    );
    expect(header(calls[1]?.init, "x-publishable-api-key")).toBe(
      "pk_test_secret",
    );
    expect(res.cookies.get(CUSTOMER_SESSION_COOKIE)?.value).toBe(
      "actorful-jwt-333",
    );
  });

  it("does not set a session cookie when customer creation fails mid-flow", async () => {
    stubFetch((url) => {
      if (url.endsWith("/auth/customer/emailpass/register")) {
        return jsonResponse({ token: "actorless-jwt-222" });
      }
      if (url.endsWith("/store/customers")) {
        return jsonResponse({ message: "SECRET_UPSTREAM" }, 409);
      }
      return jsonResponse({}, 404);
    });

    const res = await registerRoute(
      postReq("/account/api/register", {
        email: "buyer@example.ua",
        password: "Strong123!",
      }),
    );
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(text).not.toContain("SECRET_UPSTREAM");
    expect(text).not.toContain("actorless-jwt-222");
    expect(res.cookies.get(CUSTOMER_SESSION_COOKIE)?.value).not.toBe(
      "actorless-jwt-222",
    );
    expect(res.cookies.get(CUSTOMER_SESSION_COOKIE)).toBeUndefined();
  });

  it("rejects a password shorter than the artisan policy (8 chars)", async () => {
    const { fetchMock } = stubFetch(() => jsonResponse({}, 500));
    const res = await registerRoute(
      postReq("/account/api/register", {
        email: "buyer@example.ua",
        password: "short",
      }),
    );
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("customer session routes", () => {
  it("returns 200 {customer:null} without a session cookie on GET me (anonymous header probe stays console-clean)", async () => {
    const { fetchMock } = stubFetch(() => jsonResponse({}, 500));
    const res = await meRoute(new NextRequest(`${BASE}/account/api/me`));
    expect(res.status).toBe(200);
    expect(JSON.parse(await res.text())).toEqual({ customer: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clears the cookie when upstream answers 401 on GET me", async () => {
    stubFetch(() => jsonResponse({ message: "SECRET" }, 401));
    const res = await meRoute(
      new NextRequest(`${BASE}/account/api/me`, {
        headers: { cookie: `${CUSTOMER_SESSION_COOKIE}=tok123` },
      }),
    );
    expect(res.status).toBe(401);
    expect(res.cookies.get(CUSTOMER_SESSION_COOKIE)?.value).toBe("");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("maps orders upstream 503 (gate) to sanitized unavailable", async () => {
    stubFetch(() => jsonResponse({ message: "SECRET_GATE" }, 503));
    const res = await ordersRoute(
      new NextRequest(`${BASE}/account/api/orders`, {
        headers: { cookie: `${CUSTOMER_SESSION_COOKIE}=tok123` },
      }),
    );
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("unavailable");
    expect(JSON.stringify(body)).not.toContain("SECRET_GATE");
  });

  it("proxies orders DTO unchanged and injects publishable key server-side", async () => {
    const dto = { orders: [{ id: "order_1" }], next_cursor: "cur1" };
    const { calls } = stubFetch(() => jsonResponse(dto));
    const res = await ordersRoute(
      new NextRequest(`${BASE}/account/api/orders`, {
        headers: { cookie: `${CUSTOMER_SESSION_COOKIE}=tok123` },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(dto);
    expect(new URL(calls[0]!.url).pathname).toBe("/store/customer/orders");
    expect(header(calls[0]?.init, "x-publishable-api-key")).toBe(
      "pk_test_secret",
    );
  });
});

describe("customer password reset BFF", () => {
  it("always returns ok on reset request (anti-enumeration), 429 passthrough", async () => {
    stubFetch(() => jsonResponse({ message: "no such user SECRET" }, 201));
    const res = await requestResetRoute(
      postReq("/account/api/password-reset/request", {
        email: "buyer@example.ua",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("invalid_token on reset confirm does not clear an existing session", async () => {
    stubFetch(() => jsonResponse({ message: "SECRET" }, 401));
    const res = await confirmResetRoute(
      postReq(
        "/account/api/password-reset/confirm",
        { token: "aaaa.bbbb.cccc", password: "NewStrong123!" },
        { cookie: `${CUSTOMER_SESSION_COOKIE}=existing-tok` },
      ),
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.code).toBe("invalid_token");
    expect(JSON.stringify(body)).not.toContain("SECRET");
    const cookie = res.cookies.get(CUSTOMER_SESSION_COOKIE);
    expect(cookie?.value).not.toBe("");
    expect(cookie).toBeUndefined();
  });
});

describe("publishable key resolution", () => {
  it("uses only the server MEDUSA_PUBLISHABLE_KEY, never the NEXT_PUBLIC fallback", () => {
    expect(getPublishableKey()).toBe("pk_test_secret");
    delete process.env["MEDUSA_PUBLISHABLE_KEY"];
    process.env["NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY"] = "pk_fallback";
    // Falls back to Commerce's contained synthetic publishable key (seeded
    // as an `api_key` row by commerce migration Migration20261215130000),
    // never to the browser-exposed NEXT_PUBLIC value.
    expect(getPublishableKey()).toBe(SYNTHETIC_PUBLISHABLE_KEY);
    expect(getPublishableKey()).toBe("pk_synthetic_catalog");
  });

  it("trims a configured key and falls back when it is blank", () => {
    process.env["MEDUSA_PUBLISHABLE_KEY"] = "  pk_configured  ";
    expect(getPublishableKey()).toBe("pk_configured");
    process.env["MEDUSA_PUBLISHABLE_KEY"] = "   ";
    expect(getPublishableKey()).toBe(SYNTHETIC_PUBLISHABLE_KEY);
  });
});
