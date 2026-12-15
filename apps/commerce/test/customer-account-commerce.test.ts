import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  isAllowedNativeCustomerStoreRoute,
  SYNTHETIC_PUBLISHABLE_KEY,
} from "../src/api/middlewares.js";
import {
  authHardeningRoutes,
  enforceCustomerRegistrationPasswordPolicy,
  validatePasswordResetRequest,
} from "../src/modules/marketplace/auth-hardening-middleware.js";
import { renderCustomerPasswordResetEmail } from "../src/modules/resend-notification/templates.js";
import { sendCustomerPasswordResetEmail } from "../src/utils/customer-email.js";

describe("native customer store allowlist", () => {
  it.each([
    ["POST", "/store/customers"],
    ["GET", "/store/customers/me"],
    ["POST", "/store/customers/me"],
    ["DELETE", "/store/customers/me/addresses/adr_123"],
    ["GET", "/store/customers/me/addresses"],
    ["GET", "/store/orders"],
    ["GET", "/store/orders?limit=10"],
  ])("allows %s %s", (method, path) => {
    expect(
      isAllowedNativeCustomerStoreRoute({ method, originalUrl: path }),
    ).toBe(true);
  });

  it.each([
    ["GET", "/store/customers"],
    ["PUT", "/store/customers"],
    ["GET", "/store/customers/cus_123"],
    ["POST", "/store/customers/cus_123"],
    ["GET", "/store/customers/members"],
    ["GET", "/store/customers/me2"],
    ["POST", "/store/orders"],
    ["GET", "/store/orders/ord_123"],
    ["GET", "/store/carts"],
    ["POST", "/store/carts"],
    ["GET", "/store/carts/cart_123"],
    ["POST", "/store/carts/cart_123/complete"],
    ["GET", "/store/products"],
    ["GET", "/store/customers/me/../orders"],
    ["GET", "/store/customers/%2e%2e/orders"],
  ])("keeps %s %s closed (404)", (method, path) => {
    expect(
      isAllowedNativeCustomerStoreRoute({ method, originalUrl: path }),
    ).toBe(false);
  });
});

describe("synthetic publishable key seeding", () => {
  it("matches the api_key row seeded by the marketplace migration", () => {
    expect(SYNTHETIC_PUBLISHABLE_KEY).toBe("pk_synthetic_catalog");
    const migration = readFileSync(
      new URL(
        "../src/modules/marketplace/migrations/Migration20261215130000.ts",
        import.meta.url,
      ),
      "utf8",
    );
    // The migration must seed this exact token as an unrevoked publishable
    // api_key (empty salt, Medusa's redacted form) with no sales channels,
    // so core's header gate passes for the storefront BFF's synthetic token.
    expect(migration).toContain(`'${SYNTHETIC_PUBLISHABLE_KEY}'`);
    expect(migration).toContain("'publishable'");
    expect(migration).toContain("'pk_syn***log'");
    expect(migration).toContain("'apk_synthetic_catalog'");
  });
});

describe("customer auth hardening routes", () => {
  function routeFor(matcher: string) {
    return authHardeningRoutes.find((route) => route.matcher === matcher);
  }

  function mockReqRes(body: unknown) {
    const json = vi.fn();
    const status = vi.fn().mockReturnValue({ json });
    const next = vi.fn();
    return {
      req: { method: "POST", body } as unknown as MedusaRequest,
      res: { status, json } as unknown as MedusaResponse,
      status,
      json,
      next: next as unknown as MedusaNextFunction,
      nextMock: next,
    };
  }

  it("wires login, register, reset-password and update for the customer actor", () => {
    for (const matcher of [
      "/auth/customer/emailpass",
      "/auth/customer/emailpass/register",
      "/auth/customer/emailpass/reset-password",
      "/auth/customer/emailpass/update",
    ]) {
      const route = routeFor(matcher);
      expect(route, matcher).toBeDefined();
      expect(route?.methods).toEqual(["POST"]);
      expect(route?.middlewares?.length).toBeGreaterThan(0);
    }
  });

  it("lowercases the customer reset identifier like the vendor route", () => {
    const { req, res, next, nextMock } = mockReqRes({
      identifier: "  Buyer.UA@Example.UA  ",
    });
    validatePasswordResetRequest(req, res, next);
    expect(nextMock).toHaveBeenCalledTimes(1);
    expect((req.body as { identifier: string }).identifier).toBe(
      "buyer.ua@example.ua",
    );
  });

  it("enforces the 8-128 password policy on customer registration", () => {
    const ok = mockReqRes({
      email: "buyer@example.ua",
      password: "ValidPassword123!",
    });
    enforceCustomerRegistrationPasswordPolicy(ok.req, ok.res, ok.next);
    expect(ok.nextMock).toHaveBeenCalledTimes(1);
    // The other register fields are left untouched for Medusa.
    expect(ok.req.body).toEqual({
      email: "buyer@example.ua",
      password: "ValidPassword123!",
    });

    for (const password of ["short", "x".repeat(129), undefined, 12345678]) {
      const bad = mockReqRes({ email: "buyer@example.ua", password });
      enforceCustomerRegistrationPasswordPolicy(bad.req, bad.res, bad.next);
      expect(bad.nextMock).not.toHaveBeenCalled();
      expect(bad.status).toHaveBeenCalledWith(400);
      expect(bad.json).toHaveBeenCalledWith(
        expect.objectContaining({ type: "invalid_data" }),
      );
    }
  });
});

describe("customer password reset template", () => {
  it("renders buyer-flavored Ukrainian copy without artisan wording", () => {
    const resetUrl =
      "https://life-mp.pp.ua/account/reset-password#token=test-token-123";
    const result = renderCustomerPasswordResetEmail(resetUrl);

    expect(result.subject).toBe("ЛАЙФ: відновлення пароля");
    expect(result.html).toContain("облікового запису покупця");
    expect(result.html).not.toContain("майстра");
    expect(result.text).not.toContain("майстра");
    expect(result.html).toContain(`href="${resetUrl}"`);
    expect(result.text).toContain(resetUrl);
    expect(result.text).toContain("15 хвилин");
  });

  it("escapes special characters in the reset URL", () => {
    const dangerousUrl =
      "https://life-mp.pp.ua/account/reset-password?foo=<bar>&token=123";
    const result = renderCustomerPasswordResetEmail(dangerousUrl);
    expect(result.html).not.toContain("<bar>");
    expect(result.html).toContain("&lt;bar&gt;");
  });
});

describe("sendCustomerPasswordResetEmail", () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      RESEND_API_KEY: "re_test_key",
      ARTISAN_EMAIL_FROM: "noreply@life.ua",
      STOREFRONT_PUBLIC_URL: "https://life-mp.pp.ua",
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  function containerWithMetadata(metadata: Record<string, unknown>) {
    const listProviderIdentities = vi.fn().mockResolvedValue([
      {
        entity_id: "buyer@example.ua",
        auth_identity: { app_metadata: metadata },
      },
    ]);
    return {
      container: {
        resolve: vi.fn().mockReturnValue({ listProviderIdentities }),
      },
      listProviderIdentities,
    };
  }

  async function flushBackground() {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  it("direct-sends via Resend with fragment link and hashed idempotency key", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "msg_resend_123" }),
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;
    const { container } = containerWithMetadata({
      customer_id: "cus_123",
    });

    const outcome = sendCustomerPasswordResetEmail(container as never, {
      identifier: "buyer@example.ua",
      token: "tok123",
    });
    expect(outcome).toBe("queued");

    await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [url, options] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    const headers = options.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe(
      `customer-password-reset/${createHash("sha256").update("tok123").digest("hex")}`,
    );
    const body = JSON.parse(options.body as string) as {
      to: string[];
      subject: string;
      html: string;
      text: string;
    };
    expect(body.to).toEqual(["buyer@example.ua"]);
    expect(body.subject).toBe("ЛАЙФ: відновлення пароля");
    expect(body.html).toContain(
      "https://life-mp.pp.ua/account/reset-password#token=tok123",
    );
    expect(body.text).toContain(
      "https://life-mp.pp.ua/account/reset-password#token=tok123",
    );
    expect(body.html).not.toContain("майстра");
  });

  it("skips staff identities carrying user_id in app_metadata", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "msg_resend_123" }),
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;
    const { container } = containerWithMetadata({ user_id: "user_123" });

    sendCustomerPasswordResetEmail(container as never, {
      identifier: "buyer@example.ua",
      token: "tok123",
    });
    await flushBackground();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("skips sending when Resend / storefront env is not configured", async () => {
    const mockFetch = vi.fn();
    globalThis.fetch = mockFetch as unknown as typeof fetch;
    delete process.env["RESEND_API_KEY"];
    const { container } = containerWithMetadata({
      customer_id: "cus_123",
    });

    const outcome = sendCustomerPasswordResetEmail(container as never, {
      identifier: "buyer@example.ua",
      token: "tok123",
    });
    expect(outcome).toBe("skipped");
    await flushBackground();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
