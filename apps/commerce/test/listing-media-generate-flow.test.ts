import sharp from "sharp";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { POST as generateImage } from "../src/api/vendor/marketplace/listings/[listing_id]/media/generate/route.js";
import { POST as attachGenerated } from "../src/api/vendor/marketplace/listings/[listing_id]/media/generate/attach/route.js";
import { POST as submitListing } from "../src/api/vendor/marketplace/listings/[listing_id]/submit/route.js";
import { storeAndAttach } from "../src/modules/marketplace/listing-media-transfer.js";
import { detectListingImageFormat } from "../src/modules/marketplace/listing-media-image.js";
import {
  ImageGenerationError,
  signPreviewToken,
  verifyPreviewToken,
} from "../src/modules/image-generation/index.js";

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  imageEnabled: vi.fn(() => true),
  submitRun: vi.fn(),
  decideRun: vi.fn(),
  checkCompliance: vi.fn(),
  moderationEnabled: vi.fn(() => true),
  notifyStaffOfSubmission: vi.fn(),
  notifyListingDecision: vi.fn(),
  notifyStaffModerationWarning: vi.fn(),
}));

vi.mock("../src/modules/image-generation/index.js", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../src/modules/image-generation/index.js")
    >();
  return {
    ...actual,
    generateListingImageWithPool: (
      ...args: Parameters<typeof actual.generateListingImageWithPool>
    ) => mocks.generate(...args),
    imageGenerationEnabled: () => mocks.imageEnabled(),
  };
});

vi.mock("../src/workflows/submit-catalog-listing", () => ({
  submitCatalogListingWorkflow: () => ({ run: mocks.submitRun }),
}));

vi.mock("../src/workflows/decide-catalog-listing.js", () => ({
  decideCatalogListingWorkflow: () => ({ run: mocks.decideRun }),
}));

vi.mock("../src/utils/artisan-email", () => ({
  notifyStaffOfSubmission: mocks.notifyStaffOfSubmission,
  notifyListingDecision: mocks.notifyListingDecision,
  notifyStaffModerationWarning: mocks.notifyStaffModerationWarning,
}));

vi.mock("../src/modules/ai-draft/provider.js", () => ({
  moderationEnabled: mocks.moderationEnabled,
  checkListingCompliance: mocks.checkCompliance,
}));

const SECRET = "test-preview-secret-0123456789abcdef";
const MODEL = "@cf/black-forest-labs/flux-1-schnell";
const listingId = "listing_1";
const vendorId = "vendor_1";

let savedEnv: Record<string, string | undefined> = {};

beforeAll(() => {
  const keys = [
    "IMAGE_GEN_PREVIEW_SECRET",
    "OPENAI_API_KEY",
    "ARTISAN_CABINET_MODE",
    "AUTO_APPROVE_LISTINGS",
  ];
  savedEnv = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env["IMAGE_GEN_PREVIEW_SECRET"] = SECRET;
  delete process.env["OPENAI_API_KEY"];
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.imageEnabled.mockReturnValue(true);
  mocks.moderationEnabled.mockReturnValue(true);
  mocks.notifyStaffOfSubmission.mockReturnValue("queued");
  mocks.notifyListingDecision.mockResolvedValue("queued");
  mocks.notifyStaffModerationWarning.mockReturnValue("queued");
  delete process.env["ARTISAN_CABINET_MODE"];
  delete process.env["AUTO_APPROVE_LISTINGS"];
});

async function pngBuffer(background = "#336699"): Promise<Buffer> {
  return sharp({
    create: { width: 16, height: 16, channels: 3, background },
  })
    .png()
    .toBuffer();
}

function baseListing() {
  return {
    id: listingId,
    vendor_id: vendorId,
    state: "draft",
    title: "Глиняне горнятко",
    description: "Горнятко для улюблених напоїв.",
    category_slug: "keramika-i-posud",
    listing_type: "product",
    updated_at: new Date("2026-12-12T12:00:00.123Z"),
  };
}

function makeService(
  options: {
    media?: Record<string, unknown>[];
    listing?: ReturnType<typeof baseListing>;
  } = {},
) {
  const listing = options.listing ?? baseListing();
  const service = {
    listVendorMembers: vi.fn(async () => [
      {
        id: "member_1",
        vendor_id: vendorId,
        auth_identity_id: "auth_1",
        role: "owner",
        active: true,
      },
    ]),
    retrieveCatalogListing: vi.fn(async () => listing),
    listListingMedias: vi.fn(async () => options.media ?? []),
    createAuditEvents: vi.fn(async () => ({ id: "audit_1" })),
    attachListingMedia: vi.fn(async (input: Record<string, unknown>) => ({
      id: "media_new",
      listing_id: input["listingId"],
      vendor_id: input["vendorId"],
      storage_key: input["storageKey"],
      mime_type: input["mimeType"],
      width: input["width"],
      height: input["height"],
      size_bytes: input["sizeBytes"],
      position: 0,
      created_at: "2026-12-14T10:00:00.000Z",
      source: input["source"],
      generation_model: input["generationModel"],
      moderation_status: input["moderationStatus"],
      moderation_categories: input["moderationCategories"],
      moderation_advisory: input["moderationAdvisory"],
      moderated_at: input["moderatedAt"],
    })),
  };
  const fileService = {
    createFiles: vi.fn(async () => ({ id: "stored-key-1" })),
    deleteFiles: vi.fn(async () => undefined),
  };
  const scope = {
    resolve: (key: unknown) => {
      if (key === "marketplace") return service;
      if (key === Modules.FILE) return fileService;
      if (key === ContainerRegistrationKeys.LOGGER)
        return { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
      throw new Error(`unexpected resolve: ${String(key)}`);
    },
  };
  return { listing, service, fileService, scope };
}

// Helper kept tiny because routes above use the same chain shape in tests.
function makeContext(scope: unknown, body: unknown) {
  let statusCode = 200;
  let responseBody: Record<string, unknown> = {};
  const req = {
    params: { listing_id: listingId },
    body,
    auth_context: { actor_id: "vendor_user_1", auth_identity_id: "auth_1" },
    scope,
  } as unknown as MedusaRequest;
  const setHeader = vi.fn();
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      responseBody = payload as Record<string, unknown>;
      return res;
    },
    setHeader,
    set: vi.fn(function (this: unknown) {
      return res;
    }),
  } as unknown as MedusaResponse;
  return {
    req,
    res,
    setHeader,
    getStatus: () => statusCode,
    getBody: () => responseBody,
  };
}

describe("storeAndAttach unified moderation pipeline", () => {
  it.each(["ok", "flagged", "hard", "unavailable"] as const)(
    "moderates %s identically for upload and generated sources",
    async (status) => {
      for (const source of ["upload", "generated"] as const) {
        const { service, fileService, scope } = makeService();
        const moderateImage = vi.fn(async () => ({
          status,
          model: "omni-moderation-latest",
          categories: [{ category: "sexual", score: 0.9, flagged: true }],
          advisoryMessage:
            status === "flagged" || status === "hard"
              ? "Фото варто перевірити."
              : null,
          moderatedAt: "2026-12-14T10:01:00.000Z",
        }));
        const result = await storeAndAttach(
          scope as never,
          { listingId, vendorId, actorId: "vendor_user_1" },
          await pngBuffer(),
          {
            source,
            generationModel: source === "generated" ? MODEL : null,
            moderateImage: moderateImage as never,
          },
        );
        expect(moderateImage).toHaveBeenCalledTimes(1);
        const [bufferArg, mimeArg] = moderateImage.mock.calls[0] as [
          Buffer,
          string,
        ];
        expect(mimeArg).toBe("image/webp");
        expect(detectListingImageFormat(bufferArg)).toBe("webp");
        expect(fileService.createFiles).toHaveBeenCalledTimes(1);
        expect(service.attachListingMedia).toHaveBeenCalledWith(
          expect.objectContaining({
            listingId,
            vendorId,
            source,
            generationModel: source === "generated" ? MODEL : null,
            moderationStatus: status,
            moderationCategories: [
              { category: "sexual", score: 0.9, flagged: true },
            ],
            moderationAdvisory:
              status === "flagged" || status === "hard"
                ? "Фото варто перевірити."
                : null,
            moderatedAt: "2026-12-14T10:01:00.000Z",
          }),
        );
        expect(result).toMatchObject({
          id: "media_new",
          source,
          moderation_status: status,
        });
        expect(result).not.toHaveProperty("generation_model");
      }
    },
  );

  it("fails open to unavailable when the moderator throws", async () => {
    const { service, scope } = makeService();
    const moderateImage = vi.fn(async () => {
      throw new Error("moderator down");
    });
    const result = await storeAndAttach(
      scope as never,
      { listingId, vendorId, actorId: "vendor_user_1" },
      await pngBuffer(),
      {
        source: "generated",
        generationModel: MODEL,
        moderateImage: moderateImage as never,
      },
    );
    expect(result.moderation_status).toBe("unavailable");
    expect(service.attachListingMedia).toHaveBeenCalledWith(
      expect.objectContaining({ moderationStatus: "unavailable" }),
    );
  });
});

describe("POST media/generate", () => {
  it("signs a preview token for the processed WebP and audits without prompt/token", async () => {
    const { service, scope } = makeService();
    mocks.generate.mockResolvedValue({
      imageBuffer: await pngBuffer(),
      model: MODEL,
      accountSlot: "cf-1",
      latencyMs: 42,
      remainingVendorDaily: 7,
      vendorDailyLimit: 30,
      quotaResetAt: "2026-12-15T00:00:00.000Z",
    });
    const ctx = makeContext(scope, { consent: true, note: "теплий тон" });

    await generateImage(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(200);
    const body = ctx.getBody();
    expect(body["model"]).toBe(MODEL);
    expect(body["remaining_vendor_daily"]).toBe(7);
    expect(body["vendor_daily_limit"]).toBe(30);
    expect(body["quota_reset_at"]).toBe("2026-12-15T00:00:00.000Z");
    expect(typeof body["expires_at"]).toBe("string");
    const dataUrl = body["preview_data_url"] as string;
    expect(dataUrl.startsWith("data:image/webp;base64,")).toBe(true);
    const processed = Buffer.from(dataUrl.split(",")[1] as string, "base64");
    expect(detectListingImageFormat(processed)).toBe("webp");
    const verified = verifyPreviewToken(
      body["preview_token"] as string,
      { imageBuffer: processed, vendorId, listingId },
      SECRET,
    );
    expect(verified.ok).toBe(true);
    if (verified.ok) expect(verified.payload.model).toBe(MODEL);

    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({ vendorId, listingId }),
    );
    const promptArg = mocks.generate.mock.calls[0][0].prompt as string;
    expect(promptArg).toContain("Глиняне горнятко");

    expect(service.createAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_id: "vendor_user_1",
        actor_type: "vendor_member",
        action: "image_generation.requested",
        tenant_id: vendorId,
        listing_id: listingId,
        payload: {
          account_slot: "cf-1",
          model: MODEL,
          latency_ms: 42,
          outcome: "success",
        },
      }),
    );
    const auditJson = JSON.stringify(service.createAuditEvents.mock.calls);
    expect(auditJson).not.toContain("prompt");
    expect(auditJson).not.toContain(body["preview_token"] as string);
    expect(auditJson).not.toContain("accountId");
    expect(auditJson).not.toContain("acc-");
  });

  it("maps ImageGenerationError to status + Ukrainian message and audits the code", async () => {
    const { service, scope } = makeService();
    mocks.generate.mockRejectedValue(new ImageGenerationError("quota_vendor"));
    const ctx = makeContext(scope, { consent: true });

    await generateImage(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(429);
    expect(ctx.getBody()["code"]).toBe("quota_vendor");
    expect(ctx.getBody()["message"]).toContain("денний ліміт");
    expect(ctx.getBody()["reset_at"]).toMatch(/T00:00:00\.000Z$/);
    expect(ctx.getBody()["retry_after_seconds"]).toBeGreaterThanOrEqual(1);
    expect(ctx.getBody()["retry_after_seconds"]).toBeLessThanOrEqual(86_400);
    expect(ctx.setHeader).toHaveBeenCalledWith(
      "Retry-After",
      String(ctx.getBody()["retry_after_seconds"]),
    );
    expect(ctx.getBody()).not.toHaveProperty("vendor_daily_limit");
    expect(service.createAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "image_generation.requested",
        payload: expect.objectContaining({ outcome: "quota_vendor" }),
      }),
    );
  });

  it("passes error quota metadata through on 429", async () => {
    const { scope } = makeService();
    mocks.generate.mockRejectedValue(
      new ImageGenerationError("quota_global", undefined, {
        resetAt: "2026-12-15T00:00:00.000Z",
        retryAfterSeconds: 123,
        vendorDailyLimit: 30,
      }),
    );
    const ctx = makeContext(scope, { consent: true });

    await generateImage(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(429);
    expect(ctx.getBody()["code"]).toBe("quota_global");
    expect(ctx.getBody()["reset_at"]).toBe("2026-12-15T00:00:00.000Z");
    expect(ctx.getBody()["retry_after_seconds"]).toBe(123);
    expect(ctx.getBody()["vendor_daily_limit"]).toBe(30);
    expect(ctx.setHeader).toHaveBeenCalledWith("Retry-After", "123");
  });

  it("returns 503 without generating when image generation is disabled", async () => {
    const { scope } = makeService();
    mocks.imageEnabled.mockReturnValue(false);
    const ctx = makeContext(scope, { consent: true });

    await generateImage(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(503);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("rejects a missing consent with 400", async () => {
    const { scope } = makeService();
    const ctx = makeContext(scope, { note: "без згоди" });

    await generateImage(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(400);
    expect(mocks.generate).not.toHaveBeenCalled();
  });
});

describe("POST media/generate/attach", () => {
  it("attaches a verified generated preview through storeAndAttach", async () => {
    const { service, scope } = makeService();
    const buffer = await pngBuffer("#aa5500");
    const { createHash } = await import("node:crypto");
    const token = signPreviewToken(
      {
        sha256: createHash("sha256").update(buffer).digest("hex"),
        vendorId,
        listingId,
        model: MODEL,
      },
      SECRET,
    ).token;
    const ctx = makeContext(scope, {
      preview_data_url: `data:image/png;base64,${buffer.toString("base64")}`,
      preview_token: token,
    });

    await attachGenerated(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(201);
    expect(ctx.getBody()["media"]).toMatchObject({
      source: "generated",
      moderation_status: "unavailable",
    });
    expect(service.attachListingMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "generated",
        generationModel: MODEL,
      }),
    );
  });

  it("rejects a token issued for another vendor with 422", async () => {
    const { service, scope } = makeService();
    const buffer = await pngBuffer("#00aa55");
    const { createHash } = await import("node:crypto");
    const token = signPreviewToken(
      {
        sha256: createHash("sha256").update(buffer).digest("hex"),
        vendorId: "vendor_other",
        listingId,
        model: MODEL,
      },
      SECRET,
    ).token;
    const ctx = makeContext(scope, {
      preview_data_url: `data:image/png;base64,${buffer.toString("base64")}`,
      preview_token: token,
    });

    await attachGenerated(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(422);
    expect(ctx.getBody()).toEqual({
      code: "invalid_preview_token",
      message:
        "Термін дії попереднього перегляду минув або дані пошкоджено. Згенеруйте фото ще раз.",
    });
    expect(service.attachListingMedia).not.toHaveBeenCalled();
  });

  it("rejects tampered bytes that do not match the token hash", async () => {
    const { service, scope } = makeService();
    const original = await pngBuffer("#0055aa");
    const tampered = await pngBuffer("#aa0055");
    const { createHash } = await import("node:crypto");
    const token = signPreviewToken(
      {
        sha256: createHash("sha256").update(original).digest("hex"),
        vendorId,
        listingId,
        model: MODEL,
      },
      SECRET,
    ).token;
    const ctx = makeContext(scope, {
      preview_data_url: `data:image/png;base64,${tampered.toString("base64")}`,
      preview_token: token,
    });

    await attachGenerated(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(422);
    expect(ctx.getBody()["code"]).toBe("invalid_preview_token");
    expect(service.attachListingMedia).not.toHaveBeenCalled();
  });

  it("rejects an expired token with 422", async () => {
    const { service, scope } = makeService();
    const buffer = await pngBuffer("#5500aa");
    const { createHash } = await import("node:crypto");
    const token = signPreviewToken(
      {
        sha256: createHash("sha256").update(buffer).digest("hex"),
        vendorId,
        listingId,
        model: MODEL,
        ttlMs: -1_000,
      },
      SECRET,
    ).token;
    const ctx = makeContext(scope, {
      preview_data_url: `data:image/png;base64,${buffer.toString("base64")}`,
      preview_token: token,
    });

    await attachGenerated(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(422);
    expect(ctx.getBody()["code"]).toBe("invalid_preview_token");
    expect(service.attachListingMedia).not.toHaveBeenCalled();
  });
});

describe("submit auto-approve hard-flag media gate", () => {
  const submittedAt = "2026-12-11T10:00:00.000Z";

  function setupSubmit(mediaStatus: string) {
    process.env["ARTISAN_CABINET_MODE"] = "closed-beta";
    process.env["AUTO_APPROVE_LISTINGS"] = "true";
    const listing = baseListing();
    const { service, scope } = makeService({
      listing,
      media: [{ id: "media_1", moderation_status: mediaStatus }],
    });
    mocks.submitRun.mockResolvedValue({
      result: { ...listing, state: "submitted", submitted_at: submittedAt },
    });
    mocks.decideRun.mockResolvedValue({
      result: {
        listing: { ...listing, state: "approved" },
        decision: { id: "decision_1" },
      },
    });
    mocks.checkCompliance.mockResolvedValue({
      verdict: "ok",
      risk_level: "none",
      reasons: [],
    });
    return { listing, service, scope };
  }

  it.each(["ok", "flagged", "unavailable"] as const)(
    "auto-approves when moderation_status is %s",
    async (status) => {
      const { service, scope } = setupSubmit(status);
      const ctx = makeContext(scope, {});

      await submitListing(ctx.req, ctx.res);

      expect(ctx.getStatus()).toBe(200);
      expect(
        (ctx.getBody()["listing"] as Record<string, unknown>)["state"],
      ).toBe("approved");
      expect(mocks.decideRun).toHaveBeenCalledTimes(1);
      expect(mocks.notifyStaffModerationWarning).not.toHaveBeenCalled();
      expect(service.createAuditEvents).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: "auto_moderation_flagged" }),
      );
    },
  );

  it("holds submitted and flags staff only on moderation_status hard", async () => {
    const { service, scope } = setupSubmit("hard");
    const ctx = makeContext(scope, {});

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(200);
    expect((ctx.getBody()["listing"] as Record<string, unknown>)["state"]).toBe(
      "submitted",
    );
    expect(mocks.decideRun).not.toHaveBeenCalled();
    expect(mocks.checkCompliance).not.toHaveBeenCalled();
    expect(service.createAuditEvents).toHaveBeenCalledWith({
      actor_id: "system:auto-approve",
      actor_type: "staff_user",
      action: "auto_moderation_flagged",
      tenant_id: vendorId,
      listing_id: listingId,
      payload: {
        reasons: ["Фото позиції потребує ручної перевірки модератора."],
      },
    });
    expect(mocks.notifyStaffModerationWarning).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        listingId,
        reasons: ["Фото позиції потребує ручної перевірки модератора."],
      }),
    );
    expect(mocks.notifyListingDecision).not.toHaveBeenCalled();
  });
});
