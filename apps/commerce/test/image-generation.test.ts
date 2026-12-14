import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FLUX_MODEL,
  DEFAULT_IMAGE_MODERATION_MODEL,
  DEFAULT_VENDOR_DAILY_LIMIT,
  DEFAULT_VENDOR_LOW_REMAINING_THRESHOLD,
  ImageGenerationError,
  buildFluxPrompt,
  createInMemoryImageGenerationQuotaStore,
  generateListingImageWithPool,
  imageGenerationEnabled,
  moderateListingImage,
  nextUtcMidnightIso,
  readImageGenerationConfig,
  readImageModerationConfig,
  resolvePreviewTokenSecret,
  secondsUntilUtcMidnight,
  signPreviewToken,
  verifyPreviewToken,
  type ImageGenerationConfig,
  type ImageModerationConfig,
} from "../src/modules/image-generation/index.js";

const TEST_SECRET = "test-preview-secret-0123456789abcdef";

function makeConfig(
  slots: string[],
  overrides: Partial<ImageGenerationConfig> = {},
): ImageGenerationConfig {
  return {
    enabled: true,
    model: DEFAULT_FLUX_MODEL,
    steps: 4,
    globalDailyLimit: 50,
    vendorDailyLimit: DEFAULT_VENDOR_DAILY_LIMIT,
    timeoutMs: 45_000,
    accounts: slots.map((slot) => ({
      slot,
      accountId: `acc-${slot}`,
      apiToken: `token-${slot}`,
    })),
    ...overrides,
  };
}

function slotFromUrl(url: string): string {
  const match = /acc-(cf-\d+)/.exec(url);
  if (!match?.[1]) throw new Error(`Unexpected URL: ${url}`);
  return match[1];
}

type FetchCall = { url: string; init?: RequestInit };

function createFetchMock(
  handler: (
    url: string,
    init: RequestInit | undefined,
  ) => Response | Promise<Response>,
) {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      return handler(url, init);
    },
  );
  return {
    calls,
    fetchMock,
    fetchImpl: fetchMock as unknown as typeof fetch,
  };
}

function successJsonResponse(text = "fake-jpeg-bytes"): Response {
  return new Response(
    JSON.stringify({
      success: true,
      result: { image: Buffer.from(text, "utf8").toString("base64") },
    }),
    { headers: { "content-type": "application/json" } },
  );
}

function providerErrorResponse(code: number, status = 400): Response {
  return new Response(
    JSON.stringify({
      success: false,
      errors: [{ code, message: "provider error" }],
    }),
    { status, headers: { "content-type": "application/json" } },
  );
}

async function captureGenerationError(
  promise: Promise<unknown>,
): Promise<ImageGenerationError> {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(ImageGenerationError);
  return error as ImageGenerationError;
}

function expectQuotaMetadata(
  error: ImageGenerationError,
  vendorDailyLimit: number,
): void {
  expect(error.vendorDailyLimit).toBe(vendorDailyLimit);
  expect(error.resetAt).toMatch(/T00:00:00\.000Z$/);
  expect(typeof error.retryAfterSeconds).toBe("number");
  expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  expect(error.retryAfterSeconds).toBeLessThanOrEqual(86_400);
}

describe("readImageGenerationConfig", () => {
  it("returns safe defaults for an empty environment", () => {
    const config = readImageGenerationConfig({});
    expect(config.enabled).toBe(false);
    expect(config.model).toBe(DEFAULT_FLUX_MODEL);
    expect(config.steps).toBe(4);
    expect(config.globalDailyLimit).toBe(50);
    expect(config.vendorDailyLimit).toBe(30);
    expect(DEFAULT_VENDOR_DAILY_LIMIT).toBe(30);
    expect(DEFAULT_VENDOR_LOW_REMAINING_THRESHOLD).toBe(5);
    expect(config.timeoutMs).toBe(45_000);
    expect(config.accounts).toEqual([]);
    expect(imageGenerationEnabled({})).toBe(false);
  });

  it("parses the JSON account pool, defaults slots and deduplicates them", () => {
    const env = {
      IMAGE_GENERATION_ENABLED: "true",
      CLOUDFLARE_AI_ACCOUNTS: JSON.stringify([
        { slot: "main", accountId: " acc-main ", apiToken: " token-main " },
        { accountId: "acc-second", apiToken: "token-second" },
        { id: "acc-third", apiToken: "token-third" },
        { slot: "main", accountId: "acc-duplicate", apiToken: "token-dup" },
      ]),
      CLOUDFLARE_ACCOUNT_ID: "acc-single-must-be-ignored",
      CLOUDFLARE_AI_TOKEN: "token-single-must-be-ignored",
    };
    const config = readImageGenerationConfig(env);
    expect(config.enabled).toBe(true);
    expect(imageGenerationEnabled(env)).toBe(true);
    expect(config.accounts).toEqual([
      { slot: "main", accountId: "acc-main", apiToken: "token-main" },
      { slot: "cf-2", accountId: "acc-second", apiToken: "token-second" },
      { slot: "cf-3", accountId: "acc-third", apiToken: "token-third" },
    ]);
  });

  it("skips invalid JSON account entries", () => {
    const config = readImageGenerationConfig({
      CLOUDFLARE_AI_ACCOUNTS: JSON.stringify([
        { slot: "blank-token", accountId: "acc-1", apiToken: "   " },
        { slot: "blank-id", accountId: "", apiToken: "token-2" },
        "not-an-object",
        { slot: "good", accountId: "acc-good", apiToken: "token-good" },
      ]),
    });
    expect(config.accounts).toEqual([
      { slot: "good", accountId: "acc-good", apiToken: "token-good" },
    ]);
  });

  it("scans numbered account pairs when JSON is not set", () => {
    const config = readImageGenerationConfig({
      CLOUDFLARE_AI_ACCOUNT_1_ID: "acc-1",
      CLOUDFLARE_AI_ACCOUNT_1_TOKEN: "token-1",
      CLOUDFLARE_AI_ACCOUNT_3_ID: "acc-3",
      CLOUDFLARE_AI_ACCOUNT_3_TOKEN: "token-3",
      CLOUDFLARE_AI_ACCOUNT_4_ID: "acc-4-without-token",
    });
    expect(config.accounts).toEqual([
      { slot: "cf-1", accountId: "acc-1", apiToken: "token-1" },
      { slot: "cf-3", accountId: "acc-3", apiToken: "token-3" },
    ]);
  });

  it("falls back to the single account pair, including after invalid JSON", () => {
    const single = {
      CLOUDFLARE_ACCOUNT_ID: "acc-single",
      CLOUDFLARE_AI_TOKEN: "token-single",
    };
    expect(readImageGenerationConfig(single).accounts).toEqual([
      { slot: "cf-1", accountId: "acc-single", apiToken: "token-single" },
    ]);
    expect(
      readImageGenerationConfig({
        ...single,
        CLOUDFLARE_AI_ACCOUNTS: "not-json",
      }).accounts,
    ).toEqual([
      { slot: "cf-1", accountId: "acc-single", apiToken: "token-single" },
    ]);
  });

  it("bounds numeric settings and validates the model", () => {
    const config = readImageGenerationConfig({
      IMAGE_GEN_MODEL: "bad model with spaces!",
      IMAGE_GEN_STEPS: "99",
      IMAGE_GEN_DAILY_LIMIT: "0",
      IMAGE_GEN_VENDOR_DAILY_LIMIT: "501",
      IMAGE_GEN_TIMEOUT_MS: "1000",
    });
    expect(config.model).toBe(DEFAULT_FLUX_MODEL);
    expect(config.steps).toBe(4);
    expect(config.globalDailyLimit).toBe(50);
    expect(config.vendorDailyLimit).toBe(30);
    expect(config.timeoutMs).toBe(45_000);

    const custom = readImageGenerationConfig({
      IMAGE_GEN_MODEL: "@cf/black-forest-labs/flux-1-dev",
      IMAGE_GEN_STEPS: "8",
      IMAGE_GEN_DAILY_LIMIT: "100",
      IMAGE_GEN_VENDOR_DAILY_LIMIT: "25",
      IMAGE_GEN_TIMEOUT_MS: "60000",
    });
    expect(custom.model).toBe("@cf/black-forest-labs/flux-1-dev");
    expect(custom.steps).toBe(8);
    expect(custom.globalDailyLimit).toBe(100);
    expect(custom.vendorDailyLimit).toBe(25);
    expect(custom.timeoutMs).toBe(60_000);
  });

  it("is disabled when enabled without any account", () => {
    expect(imageGenerationEnabled({ IMAGE_GENERATION_ENABLED: "true" })).toBe(
      false,
    );
  });
});

describe("UTC midnight reset helpers", () => {
  it("returns the next UTC midnight mid-day", () => {
    const now = new Date("2026-12-14T18:30:00.000Z");
    expect(nextUtcMidnightIso(now)).toBe("2026-12-15T00:00:00.000Z");
    expect(secondsUntilUtcMidnight(now)).toBe(19_800);
  });

  it("returns one second when one second before midnight", () => {
    const now = new Date("2026-12-14T23:59:59.000Z");
    expect(nextUtcMidnightIso(now)).toBe("2026-12-15T00:00:00.000Z");
    expect(secondsUntilUtcMidnight(now)).toBe(1);
  });

  it("returns the following midnight at exact midnight", () => {
    const now = new Date("2026-12-14T00:00:00.000Z");
    expect(nextUtcMidnightIso(now)).toBe("2026-12-15T00:00:00.000Z");
    expect(secondsUntilUtcMidnight(now)).toBe(86_400);
  });
});

describe("readImageModerationConfig", () => {
  it("is unavailable without an API key", () => {
    const config = readImageModerationConfig({});
    expect(config.apiKey).toBeNull();
    expect(config.enabled).toBe(false);
    expect(config.model).toBe(DEFAULT_IMAGE_MODERATION_MODEL);
    expect(config.timeoutMs).toBe(10_000);
  });

  it("enables with a key, respects the kill switch and bounds timeout", () => {
    expect(
      readImageModerationConfig({ OPENAI_API_KEY: " sk-live " }).enabled,
    ).toBe(true);
    expect(
      readImageModerationConfig({
        OPENAI_API_KEY: "sk-live",
        IMAGE_MODERATION_ENABLED: "false",
      }).enabled,
    ).toBe(false);
    expect(
      readImageModerationConfig({
        OPENAI_API_KEY: "sk-live",
        IMAGE_MODERATION_TIMEOUT_MS: "999999",
      }).timeoutMs,
    ).toBe(10_000);
    expect(
      readImageModerationConfig({
        OPENAI_API_KEY: "sk-live",
        IMAGE_MODERATION_TIMEOUT_MS: "5000",
      }).timeoutMs,
    ).toBe(5000);
  });
});

describe("generateListingImageWithPool round-robin", () => {
  it("rotates evenly across three accounts", async () => {
    const quota = createInMemoryImageGenerationQuotaStore();
    const { calls, fetchImpl } = createFetchMock(() => successJsonResponse());
    const config = makeConfig(["cf-1", "cf-2", "cf-3"]);

    const slotsUsed: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      const result = await generateListingImageWithPool(
        { vendorId: "vendor-1", listingId: "listing-1", prompt: "a vase" },
        { config, quota, fetchImpl },
      );
      slotsUsed.push(result.accountSlot);
      expect(result.imageBuffer.toString("utf8")).toBe("fake-jpeg-bytes");
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
      expect(result.vendorDailyLimit).toBe(30);
      expect(result.quotaResetAt).toMatch(/T00:00:00\.000Z$/);
    }

    expect(slotsUsed).toEqual(["cf-1", "cf-2", "cf-3", "cf-1"]);
    expect(calls.map((call) => slotFromUrl(call.url))).toEqual([
      "cf-1",
      "cf-2",
      "cf-3",
      "cf-1",
    ]);
    const firstBody = JSON.parse(String(calls[0]?.init?.body)) as {
      prompt: string;
      steps: number;
    };
    expect(firstBody).toEqual({ prompt: "a vase", steps: 4 });
    expect(calls[0]?.url).toContain(
      `/accounts/acc-cf-1/ai/run/${DEFAULT_FLUX_MODEL}`,
    );
  });

  it("accepts a binary image response body", async () => {
    const quota = createInMemoryImageGenerationQuotaStore();
    const { fetchImpl } = createFetchMock(
      () =>
        new Response(new Uint8Array(Buffer.from("binary-jpeg")), {
          headers: { "content-type": "image/jpeg" },
        }),
    );
    const result = await generateListingImageWithPool(
      { vendorId: "vendor-1", listingId: "listing-1", prompt: "a vase" },
      { config: makeConfig(["cf-1"]), quota, fetchImpl },
    );
    expect(result.imageBuffer.toString("utf8")).toBe("binary-jpeg");
  });

  it("returns vendorDailyLimit and quotaResetAt from config", async () => {
    const quota = createInMemoryImageGenerationQuotaStore();
    const { fetchImpl } = createFetchMock(() => successJsonResponse());
    const config = makeConfig(["cf-1"], { vendorDailyLimit: 7 });
    const before = nextUtcMidnightIso();
    const result = await generateListingImageWithPool(
      { vendorId: "vendor-1", listingId: "listing-1", prompt: "a vase" },
      { config, quota, fetchImpl },
    );
    const after = nextUtcMidnightIso();
    expect(result.vendorDailyLimit).toBe(7);
    expect([before, after]).toContain(result.quotaResetAt);
  });

  it("throws disabled without calling the provider", async () => {
    const quota = createInMemoryImageGenerationQuotaStore();
    const { calls, fetchImpl } = createFetchMock(() => successJsonResponse());
    const error = await captureGenerationError(
      generateListingImageWithPool(
        { vendorId: "vendor-1", listingId: "listing-1", prompt: "a vase" },
        { config: makeConfig(["cf-1"], { enabled: false }), quota, fetchImpl },
      ),
    );
    expect(error).toMatchObject({ code: "disabled", statusCode: 503 });
    expect(calls).toHaveLength(0);
  });
});

describe("generateListingImageWithPool provider errors", () => {
  it("marks a 3036 slot exhausted for the day, succeeds on the next slot, and resets after UTC midnight", async () => {
    let current = new Date("2026-12-14T23:00:00.000Z");
    const quota = createInMemoryImageGenerationQuotaStore(() => current);
    const callsBySlot = new Map<string, number>();
    const { fetchImpl } = createFetchMock((url) => {
      const slot = slotFromUrl(url);
      const count = (callsBySlot.get(slot) ?? 0) + 1;
      callsBySlot.set(slot, count);
      if (slot === "cf-1" && count === 1) return providerErrorResponse(3036);
      return successJsonResponse();
    });
    const config = makeConfig(["cf-1", "cf-2", "cf-3"]);
    const input = {
      vendorId: "vendor-1",
      listingId: "listing-1",
      prompt: "a vase",
    };

    const first = await generateListingImageWithPool(input, {
      config,
      quota,
      fetchImpl,
    });
    expect(first.accountSlot).toBe("cf-2");
    expect(callsBySlot.get("cf-1")).toBe(1);

    const second = await generateListingImageWithPool(input, {
      config,
      quota,
      fetchImpl,
    });
    expect(second.accountSlot).toBe("cf-2");
    expect(callsBySlot.get("cf-1")).toBe(1);

    current = new Date("2026-12-15T00:01:00.000Z");
    const third = await generateListingImageWithPool(input, {
      config,
      quota,
      fetchImpl,
    });
    expect(third.accountSlot).toBe("cf-3");

    const fourth = await generateListingImageWithPool(input, {
      config,
      quota,
      fetchImpl,
    });
    expect(fourth.accountSlot).toBe("cf-1");
    expect(callsBySlot.get("cf-1")).toBe(2);
  });

  it("retries once after a 3040 capacity error and succeeds", async () => {
    const quota = createInMemoryImageGenerationQuotaStore();
    let attempts = 0;
    const { fetchImpl } = createFetchMock(() => {
      attempts += 1;
      return attempts === 1
        ? providerErrorResponse(3040, 503)
        : successJsonResponse();
    });
    const sleep = vi.fn(async () => undefined);

    const result = await generateListingImageWithPool(
      { vendorId: "vendor-1", listingId: "listing-1", prompt: "a vase" },
      { config: makeConfig(["cf-1"]), quota, fetchImpl, sleep },
    );

    expect(result.accountSlot).toBe("cf-1");
    expect(attempts).toBe(2);
    expect(sleep).toHaveBeenCalledWith(400);
  });

  it("throws provider_timeout on timeout without refunding the reservation", async () => {
    const quota = createInMemoryImageGenerationQuotaStore();
    const { calls, fetchImpl } = createFetchMock(() => {
      const error = new Error("The operation timed out");
      error.name = "TimeoutError";
      throw error;
    });
    const config = makeConfig(["cf-1"], { vendorDailyLimit: 1 });

    const error = await captureGenerationError(
      generateListingImageWithPool(
        { vendorId: "vendor-1", listingId: "listing-1", prompt: "a vase" },
        { config, quota, fetchImpl },
      ),
    );
    expect(error).toMatchObject({ code: "provider_timeout", statusCode: 504 });
    expect(calls).toHaveLength(1);
    await expect(
      quota.reserveGeneration({
        vendorId: "vendor-1",
        globalDailyLimit: 50,
        vendorDailyLimit: 1,
      }),
    ).resolves.toEqual({ ok: false, reason: "vendor_limit" });
  });

  it("throws provider_exhausted when every slot returns 3036 and does not refund", async () => {
    const quota = createInMemoryImageGenerationQuotaStore();
    const { calls, fetchImpl } = createFetchMock(() =>
      providerErrorResponse(3036),
    );
    const config = makeConfig(["cf-1", "cf-2"], { vendorDailyLimit: 1 });

    const error = await captureGenerationError(
      generateListingImageWithPool(
        { vendorId: "vendor-1", listingId: "listing-1", prompt: "a vase" },
        { config, quota, fetchImpl },
      ),
    );
    expect(error).toMatchObject({
      code: "provider_exhausted",
      statusCode: 429,
    });
    expectQuotaMetadata(error, 1);
    expect(calls).toHaveLength(2);
    await expect(
      quota.reserveGeneration({
        vendorId: "vendor-1",
        globalDailyLimit: 50,
        vendorDailyLimit: 1,
      }),
    ).resolves.toEqual({ ok: false, reason: "vendor_limit" });
  });
});

describe("generateListingImageWithPool quota", () => {
  it("enforces the global daily limit", async () => {
    const quota = createInMemoryImageGenerationQuotaStore();
    const { calls, fetchImpl } = createFetchMock(() => successJsonResponse());
    const config = makeConfig(["cf-1"], { globalDailyLimit: 2 });
    const input = {
      vendorId: "vendor-1",
      listingId: "listing-1",
      prompt: "a vase",
    };

    await generateListingImageWithPool(input, { config, quota, fetchImpl });
    await generateListingImageWithPool(input, { config, quota, fetchImpl });
    const error = await captureGenerationError(
      generateListingImageWithPool(input, { config, quota, fetchImpl }),
    );
    expect(error).toMatchObject({ code: "quota_global", statusCode: 429 });
    expectQuotaMetadata(error, 30);
    expect(calls).toHaveLength(2);
  });

  it("enforces the per-vendor daily limit without blocking other vendors", async () => {
    const quota = createInMemoryImageGenerationQuotaStore();
    const { fetchImpl } = createFetchMock(() => successJsonResponse());
    const config = makeConfig(["cf-1"], { vendorDailyLimit: 1 });

    const first = await generateListingImageWithPool(
      { vendorId: "vendor-a", listingId: "listing-1", prompt: "a vase" },
      { config, quota, fetchImpl },
    );
    expect(first.remainingVendorDaily).toBe(0);

    const error = await captureGenerationError(
      generateListingImageWithPool(
        { vendorId: "vendor-a", listingId: "listing-2", prompt: "a vase" },
        { config, quota, fetchImpl },
      ),
    );
    expect(error).toMatchObject({ code: "quota_vendor", statusCode: 429 });
    expectQuotaMetadata(error, 1);

    const otherVendor = await generateListingImageWithPool(
      { vendorId: "vendor-b", listingId: "listing-3", prompt: "a vase" },
      { config, quota, fetchImpl },
    );
    expect(otherVendor.remainingVendorDaily).toBe(0);
  });

  it("refunds the reservation only when all slots are exhausted before any upstream call", async () => {
    const quota = createInMemoryImageGenerationQuotaStore(
      () => new Date("2026-12-14T10:00:00.000Z"),
    );
    await quota.recordSlotUsage("2026-12-14", "cf-1", true);
    await quota.recordSlotUsage("2026-12-14", "cf-2", true);
    const { calls, fetchImpl } = createFetchMock(() => successJsonResponse());
    const config = makeConfig(["cf-1", "cf-2"], { vendorDailyLimit: 1 });

    const error = await captureGenerationError(
      generateListingImageWithPool(
        { vendorId: "vendor-1", listingId: "listing-1", prompt: "a vase" },
        { config, quota, fetchImpl },
      ),
    );
    expect(error).toMatchObject({
      code: "provider_exhausted",
      statusCode: 429,
    });
    expectQuotaMetadata(error, 1);
    expect(calls).toHaveLength(0);
    await expect(
      quota.reserveGeneration({
        vendorId: "vendor-1",
        globalDailyLimit: 50,
        vendorDailyLimit: 1,
      }),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe("buildFluxPrompt", () => {
  it("redacts contacts from title, description and note", () => {
    const prompt = buildFluxPrompt({
      title: "Ceramic vase from shop@example.com",
      description:
        "Call +380 67 123 4567 or visit https://example.com/shop for details.",
      listingType: "product",
      note: "Write to maker@example.com",
    });
    expect(prompt).not.toContain("shop@example.com");
    expect(prompt).not.toContain("maker@example.com");
    expect(prompt).not.toContain("+380");
    expect(prompt).not.toContain("https://example.com");
    expect(prompt).toContain("[контакт приховано]");
  });

  it("always stays within 1800 characters", () => {
    const prompt = buildFluxPrompt({
      title: "x".repeat(500),
      description: "handmade detail ".repeat(400),
      listingType: "product",
      note: "y".repeat(600),
    });
    expect(prompt.length).toBeLessThanOrEqual(1800);
  });

  it("frames products and services differently without banning people", () => {
    const product = buildFluxPrompt({
      title: "Oak cutting board",
      categorySlug: "kitchen-woodwork",
      listingType: "product",
    });
    const service = buildFluxPrompt({
      title: "Massage therapy session",
      categorySlug: "wellness-massage",
      listingType: "service",
    });
    expect(product).toContain("product photography");
    expect(service).toContain("service listing");
    for (const prompt of [product, service]) {
      expect(prompt.toLowerCase()).not.toMatch(
        /no people|no person|no faces|without people|without a person|no humans?|exclude people/,
      );
    }
  });
});

describe("preview tokens", () => {
  const imageBuffer = Buffer.from("fake-generated-image");
  const sha256 = createHash("sha256").update(imageBuffer).digest("hex");
  const basePayload = {
    sha256,
    vendorId: "vendor-1",
    listingId: "listing-1",
    model: DEFAULT_FLUX_MODEL,
  };

  it("round-trips a valid token with the default 15 minute TTL", () => {
    const nowMs = 1_700_000_000_000;
    const { token, expiresAt } = signPreviewToken(
      { ...basePayload, nowMs },
      TEST_SECRET,
    );
    expect(expiresAt).toBe(new Date(nowMs + 15 * 60 * 1000).toISOString());

    const verified = verifyPreviewToken(
      token,
      { imageBuffer, vendorId: "vendor-1", listingId: "listing-1" },
      TEST_SECRET,
      nowMs + 1000,
    );
    expect(verified).toEqual({
      ok: true,
      payload: { ...basePayload, exp: nowMs + 15 * 60 * 1000 },
    });
  });

  it("rejects tampered image bytes and tampered vendor/listing", () => {
    const { token } = signPreviewToken(
      { ...basePayload, nowMs: 1000, ttlMs: 60_000 },
      TEST_SECRET,
    );
    expect(
      verifyPreviewToken(
        token,
        {
          imageBuffer: Buffer.from("different-bytes"),
          vendorId: "vendor-1",
          listingId: "listing-1",
        },
        TEST_SECRET,
        2000,
      ),
    ).toEqual({ ok: false, reason: "mismatch" });
    expect(
      verifyPreviewToken(
        token,
        { imageBuffer, vendorId: "vendor-2", listingId: "listing-1" },
        TEST_SECRET,
        2000,
      ),
    ).toEqual({ ok: false, reason: "mismatch" });
    expect(
      verifyPreviewToken(
        token,
        { imageBuffer, vendorId: "vendor-1", listingId: "listing-2" },
        TEST_SECRET,
        2000,
      ),
    ).toEqual({ ok: false, reason: "mismatch" });
  });

  it("rejects tampered signatures and payloads", () => {
    const { token } = signPreviewToken(
      { ...basePayload, nowMs: 1000, ttlMs: 60_000 },
      TEST_SECRET,
    );
    const [payloadPart, signaturePart] = token.split(".") as [string, string];
    const flipped =
      signaturePart[0] === "A"
        ? `B${signaturePart.slice(1)}`
        : `A${signaturePart.slice(1)}`;
    expect(
      verifyPreviewToken(
        `${payloadPart}.${flipped}`,
        { imageBuffer, vendorId: "vendor-1", listingId: "listing-1" },
        TEST_SECRET,
        2000,
      ),
    ).toEqual({ ok: false, reason: "invalid_signature" });

    const forgedPayload = Buffer.from(
      JSON.stringify({ ...basePayload, vendorId: "attacker", exp: 61_000 }),
      "utf8",
    ).toString("base64url");
    expect(
      verifyPreviewToken(
        `${forgedPayload}.${signaturePart}`,
        { imageBuffer, vendorId: "attacker", listingId: "listing-1" },
        TEST_SECRET,
        2000,
      ),
    ).toEqual({ ok: false, reason: "invalid_signature" });
  });

  it("rejects expired and malformed tokens", () => {
    const { token } = signPreviewToken(
      { ...basePayload, nowMs: 1000, ttlMs: 1000 },
      TEST_SECRET,
    );
    expect(
      verifyPreviewToken(
        token,
        { imageBuffer, vendorId: "vendor-1", listingId: "listing-1" },
        TEST_SECRET,
        2000,
      ),
    ).toEqual({ ok: false, reason: "expired" });

    for (const malformed of [
      "",
      "not-a-token",
      "onlyonepart.",
      ".sig",
      "a.b.c",
    ]) {
      expect(
        verifyPreviewToken(
          malformed,
          { imageBuffer, vendorId: "vendor-1", listingId: "listing-1" },
          TEST_SECRET,
          1000,
        ),
      ).toEqual({ ok: false, reason: "malformed" });
    }
  });

  it("resolves secrets by precedence and validates production length", () => {
    const previewFixture = "a".repeat(20);
    const medusaFixture = "b".repeat(20);
    const jwtFixture = "c".repeat(20);
    const explicitFixture = "d".repeat(20);
    expect(
      resolvePreviewTokenSecret({
        IMAGE_GEN_PREVIEW_SECRET: previewFixture,
        MEDUSA_SECRET_KEY: medusaFixture,
        JWT_SECRET: jwtFixture,
      }),
    ).toBe(previewFixture);
    expect(
      resolvePreviewTokenSecret({
        MEDUSA_SECRET_KEY: medusaFixture,
        JWT_SECRET: jwtFixture,
      }),
    ).toBe(medusaFixture);
    expect(resolvePreviewTokenSecret({ JWT_SECRET: jwtFixture })).toBe(
      jwtFixture,
    );
    expect(resolvePreviewTokenSecret({}, explicitFixture)).toBe(
      explicitFixture,
    );
    expect(() => resolvePreviewTokenSecret({})).toThrow(
      /IMAGE_GEN_PREVIEW_SECRET/,
    );
    expect(() =>
      resolvePreviewTokenSecret({
        NODE_ENV: "production",
        IMAGE_GEN_PREVIEW_SECRET: "short",
      }),
    ).toThrow(/at least 16 characters/);
  });
});

describe("moderateListingImage", () => {
  const imageBuffer = Buffer.from("fake-image-bytes");
  const config: ImageModerationConfig = {
    enabled: true,
    apiKey: "sk-test",
    model: DEFAULT_IMAGE_MODERATION_MODEL,
    timeoutMs: 10_000,
  };

  function scores(overrides: Record<string, number>): Record<string, number> {
    return {
      sexual: 0.01,
      "self-harm": 0.01,
      "self-harm/intent": 0.01,
      "self-harm/instructions": 0.01,
      violence: 0.01,
      "violence/graphic": 0.01,
      ...overrides,
    };
  }

  function moderationResponse(
    categoryScores: Record<string, number>,
    flagged: boolean,
  ): Response {
    const categories = Object.fromEntries(
      Object.entries(categoryScores).map(([key, value]) => [key, value >= 0.5]),
    );
    return new Response(
      JSON.stringify({
        results: [{ flagged, categories, category_scores: categoryScores }],
      }),
      { headers: { "content-type": "application/json" } },
    );
  }

  it("returns ok below thresholds and sends a data URL image", async () => {
    const { calls, fetchImpl } = createFetchMock(() =>
      moderationResponse(scores({}), false),
    );
    const result = await moderateListingImage(imageBuffer, "image/jpeg", {
      config,
      fetchImpl,
    });
    expect(result.status).toBe("ok");
    expect(result.model).toBe(DEFAULT_IMAGE_MODERATION_MODEL);
    expect(result.advisoryMessage).toBeNull();
    expect(result.categories).toHaveLength(6);

    const body = JSON.parse(String(calls[0]?.init?.body)) as {
      model: string;
      input: { type: string; image_url: { url: string } }[];
    };
    expect(body.model).toBe(DEFAULT_IMAGE_MODERATION_MODEL);
    expect(body.input[0]?.type).toBe("image_url");
    expect(body.input[0]?.image_url.url).toBe(
      `data:image/jpeg;base64,${imageBuffer.toString("base64")}`,
    );
  });

  it("flags sexual content as advisory, never hard", async () => {
    const { fetchImpl } = createFetchMock(() =>
      moderationResponse(scores({ sexual: 0.92 }), true),
    );
    const result = await moderateListingImage(imageBuffer, "image/jpeg", {
      config,
      fetchImpl,
    });
    expect(result.status).toBe("flagged");
    expect(result.advisoryMessage).toContain("ШІ-перевірка");
    expect(
      result.categories.find((entry) => entry.category === "sexual")?.score,
    ).toBe(0.92);
  });

  it("marks graphic violence at 0.90 as hard", async () => {
    const { fetchImpl } = createFetchMock(() =>
      moderationResponse(scores({ "violence/graphic": 0.9 }), true),
    );
    const result = await moderateListingImage(imageBuffer, "image/jpeg", {
      config,
      fetchImpl,
    });
    expect(result.status).toBe("hard");
    expect(result.advisoryMessage).toContain("ШІ-перевірка");
  });

  it("fails open as unavailable without an API key and never calls the provider", async () => {
    const { calls, fetchImpl } = createFetchMock(() =>
      moderationResponse(scores({}), false),
    );
    const result = await moderateListingImage(imageBuffer, "image/jpeg", {
      config: { ...config, enabled: false, apiKey: null },
      fetchImpl,
    });
    expect(result).toMatchObject({
      status: "unavailable",
      model: null,
      categories: [],
      advisoryMessage: null,
    });
    expect(calls).toHaveLength(0);
  });

  it("fails open as unavailable on timeout, HTTP 500 and invalid JSON", async () => {
    const timeoutFetch = createFetchMock(() => {
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    });
    await expect(
      moderateListingImage(imageBuffer, "image/jpeg", {
        config,
        fetchImpl: timeoutFetch.fetchImpl,
      }),
    ).resolves.toMatchObject({
      status: "unavailable",
      model: DEFAULT_IMAGE_MODERATION_MODEL,
      categories: [],
    });

    const serverErrorFetch = createFetchMock(
      () => new Response("oops", { status: 500 }),
    );
    await expect(
      moderateListingImage(imageBuffer, "image/jpeg", {
        config,
        fetchImpl: serverErrorFetch.fetchImpl,
      }),
    ).resolves.toMatchObject({ status: "unavailable" });

    const invalidJsonFetch = createFetchMock(
      () =>
        new Response("not-json", {
          headers: { "content-type": "application/json" },
        }),
    );
    await expect(
      moderateListingImage(imageBuffer, "image/jpeg", {
        config,
        fetchImpl: invalidJsonFetch.fetchImpl,
      }),
    ).resolves.toMatchObject({ status: "unavailable" });
  });
});
