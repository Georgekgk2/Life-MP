import { describe, expect, it, vi } from "vitest";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  CreateArtisanApplicationInput,
  normalizePortfolioValue,
} from "../src/modules/marketplace/artisan-application-intake.js";
import {
  applyPublicIntakeCors,
  createPublicIntakeRateLimiter,
  publicArtisanIntakeRateLimiter,
} from "../src/modules/marketplace/public-intake-middleware.js";

function createMockReqRes(overrides?: {
  method?: string;
  headers?: Record<string, string | undefined>;
  ip?: string;
  remoteAddress?: string;
}) {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let jsonBody: unknown;
  let ended = false;

  const req = {
    method: overrides?.method ?? "POST",
    headers: overrides?.headers ?? {},
    ip: overrides?.ip ?? "203.0.113.10",
    socket: {
      remoteAddress:
        overrides?.remoteAddress ?? overrides?.ip ?? "203.0.113.10",
    },
  } as unknown as MedusaRequest;

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(body: unknown) {
      jsonBody = body;
      return res;
    },
    end() {
      ended = true;
      return res;
    },
  } as unknown as MedusaResponse;

  return {
    req,
    res,
    getStatus: () => statusCode,
    getJson: () => jsonBody,
    getHeaders: () => headers,
    isEnded: () => ended,
  };
}

describe("CreateArtisanApplicationInput", () => {
  const validPayload = {
    name: "  Крістіна Майстер  ",
    workshop_name: "  Тепло Глини  ",
    category: "pottery",
    description:
      "Виготовляємо натуральний керамічний посуд ручної роботи з української глини.",
    email: "artisan@example.ua",
    phone: "+380 67 123 45 67",
    portfolio_url: "  @teplo_hlyny  ",
    accepted_terms: true as const,
    accepted_privacy_policy: true as const,
  };

  it("trims whitespace and accepts social handles as portfolio_url", () => {
    const parsed = CreateArtisanApplicationInput.safeParse(validPayload);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.name).toBe("Крістіна Майстер");
      expect(parsed.data.workshop_name).toBe("Тепло Глини");
      expect(parsed.data.portfolio_url).toBe("@teplo_hlyny");
    }
  });

  it("allows http/https URLs and rejects non-allowlisted URI schemes in portfolio_url", () => {
    for (const allowedUrl of [
      "https://instagram.com/craft_pottery",
      "http://craft.example.ua/works",
      "@craft_pottery",
      "",
    ]) {
      const parsed = CreateArtisanApplicationInput.safeParse({
        ...validPayload,
        portfolio_url: allowedUrl,
      });
      expect(parsed.success).toBe(true);
    }

    for (const unsafeUrl of [
      "javascript:alert(1)",
      "DATA:text/html,<script>",
      "  vbscript:msgbox(1)",
      "ftp://example.com/archive.zip",
      "file:///etc/passwd",
      "mailto:test@example.com",
      "//evil.com/path",
      "not-a-domain",
      "has spaces.com/work",
    ]) {
      const parsed = CreateArtisanApplicationInput.safeParse({
        ...validPayload,
        portfolio_url: unsafeUrl,
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("normalizes bare domain portfolio links to https:// and rejects overly long normalized values", () => {
    const bareInstagram = CreateArtisanApplicationInput.safeParse({
      ...validPayload,
      portfolio_url: "instagram.com/craft_workshop",
    });
    expect(bareInstagram.success).toBe(true);
    if (bareInstagram.success) {
      expect(bareInstagram.data.portfolio_url).toBe(
        "https://instagram.com/craft_workshop",
      );
    }

    const bareWww = CreateArtisanApplicationInput.safeParse({
      ...validPayload,
      portfolio_url: "www.example.ua/shop",
    });
    expect(bareWww.success).toBe(true);
    if (bareWww.success) {
      expect(bareWww.data.portfolio_url).toBe("https://www.example.ua/shop");
    }

    const longBare = `instagram.com/${"a".repeat(185)}`;
    expect(normalizePortfolioValue(longBare)).toBeNull();
  });

  it("rejects unaccepted terms with Ukrainian validation message", () => {
    const parsed = CreateArtisanApplicationInput.safeParse({
      ...validPayload,
      accepted_terms: false,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toContain("правилами спільноти");
    }
  });

  it("rejects missing or unaccepted personal data privacy consent", () => {
    const parsed = CreateArtisanApplicationInput.safeParse({
      ...validPayload,
      accepted_privacy_policy: false,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toContain("персональних даних");
    }
  });
});

describe("createPublicIntakeRateLimiter", () => {
  it("allows up to maxRequests and rejects the next POST with 429 and Retry-After", () => {
    let now = 1_000_000;
    const limiter = createPublicIntakeRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      now: () => now,
    });

    const next = vi.fn();
    const first = createMockReqRes({ remoteAddress: "198.51.100.5" });
    const second = createMockReqRes({ remoteAddress: "198.51.100.5" });
    const third = createMockReqRes({ remoteAddress: "198.51.100.5" });

    limiter.middleware(first.req, first.res, next);
    limiter.middleware(second.req, second.res, next);
    limiter.middleware(third.req, third.res, next);

    expect(next).toHaveBeenCalledTimes(2);
    expect(third.getStatus()).toBe(429);
    expect(third.getHeaders()["retry-after"]).toBe("60");

    // Different socket IP still succeeds
    const otherIp = createMockReqRes({ remoteAddress: "198.51.100.9" });
    limiter.middleware(otherIp.req, otherIp.res, next);
    expect(next).toHaveBeenCalledTimes(3);

    // After window expires, original IP can submit again
    now += 61_000;
    const fourth = createMockReqRes({ remoteAddress: "198.51.100.5" });
    limiter.middleware(fourth.req, fourth.res, next);
    expect(next).toHaveBeenCalledTimes(4);
  });

  it("ignores caller-supplied X-Forwarded-For by default so spoofing cannot bypass rate limiting", () => {
    const limiter = createPublicIntakeRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
    });
    const next = vi.fn();

    const r1 = createMockReqRes({
      remoteAddress: "172.18.0.2",
      headers: { "x-forwarded-for": "1.1.1.1" },
    });
    const r2 = createMockReqRes({
      remoteAddress: "172.18.0.2",
      headers: { "x-forwarded-for": "2.2.2.2" },
    });
    const r3 = createMockReqRes({
      remoteAddress: "172.18.0.2",
      headers: { "x-forwarded-for": "3.3.3.3" },
    });

    limiter.middleware(r1.req, r1.res, next);
    limiter.middleware(r2.req, r2.res, next);
    limiter.middleware(r3.req, r3.res, next);

    expect(next).toHaveBeenCalledTimes(2);
    expect(r3.getStatus()).toBe(429);
  });

  it("uses rightmost non-private X-Forwarded-For hop when trustProxy is enabled", () => {
    const limiter = createPublicIntakeRateLimiter({
      maxRequests: 1,
      windowMs: 60_000,
      trustProxy: true,
    });
    const next = vi.fn();

    // Attacker spoofs leftmost hop, but edge proxy appended real peer 203.0.113.55
    const r1 = createMockReqRes({
      remoteAddress: "172.18.0.2",
      headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.55, 10.0.0.5" },
    });
    const r2 = createMockReqRes({
      remoteAddress: "172.18.0.2",
      headers: { "x-forwarded-for": "198.51.100.2, 203.0.113.55, 10.0.0.5" },
    });

    limiter.middleware(r1.req, r1.res, next);
    limiter.middleware(r2.req, r2.res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(r2.getStatus()).toBe(429);
  });

  it("ignores X-Forwarded-For from direct public socket peers even when trustProxy is enabled", () => {
    const limiter = createPublicIntakeRateLimiter({
      maxRequests: 1,
      windowMs: 60_000,
      trustProxy: true,
    });
    const next = vi.fn();

    const r1 = createMockReqRes({
      remoteAddress: "198.51.100.77",
      headers: { "x-forwarded-for": "203.0.113.1" },
    });
    const r2 = createMockReqRes({
      remoteAddress: "198.51.100.77",
      headers: { "x-forwarded-for": "203.0.113.2" },
    });

    limiter.middleware(r1.req, r1.res, next);
    limiter.middleware(r2.req, r2.res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(r2.getStatus()).toBe(429);
  });

  it("enforces global burst cap across distinct client IPs", () => {
    const limiter = createPublicIntakeRateLimiter({
      maxRequests: 2,
      globalMaxRequests: 3,
      windowMs: 60_000,
    });
    const next = vi.fn();

    for (const ip of ["198.51.100.1", "198.51.100.2", "198.51.100.3"]) {
      const ctx = createMockReqRes({ remoteAddress: ip });
      limiter.middleware(ctx.req, ctx.res, next);
    }

    const fourth = createMockReqRes({ remoteAddress: "198.51.100.4" });
    limiter.middleware(fourth.req, fourth.res, next);

    expect(next).toHaveBeenCalledTimes(3);
    expect(fourth.getStatus()).toBe(429);
  });

  it("does not rate-limit OPTIONS preflight requests", () => {
    const limiter = createPublicIntakeRateLimiter({
      maxRequests: 1,
      windowMs: 60_000,
    });
    const next = vi.fn();
    const reqRes = createMockReqRes({ method: "OPTIONS" });
    limiter.middleware(reqRes.req, reqRes.res, next);
    limiter.middleware(reqRes.req, reqRes.res, next);
    expect(next).toHaveBeenCalledTimes(2);
  });

  it("configures publicArtisanIntakeRateLimiter for 50 requests per IP window", () => {
    publicArtisanIntakeRateLimiter.reset();
    try {
      const next = vi.fn();
      for (let i = 0; i < 50; i += 1) {
        const ctx = createMockReqRes({ remoteAddress: "172.19.0.6" });
        publicArtisanIntakeRateLimiter.middleware(ctx.req, ctx.res, next);
      }
      expect(next).toHaveBeenCalledTimes(50);

      const fiftyFirst = createMockReqRes({ remoteAddress: "172.19.0.6" });
      publicArtisanIntakeRateLimiter.middleware(
        fiftyFirst.req,
        fiftyFirst.res,
        next,
      );
      expect(fiftyFirst.getStatus()).toBe(429);
    } finally {
      publicArtisanIntakeRateLimiter.reset();
    }
  });
});

describe("applyPublicIntakeCors", () => {
  it("echoes allowed STORE_CORS origin and handles OPTIONS preflight with 204", () => {
    const prev = process.env["STORE_CORS"];
    process.env["STORE_CORS"] = "https://life-mp.pp.ua,http://127.0.0.1:3000";
    try {
      const next = vi.fn();
      const allowed = createMockReqRes({
        method: "OPTIONS",
        headers: { origin: "https://life-mp.pp.ua" },
      });
      applyPublicIntakeCors(allowed.req, allowed.res, next);
      expect(allowed.getStatus()).toBe(204);
      expect(allowed.isEnded()).toBe(true);
      expect(allowed.getHeaders()["access-control-allow-origin"]).toBe(
        "https://life-mp.pp.ua",
      );
      expect(next).not.toHaveBeenCalled();

      const disallowed = createMockReqRes({
        method: "POST",
        headers: { origin: "https://evil.example" },
      });
      applyPublicIntakeCors(disallowed.req, disallowed.res, next);
      expect(
        disallowed.getHeaders()["access-control-allow-origin"],
      ).toBeUndefined();
      expect(next).toHaveBeenCalledTimes(1);
    } finally {
      if (prev === undefined) {
        delete process.env["STORE_CORS"];
      } else {
        process.env["STORE_CORS"] = prev;
      }
    }
  });
});
