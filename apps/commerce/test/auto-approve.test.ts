import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { isAutoApproveEnabled } from "../src/modules/marketplace/authorization.js";
import { handleCreateArtisanApplication } from "../src/modules/marketplace/artisan-application-intake.js";
import { POST as submitListing } from "../src/api/vendor/marketplace/listings/[listing_id]/submit/route.js";
import { runComplianceCheckWithRetry } from "../src/api/vendor/marketplace/listings/[listing_id]/submit/route.js";
import {
  findHighRiskComplianceReasons,
  parseCompliancePriceVariants,
} from "../src/modules/ai-draft/listing-compliance-guard.js";

const mocks = vi.hoisted(() => ({
  submitRun: vi.fn(),
  decideRun: vi.fn(),
  notifyStaffOfSubmission: vi.fn(),
  notifyListingDecision: vi.fn(),
  notifyApplicationDecision: vi.fn(),
  notifyStaffModerationWarning: vi.fn(),
  checkCompliance: vi.fn(),
  moderationShadowEnabled: vi.fn(() => false),
  runModerationShadowWithOpenAi: vi.fn(),
}));

vi.mock("../src/workflows/submit-catalog-listing", () => ({
  submitCatalogListingWorkflow: () => ({ run: mocks.submitRun }),
}));

vi.mock("../src/workflows/decide-catalog-listing.js", () => ({
  decideCatalogListingWorkflow: () => ({ run: mocks.decideRun }),
}));

vi.mock("../src/utils/artisan-email", () => ({
  notifyStaffOfSubmission: mocks.notifyStaffOfSubmission,
  notifyListingDecision: mocks.notifyListingDecision,
  notifyApplicationDecision: mocks.notifyApplicationDecision,
  notifyStaffModerationWarning: mocks.notifyStaffModerationWarning,
}));

vi.mock("../src/modules/ai-draft/gemini-client.js", () => ({
  checkListingComplianceWithGemini: mocks.checkCompliance,
}));

vi.mock("../src/modules/ai-draft/provider.js", () => ({
  moderationShadowEnabled: mocks.moderationShadowEnabled,
  runModerationShadowWithOpenAi: mocks.runModerationShadowWithOpenAi,
}));

const ENV_KEYS = [
  "ARTISAN_CABINET_MODE",
  "AUTO_APPROVE_LISTINGS",
  "GEMINI_API_KEY",
  "GEMINI_MODERATION_MODEL",
] as const;

const originalEnv = Object.fromEntries(
  ENV_KEYS.map((key) => [key, process.env[key]]),
);

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  for (const key of ENV_KEYS) {
    const value = values[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

function restoreEnv() {
  setEnv(originalEnv);
}

const submittedAt = "2026-12-11T10:00:00.000Z";

function baseListing() {
  return {
    id: "listing_1",
    vendor_id: "vendor_1",
    state: "draft",
    title: "Глиняне горнятко",
    description: "Горнятко для улюблених напоїв.",
    category_slug: "keramika-i-posud",
    listing_type: "product",
    updated_at: new Date("2026-12-12T12:00:00.123Z"),
  };
}

function setupSubmitMocks(listing: ReturnType<typeof baseListing>) {
  mocks.submitRun.mockResolvedValue({
    result: { ...listing, state: "submitted", submitted_at: submittedAt },
  });
  mocks.decideRun.mockResolvedValue({
    result: {
      listing: { ...listing, state: "approved" },
      decision: { id: "decision_1" },
    },
  });
  mocks.notifyListingDecision.mockResolvedValue("queued");
}

function makeSubmitContext() {
  const listing = baseListing();
  const service = {
    listVendorMembers: vi.fn(async () => [
      {
        id: "member_1",
        vendor_id: "vendor_1",
        auth_identity_id: "auth_1",
        role: "owner",
        active: true,
      },
    ]),
    retrieveCatalogListing: vi.fn(async () => listing),
    createAuditEvents: vi.fn(async () => ({ id: "audit_flag_1" })),
  };
  const scope = {
    resolve: (key: string) => {
      if (key === "marketplace") return service;
      throw new Error(`unexpected resolve: ${key}`);
    },
  };
  const req = {
    params: { listing_id: listing.id },
    auth_context: { actor_id: "vendor_user_1", auth_identity_id: "auth_1" },
    scope,
  } as unknown as MedusaRequest;

  let statusCode = 200;
  let body: unknown;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as MedusaResponse;

  return {
    listing,
    service,
    req,
    res,
    getStatus: () => statusCode,
    getBody: () => body as { listing: { state: string; title: string } },
  };
}

function makeIntakeContext() {
  const service = {
    createArtisanApplicationWithConsent: vi.fn(
      async (input: {
        name: string;
        workshopName: string;
        category: string;
        privacyPolicyVersion: string;
      }) => ({
        application: {
          id: "app_1",
          name: input.name,
          workshop_name: input.workshopName,
          category: input.category,
          status: "pending",
          created_at: submittedAt,
        },
        privacyPolicyVersion: input.privacyPolicyVersion,
        consentAcceptedAt: submittedAt,
      }),
    ),
    updateArtisanApplications: vi.fn(
      async (
        rows: {
          id: string;
          status: string;
          reviewed_by?: string;
          reviewed_at?: Date;
        }[],
      ) =>
        rows.map((row) => ({
          id: row.id,
          status: row.status,
          reviewed_by: row.reviewed_by,
          reviewed_at: row.reviewed_at,
        })),
    ),
    createAuditEvents: vi.fn(async () => ({ id: "audit_1" })),
  };
  const scope = {
    resolve: (key: string) => {
      if (key === "marketplace") return service;
      throw new Error(`unexpected resolve: ${key}`);
    },
  };
  const req = {
    body: {
      name: "Крістіна Майстер",
      workshop_name: "Тепло Глини",
      category: "pottery",
      description:
        "Виготовляємо натуральний керамічний посуд ручної роботи з української глини.",
      email: "artisan@example.ua",
      phone: "+380 67 123 45 67",
      portfolio_url: "@teplo_hlyny",
      accepted_terms: true,
      accepted_privacy_policy: true,
    },
    scope,
  } as unknown as MedusaRequest;

  let statusCode = 200;
  let body: unknown;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as MedusaResponse;

  return {
    service,
    req,
    res,
    getStatus: () => statusCode,
    getBody: () =>
      body as { artisan_application: { id: string; status: string } },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.notifyStaffOfSubmission.mockReturnValue("queued");
  mocks.notifyApplicationDecision.mockReturnValue("queued");
  mocks.notifyStaffModerationWarning.mockReturnValue("queued");
});

afterEach(() => {
  restoreEnv();
  vi.restoreAllMocks();
});

describe("isAutoApproveEnabled", () => {
  it("is true only in closed-beta mode with AUTO_APPROVE_LISTINGS=true", () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
    });
    expect(isAutoApproveEnabled()).toBe(true);

    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "false",
    });
    expect(isAutoApproveEnabled()).toBe(false);

    setEnv({ ARTISAN_CABINET_MODE: "closed-beta" });
    expect(isAutoApproveEnabled()).toBe(false);
  });

  it("never auto-approves outside closed-beta, even when the flag is set", () => {
    setEnv({ AUTO_APPROVE_LISTINGS: "true" });
    expect(isAutoApproveEnabled()).toBe(false);

    setEnv({
      ARTISAN_CABINET_MODE: "production",
      AUTO_APPROVE_LISTINGS: "true",
    });
    expect(isAutoApproveEnabled()).toBe(false);
  });
});

describe("vendor listing submit auto-approve", () => {
  it("flag off: submit stays submitted, no decision and no compliance call", async () => {
    setEnv({ ARTISAN_CABINET_MODE: "closed-beta" });
    const ctx = makeSubmitContext();
    setupSubmitMocks(ctx.listing);

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(200);
    expect(ctx.getBody().listing.state).toBe("submitted");
    expect(mocks.decideRun).not.toHaveBeenCalled();
    expect(mocks.checkCompliance).not.toHaveBeenCalled();
    expect(mocks.notifyListingDecision).not.toHaveBeenCalled();
    expect(mocks.notifyStaffModerationWarning).not.toHaveBeenCalled();
    expect(mocks.notifyStaffOfSubmission).toHaveBeenCalledWith(
      expect.anything(),
      {
        kind: "listing",
        id: "listing_1",
        title: "Глиняне горнятко",
        submittedKey: submittedAt,
      },
    );
  });

  it("flag on + closed-beta + ok verdict: approves as system:auto-approve without staff submission email", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key",
    });
    const ctx = makeSubmitContext();
    setupSubmitMocks(ctx.listing);
    mocks.checkCompliance.mockResolvedValue({
      verdict: "ok",
      risk_level: "none",
      reasons: [],
    });

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(200);
    expect(ctx.getBody().listing.state).toBe("approved");
    expect(mocks.checkCompliance).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: "test-key",
        moderationModel: "gemini-4-hydrogen",
      }),
      {
        title: "Глиняне горнятко",
        description: "Горнятко для улюблених напоїв.",
        category_slug: "keramika-i-posud",
        listing_type: "product",
        price_variants: [],
      },
    );
    expect(mocks.decideRun).toHaveBeenCalledTimes(1);
    expect(mocks.decideRun).toHaveBeenCalledWith({
      input: {
        listingId: "listing_1",
        reviewerId: "system:auto-approve",
        reviewerRole: "platform_admin",
        targetState: "approved",
        rationale:
          "Автоматичне схвалення під час закритої бета (AUTO_APPROVE_LISTINGS)",
        expectedState: "submitted",
        expectedUpdatedAt: "2026-12-12T12:00:00.123Z",
      },
    });
    expect(mocks.notifyListingDecision).toHaveBeenCalledWith(
      expect.anything(),
      {
        decisionId: "decision_1",
        vendorId: "vendor_1",
        listingTitle: "Глиняне горнятко",
        targetState: "approved",
        rationale: null,
      },
    );
    expect(mocks.notifyStaffOfSubmission).not.toHaveBeenCalled();
    expect(mocks.notifyStaffModerationWarning).not.toHaveBeenCalled();
  });

  it("keeps Gemini authoritative when the asynchronous shadow verdict disagrees", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key",
    });
    mocks.moderationShadowEnabled.mockReturnValueOnce(true);
    mocks.runModerationShadowWithOpenAi.mockResolvedValue({
      enabled: true,
      verdict: "suspicious",
      riskLevel: "high",
      durationMs: 12,
    });
    mocks.checkCompliance.mockResolvedValue({
      verdict: "ok",
      risk_level: "none",
      reasons: [],
    });
    const ctx = makeSubmitContext();
    setupSubmitMocks(ctx.listing);

    await submitListing(ctx.req, ctx.res);

    expect(mocks.runModerationShadowWithOpenAi).toHaveBeenCalledOnce();
    expect(ctx.getBody().listing.state).toBe("approved");
    expect(mocks.decideRun).toHaveBeenCalledTimes(1);
  });

  it("does not block or fail moderation when the asynchronous shadow errors", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key",
    });
    mocks.moderationShadowEnabled.mockReturnValueOnce(true);
    mocks.runModerationShadowWithOpenAi.mockRejectedValue(
      new Error("private provider details"),
    );
    mocks.checkCompliance.mockResolvedValue({
      verdict: "ok",
      risk_level: "none",
      reasons: [],
    });
    const ctx = makeSubmitContext();
    setupSubmitMocks(ctx.listing);

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getBody().listing.state).toBe("approved");
    expect(mocks.decideRun).toHaveBeenCalledTimes(1);
  });

  it("flag on but not closed-beta: still submitted with staff email (production never auto-approves)", async () => {
    setEnv({
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key",
    });
    const ctx = makeSubmitContext();
    setupSubmitMocks(ctx.listing);

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getBody().listing.state).toBe("submitted");
    expect(mocks.checkCompliance).not.toHaveBeenCalled();
    expect(mocks.decideRun).not.toHaveBeenCalled();
    expect(mocks.notifyStaffOfSubmission).toHaveBeenCalledTimes(1);
  });

  it("suspicious verdict: stays submitted, warns staff and records auto_moderation_flagged audit", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key",
    });
    const ctx = makeSubmitContext();
    setupSubmitMocks(ctx.listing);
    mocks.checkCompliance.mockResolvedValue({
      verdict: "suspicious",
      risk_level: "high",
      reasons: ["Обіцянка лікувального ефекту."],
    });

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(200);
    expect(ctx.getBody().listing.state).toBe("submitted");
    expect(mocks.decideRun).not.toHaveBeenCalled();
    expect(mocks.notifyListingDecision).not.toHaveBeenCalled();
    expect(ctx.service.createAuditEvents).toHaveBeenCalledWith({
      actor_id: "system:auto-approve",
      actor_type: "staff_user",
      action: "auto_moderation_flagged",
      tenant_id: "vendor_1",
      listing_id: "listing_1",
      payload: {
        reasons: ["Обіцянка лікувального ефекту."],
        risk_level: "high",
      },
    });
    expect(mocks.notifyStaffModerationWarning).toHaveBeenCalledWith(
      expect.anything(),
      {
        listingId: "listing_1",
        title: "Глиняне горнятко",
        reasons: ["Обіцянка лікувального ефекту."],
        submittedKey: submittedAt,
      },
    );
    expect(mocks.notifyStaffOfSubmission).not.toHaveBeenCalled();
  });

  it("sends only variant label and description to moderation", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key",
    });
    const ctx = makeSubmitContext();
    (ctx.listing as Record<string, unknown>)["price_variants"] = [
      {
        id: "variant-secret-id",
        label: "Керамічне горнятко",
        description: "Ручна робота.",
        price_uah: 1234,
        currency_code: "uah",
      },
    ];
    setupSubmitMocks(ctx.listing);
    mocks.checkCompliance.mockResolvedValue({
      verdict: "ok",
      risk_level: "none",
      reasons: [],
    });

    await submitListing(ctx.req, ctx.res);

    expect(mocks.checkCompliance).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        price_variants: [
          { label: "Керамічне горнятко", description: "Ручна робота." },
        ],
      }),
    );
    const sentInput = mocks.checkCompliance.mock.calls[0][1];
    expect(JSON.stringify(sentInput)).not.toContain("variant-secret-id");
    expect(JSON.stringify(sentInput)).not.toContain("1234");
    expect(JSON.stringify(sentInput)).not.toContain("currency_code");
    expect(ctx.getBody().listing.state).toBe("approved");
  });

  it.each([
    ["зменшення набряків", "label"],
    ["покращення роботи внутрішніх органів", "description"],
    ["полегшення менструального болю", "description"],
  ])(
    "flags high-risk variant claim %s without Gemini",
    async (claim, field) => {
      setEnv({
        ARTISAN_CABINET_MODE: "closed-beta",
        AUTO_APPROVE_LISTINGS: "true",
        GEMINI_API_KEY: "test-key",
      });
      const ctx = makeSubmitContext();
      (ctx.listing as Record<string, unknown>)["price_variants"] = [
        {
          label: field === "label" ? claim : "Пресотерапія",
          description:
            field === "description" ? claim : "Процедура для догляду.",
        },
      ];
      setupSubmitMocks(ctx.listing);

      await submitListing(ctx.req, ctx.res);

      expect(ctx.getBody().listing.state).toBe("submitted");
      expect(mocks.checkCompliance).not.toHaveBeenCalled();
      expect(mocks.decideRun).not.toHaveBeenCalled();
      expect(ctx.service.createAuditEvents).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "auto_moderation_flagged",
          payload: {
            reasons: [
              "Варіант №1 містить медичне твердження; потрібна ручна перевірка.",
            ],
            risk_level: "high",
          },
        }),
      );
      expect(mocks.notifyStaffModerationWarning).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          reasons: [
            "Варіант №1 містить медичне твердження; потрібна ручна перевірка.",
          ],
        }),
      );
    },
  );

  it.each([
    ["title", "Зменшення набряків під час процедури"],
    ["description", "Масаж для полегшення менструального болю."],
  ])(
    "flags high-risk claims in the main %s before Gemini",
    async (field, claim) => {
      setEnv({
        ARTISAN_CABINET_MODE: "closed-beta",
        AUTO_APPROVE_LISTINGS: "true",
        GEMINI_API_KEY: "test-key",
      });
      const ctx = makeSubmitContext();
      if (field === "title") ctx.listing.title = claim;
      else ctx.listing.description = claim;
      setupSubmitMocks(ctx.listing);

      await submitListing(ctx.req, ctx.res);

      expect(ctx.getBody().listing.state).toBe("submitted");
      expect(mocks.checkCompliance).not.toHaveBeenCalled();
      expect(mocks.decideRun).not.toHaveBeenCalled();
      expect(mocks.notifyStaffModerationWarning).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          reasons: [
            "Назва або опис містить медичне твердження; потрібна ручна перевірка.",
          ],
        }),
      );
    },
  );

  it("malformed stored variants fail closed and notify staff without Gemini", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key",
    });
    const ctx = makeSubmitContext();
    (ctx.listing as Record<string, unknown>)["price_variants"] = [
      { label: 42, price_uah: 100 },
    ];
    setupSubmitMocks(ctx.listing);

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getBody().listing.state).toBe("submitted");
    expect(mocks.checkCompliance).not.toHaveBeenCalled();
    expect(mocks.decideRun).not.toHaveBeenCalled();
    expect(ctx.service.createAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auto_moderation_unavailable",
        payload: { error_code: "auto_approve_invalid_listing" },
      }),
    );
    expect(mocks.notifyStaffModerationWarning).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        reasons: [
          "Збережені варіанти позиції мають некоректний формат; потрібна ручна перевірка.",
        ],
      }),
    );
  });

  it("keeps neutral variant descriptions eligible for Gemini moderation", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key",
    });
    const ctx = makeSubmitContext();
    (ctx.listing as Record<string, unknown>)["price_variants"] = [
      {
        label: "Розслаблювальний масаж",
        description: "Тиха атмосфера та відчуття відпочинку.",
      },
    ];
    setupSubmitMocks(ctx.listing);
    mocks.checkCompliance.mockResolvedValue({
      verdict: "ok",
      risk_level: "none",
      reasons: [],
    });

    await submitListing(ctx.req, ctx.res);

    expect(mocks.checkCompliance).toHaveBeenCalledTimes(1);
    expect(ctx.getBody().listing.state).toBe("approved");
  });

  it("Gemini error: fail-safe stays submitted, warns staff, logs code, writes auto_moderation_unavailable audit", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key-do-not-log",
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ctx = makeSubmitContext();
    setupSubmitMocks(ctx.listing);
    // With retry: 3 attempts, all fail
    mocks.checkCompliance.mockRejectedValue(new Error("gemini_http_429"));

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(200);
    expect(ctx.getBody().listing.state).toBe("submitted");
    expect(mocks.decideRun).not.toHaveBeenCalled();
    expect(mocks.checkCompliance).toHaveBeenCalledTimes(3);
    expect(ctx.service.createAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_id: "system:auto-approve",
        actor_type: "staff_user",
        action: "auto_moderation_unavailable",
        tenant_id: "vendor_1",
        listing_id: "listing_1",
        payload: expect.objectContaining({ error_code: "gemini_http_429" }),
      }),
    );
    expect(mocks.notifyStaffModerationWarning).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        listingId: "listing_1",
        reasons: ["Автоматична перевірка відповідності тимчасово недоступна."],
      }),
    );
    const logged = warn.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("gemini_http_429");
    expect(logged).not.toContain("test-key-do-not-log");
    expect(logged).not.toContain("Глиняне горнятко");
  });

  it("Gemini not configured: fail-safe stays submitted and warns staff without a compliance call", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
    });
    const ctx = makeSubmitContext();
    setupSubmitMocks(ctx.listing);

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getBody().listing.state).toBe("submitted");
    expect(mocks.checkCompliance).not.toHaveBeenCalled();
    expect(mocks.decideRun).not.toHaveBeenCalled();
    expect(mocks.notifyStaffModerationWarning).toHaveBeenCalledTimes(1);
  });

  it("decide workflow failure after an ok verdict: returns submitted listing with 200 and staff fallback email", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
      GEMINI_API_KEY: "test-key",
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ctx = makeSubmitContext();
    setupSubmitMocks(ctx.listing);
    ctx.service.retrieveCatalogListing.mockResolvedValue({
      ...ctx.listing,
      state: "submitted",
      submitted_at: submittedAt,
    });
    mocks.checkCompliance.mockResolvedValue({
      verdict: "ok",
      risk_level: "none",
      reasons: [],
    });
    mocks.decideRun.mockRejectedValue(new Error("transition failed"));

    await submitListing(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(200);
    expect(ctx.getBody().listing.state).toBe("submitted");
    expect(mocks.notifyListingDecision).not.toHaveBeenCalled();
    expect(mocks.notifyStaffOfSubmission).toHaveBeenCalledTimes(1);
  });
});

describe("listing compliance guard", () => {
  it("rejects malformed stored variants without accepting partial data", () => {
    expect(parseCompliancePriceVariants([{ label: "Діагностика" }, null])).toBe(
      null,
    );
    expect(
      parseCompliancePriceVariants([{ label: "Діагностика", price_uah: 1 }]),
    ).toEqual([{ label: "Діагностика" }]);
  });

  it("accepts the stored-input limits after trimming", () => {
    const label = `  ${"Л".repeat(60)}  `;
    const description = ` ${"О".repeat(500)} `;
    const variants = Array.from({ length: 10 }, () => ({
      label,
      description,
    }));

    expect(parseCompliancePriceVariants(variants)).toEqual(
      Array.from({ length: 10 }, () => ({
        label: "Л".repeat(60),
        description: "О".repeat(500),
      })),
    );
  });

  it.each([
    [
      "more than 10 variants",
      Array.from({ length: 11 }, (_, i) => ({ label: `Варіант ${i}` })),
    ],
    ["a label longer than 60 trimmed characters", [{ label: "Л".repeat(61) }]],
    [
      "a description longer than 500 trimmed characters",
      [{ label: "Послуга", description: "О".repeat(501) }],
    ],
  ])("rejects stored variants with %s", (_case, variants) => {
    expect(parseCompliancePriceVariants(variants)).toBeNull();
  });

  it("treats whitespace-only optional descriptions as empty after trimming", () => {
    expect(
      parseCompliancePriceVariants([
        { label: "  Послуга  ", description: "   " },
      ]),
    ).toEqual([{ label: "Послуга" }]);
  });

  it("recognizes pain relief phrased with біль as well as болю", () => {
    expect(
      findHighRiskComplianceReasons({
        title: "Знімає біль",
        description: "",
        price_variants: [],
      }),
    ).toEqual([
      "Назва або опис містить медичне твердження; потрібна ручна перевірка.",
    ]);
  });

  it.each([
    "Знімає біль",
    "Допомагає позбутися безсоння",
    "Гарантовано нормалізує тиск",
    "Зменшує сильний біль у спині",
    "Лікує мігрень",
    "Зменшення набряків",
    "Відновлює функції печінки",
  ])(
    "routes the audited health promise to manual review: %s",
    (description) => {
      expect(
        findHighRiskComplianceReasons({
          title: "Послуга",
          description: "",
          price_variants: [{ label: "Варіант", description }],
        }),
      ).toHaveLength(1);
    },
  );

  it("does not flag ordinary Ukrainian words containing the stem ліку", () => {
    expect(
      findHighRiskComplianceReasons({
        title: "Облік замовлень",
        description: "Публікуємо опис майстерні та асортименту.",
        price_variants: [],
      }),
    ).toEqual([]);
  });

  it("keeps neutral wellness descriptions eligible", () => {
    expect(
      findHighRiskComplianceReasons({
        title: "Масаж для відпочинку",
        description: "Розслаблення та догляд у спокійній атмосфері.",
        price_variants: [
          {
            label: "Ритуал турботи",
            description: "Приємне відчуття відпочинку та легкості.",
          },
        ],
      }),
    ).toEqual([]);
  });
});

describe("runComplianceCheckWithRetry", () => {
  const mockConfig = {
    apiKey: "test-key",
    moderationModel: "gemini-4-hydrogen",
  };
  const mockInput = {
    title: "Test",
    description: "Desc",
    category_slug: null,
    listing_type: "product",
  };

  it.each(["gemini_http_403", "gemini_invalid_output", "unknown"])(
    "does not repeat permanent failure %s",
    async (code) => {
      const error = new Error(code);
      const check = vi.fn().mockRejectedValue(error);
      expect(
        await runComplianceCheckWithRetry(check, mockConfig, mockInput, [0, 0]),
      ).toEqual({ result: null, lastError: error });
      expect(check).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["gemini_max_tokens", "gemini_blocked", "gemini_incomplete"])(
    "does not retry non-transient completion failure %s",
    async (code) => {
      const error = new Error(code);
      const check = vi.fn().mockRejectedValue(error);
      expect(
        await runComplianceCheckWithRetry(
          check,
          mockConfig,
          mockInput,
          [500, 1000],
        ),
      ).toEqual({ result: null, lastError: error });
      expect(check).toHaveBeenCalledTimes(1);
    },
  );

  it("gives each model attempt at most 90 seconds within the 95-second deadline", async () => {
    const now = vi.fn(() => 1_000);
    const check = vi
      .fn()
      .mockResolvedValue({ verdict: "ok", risk_level: "none", reasons: [] });
    await runComplianceCheckWithRetry(
      check,
      mockConfig,
      mockInput,
      [500],
      95_000,
      now,
    );
    expect(check.mock.calls[0]?.[0]).toMatchObject({ timeoutMs: 90_000 });
  });

  it("skips retry when fewer than five seconds remain", async () => {
    let time = 0;
    const now = () => time;
    const check = vi.fn(async () => {
      time += 90_001;
      throw new Error("gemini_timeout");
    });
    const delay = vi.spyOn(global, "setTimeout");
    const { result } = await runComplianceCheckWithRetry(
      check,
      mockConfig,
      mockInput,
      [0],
      95_000,
      now,
    );
    expect(result).toBeNull();
    expect(check).toHaveBeenCalledTimes(1);
    expect(delay).not.toHaveBeenCalled();
  });

  it("clamps a retry timeout to the remaining budget", async () => {
    let time = 0;
    const check = vi.fn(async (config: { timeoutMs?: number }) => {
      if (check.mock.calls.length === 1) {
        time = 85_000;
        throw new Error("gemini_timeout");
      }
      expect(config.timeoutMs).toBe(10_000);
      return {
        verdict: "ok" as const,
        risk_level: "none" as const,
        reasons: [],
      };
    });
    await runComplianceCheckWithRetry(
      check,
      mockConfig,
      mockInput,
      [0],
      95_000,
      () => time,
    );
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("ok on first try: returns result, 1 call", async () => {
    const checkFn = vi
      .fn()
      .mockResolvedValue({ verdict: "ok", risk_level: "none", reasons: [] });
    const { result } = await runComplianceCheckWithRetry(
      checkFn,
      mockConfig,
      mockInput,
      [10, 20],
    );
    expect(result).toEqual({ verdict: "ok", risk_level: "none", reasons: [] });
    expect(checkFn).toHaveBeenCalledTimes(1);
  });

  it("suspicious verdict: returns immediately, 1 call, no retry", async () => {
    const checkFn = vi.fn().mockResolvedValue({
      verdict: "suspicious",
      risk_level: "high",
      reasons: ["bad"],
    });
    const { result } = await runComplianceCheckWithRetry(
      checkFn,
      mockConfig,
      mockInput,
      [10, 20],
    );
    expect(result).toEqual({
      verdict: "suspicious",
      risk_level: "high",
      reasons: ["bad"],
    });
    expect(checkFn).toHaveBeenCalledTimes(1);
  });

  it("transient failure twice then ok: returns ok, 3 calls, delays respected", async () => {
    const checkFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("gemini_timeout"))
      .mockRejectedValueOnce(new Error("gemini_http_429"))
      .mockResolvedValue({ verdict: "ok", risk_level: "none", reasons: [] });
    const delays: number[] = [];
    const originalSetTimeout = setTimeout;
    vi.spyOn(global, "setTimeout").mockImplementation((fn, ms) => {
      delays.push(ms as number);
      return originalSetTimeout(fn, 0);
    });
    const { result } = await runComplianceCheckWithRetry(
      checkFn,
      mockConfig,
      mockInput,
      [500, 1000],
    );
    expect(result).toEqual({ verdict: "ok", risk_level: "none", reasons: [] });
    expect(checkFn).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([500, 1000]);
  });

  it("persistent failure: exhausts attempts, returns null, 3 calls, delays respected", async () => {
    const checkFn = vi.fn().mockRejectedValue(new Error("gemini_network"));
    const delays: number[] = [];
    const originalSetTimeout = setTimeout;
    vi.spyOn(global, "setTimeout").mockImplementation((fn, ms) => {
      delays.push(ms as number);
      return originalSetTimeout(fn, 0);
    });
    const { result } = await runComplianceCheckWithRetry(
      checkFn,
      mockConfig,
      mockInput,
      [500, 1000],
    );
    expect(result).toBeNull();
    expect(checkFn).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([500, 1000]);
  });
});

describe("artisan application intake auto-approve", () => {
  it("flag off: application stays pending and staff is notified", async () => {
    setEnv({ ARTISAN_CABINET_MODE: "closed-beta" });
    const ctx = makeIntakeContext();

    await handleCreateArtisanApplication(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(201);
    expect(ctx.getBody().artisan_application.status).toBe("pending");
    expect(ctx.service.updateArtisanApplications).not.toHaveBeenCalled();
    expect(ctx.service.createAuditEvents).not.toHaveBeenCalled();
    expect(mocks.notifyApplicationDecision).not.toHaveBeenCalled();
    expect(mocks.notifyStaffOfSubmission).toHaveBeenCalledWith(
      expect.anything(),
      {
        kind: "application",
        id: "app_1",
        title: "Тепло Глини",
        submittedKey: "initial",
      },
    );
  });

  it("flag on + closed-beta: approves as system, audits and emails the applicant instead of staff", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
    });
    const ctx = makeIntakeContext();

    await handleCreateArtisanApplication(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(201);
    expect(ctx.getBody().artisan_application.status).toBe("approved");
    expect(ctx.service.updateArtisanApplications).toHaveBeenCalledWith([
      {
        id: "app_1",
        status: "approved",
        reviewed_by: "system:auto-approve",
        reviewed_at: expect.any(Date),
      },
    ]);
    expect(ctx.service.createAuditEvents).toHaveBeenCalledWith({
      actor_id: "system:auto-approve",
      actor_type: "staff_user",
      action: "artisan_application_approved",
      tenant_id: null,
      listing_id: null,
      payload: {
        application_id: "app_1",
        from_status: "pending",
        to_status: "approved",
      },
    });
    expect(mocks.notifyApplicationDecision).toHaveBeenCalledWith(
      expect.anything(),
      { id: "app_1", email: "artisan@example.ua", status: "approved" },
    );
    expect(mocks.notifyStaffOfSubmission).not.toHaveBeenCalled();
  });

  it("flag on but not closed-beta: application stays pending", async () => {
    setEnv({ AUTO_APPROVE_LISTINGS: "true" });
    const ctx = makeIntakeContext();

    await handleCreateArtisanApplication(ctx.req, ctx.res);

    expect(ctx.getBody().artisan_application.status).toBe("pending");
    expect(ctx.service.updateArtisanApplications).not.toHaveBeenCalled();
    expect(mocks.notifyStaffOfSubmission).toHaveBeenCalledTimes(1);
  });

  it("approval update failure: falls back to pending with staff notification", async () => {
    setEnv({
      ARTISAN_CABINET_MODE: "closed-beta",
      AUTO_APPROVE_LISTINGS: "true",
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ctx = makeIntakeContext();
    ctx.service.updateArtisanApplications.mockRejectedValue(
      new Error("update failed"),
    );

    await handleCreateArtisanApplication(ctx.req, ctx.res);

    expect(ctx.getStatus()).toBe(201);
    expect(ctx.getBody().artisan_application.status).toBe("pending");
    expect(mocks.notifyApplicationDecision).not.toHaveBeenCalled();
    expect(mocks.notifyStaffOfSubmission).toHaveBeenCalledTimes(1);
  });
});
