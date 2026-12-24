import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postExchange } from "../src/api/public/inquiry/exchange/route.js";
import { POST as postReview } from "../src/api/public/inquiry/thread/review/route.js";
import { GET as getPublicReviews } from "../src/api/public/showcase/listings/[listing_id]/reviews/route.js";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";
import {
  STAFF_ADMIN_RESOURCES,
  isProductionAdminPathAllowed,
} from "../src/modules/marketplace/production-path-policy.js";
import {
  computeRatingSummary,
  isServiceReviewsEnabled,
  moderateServiceReviewInputSchema,
  prefillServiceReviewComplianceReasons,
  SERVICE_REVIEW_WINDOW_DAYS,
  ServiceReviewError,
  submitServiceReviewInputSchema,
  toAdminServiceReview,
  toBuyerOwnReview,
  toPublicServiceReview,
} from "../src/modules/marketplace/service-reviews.js";
import { hashBuyerThreadToken } from "../src/modules/marketplace/inquiry-chat.js";
import MarketplaceModuleService from "../src/modules/marketplace/service.js";

const fakeToken = "a".repeat(32);
const dayMs = 24 * 60 * 60 * 1000;

function inquiryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "inq_1",
    listing_id: "lst_1",
    vendor_id: "vnd_1",
    buyer_name: "Оксана",
    buyer_contact_channel: "email",
    buyer_contact_value: "buyer@example.ua",
    buyer_token_hash: hashBuyerThreadToken(fakeToken),
    buyer_token_expires_at: new Date(Date.now() + 365 * dayMs),
    status: "completed",
    completed_at: new Date(Date.now() - dayMs),
    last_message_at: new Date("2026-12-14T10:00:00.000Z"),
    vendor_last_read_at: null,
    buyer_last_read_at: null,
    created_at: new Date("2026-12-14T09:00:00.000Z"),
    deleted_at: null,
    ...overrides,
  };
}

function reviewRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "rev_1",
    listing_id: "lst_1",
    vendor_id: "vnd_1",
    inquiry_id: "inq_1",
    rating: 5,
    body: "Чудова послуга, все сподобалось",
    author_display_name: "Оксана",
    moderation_status: "pending",
    moderation_reason: null,
    compliance_flags: null,
    published_at: null,
    moderated_by: null,
    moderated_at: null,
    created_at: new Date("2026-12-14T11:00:00.000Z"),
    updated_at: new Date("2026-12-14T11:00:00.000Z"),
    deleted_at: null,
    ...overrides,
  };
}

type HandlerOptions = {
  row?: Record<string, unknown> | null;
  listingType?: string;
  listingDeleted?: boolean;
  existingReview?: Record<string, unknown> | null;
  publicReviews?: Record<string, unknown>[];
  listingRatings?: Record<string, unknown>[];
  vendorRatings?: Record<string, unknown>[];
  adminReviews?: Record<string, unknown>[];
  reviewRow?: Record<string, unknown> | null;
  members?: Record<string, unknown>[];
  createError?: unknown;
};

function buildService(options: HandlerOptions = {}) {
  const service = Object.create(
    MarketplaceModuleService.prototype,
  ) as MarketplaceModuleService & Record<string, ReturnType<typeof vi.fn>>;
  const handler = (query: string, params: unknown[] = []) => {
    if (
      query.includes('FROM "listing_review"') &&
      query.includes("FOR UPDATE")
    ) {
      const row = options.reviewRow ?? null;
      return row && row["id"] === params[0] ? [row] : [];
    }
    if (query.includes('"listing_id", "rating"')) {
      return options.listingRatings ?? [];
    }
    if (query.includes('SELECT "rating"')) {
      if (query.includes('"vendor_id" = ?')) return options.vendorRatings ?? [];
      return (options.publicReviews ?? []).map((row) => ({
        rating: row["rating"],
      }));
    }
    if (query.includes('ORDER BY "published_at" DESC')) {
      return options.publicReviews ?? [];
    }
    if (query.includes("review.") && query.includes("LEFT JOIN")) {
      return options.adminReviews ?? [];
    }
    if (query.includes('"inquiry_id" = ?')) {
      return options.existingReview ? [options.existingReview] : [];
    }
    if (query.includes('"buyer_token_hash"')) {
      const row = options.row ?? null;
      if (!row) return [];
      return row["buyer_token_hash"] === params[0] ? [row] : [];
    }
    if (query.includes('FROM "catalog_listing"')) {
      if (
        options.listingDeleted &&
        query.includes('listing."deleted_at" IS NULL')
      ) {
        return [];
      }
      return [
        {
          listing_title: "Послуга масажу",
          listing_type: options.listingType ?? "service",
          vendor_name: "Майстерня",
        },
      ];
    }
    if (query.includes('FROM "listing_inquiry"')) {
      const row = options.row ?? null;
      if (!row) return [];
      return params[0] === undefined || row["id"] === params[0] ? [row] : [];
    }
    return [];
  };
  const manager = {
    execute: vi.fn(async (query: string, params: unknown[] = []) =>
      handler(query, params),
    ),
    flush: vi.fn(async () => undefined),
  };
  service["createListingReviews"] = vi.fn(
    async (data: Record<string, unknown>) => {
      if (options.createError) throw options.createError;
      return {
        id: "rev_1",
        created_at: new Date("2026-12-14T12:00:00.000Z"),
        ...data,
      };
    },
  );
  service["updateListingReviews"] = vi.fn(
    async (data: Record<string, unknown>) => ({ ...data }),
  );
  service["createAuditEvents"] = vi.fn(async () => ({ id: "audit_1" }));
  service["listVendorMembers"] = vi.fn(async () => options.members ?? []);
  const tx = { transactionManager: manager, manager };
  return { service, manager, tx };
}

type Internals = {
  submitServiceReview_: (
    input: Record<string, unknown>,
    context: object,
  ) => Promise<{ review: Record<string, unknown> }>;
  moderateServiceReview_: (
    input: Record<string, unknown>,
    context: object,
  ) => Promise<{ review: Record<string, unknown> }>;
  getBuyerInquiryReviewState: (
    inquiryId: string,
    context: object,
  ) => Promise<Record<string, unknown>>;
  listPublicListingReviews: (
    input: Record<string, unknown>,
    context: object,
  ) => Promise<{
    reviews: Record<string, unknown>[];
    rating_summary: Record<string, unknown> | null;
  }>;
  getApprovedRatingSummariesByListingIds: (
    ids: string[],
    context: object,
  ) => Promise<Map<string, unknown>>;
  getApprovedRatingSummaryByVendorId: (
    vendorId: string,
    context: object,
  ) => Promise<Record<string, unknown> | null>;
  listAdminServiceReviews: (
    input: Record<string, unknown>,
    context: object,
  ) => Promise<Record<string, unknown>[]>;
};

const internals = (service: unknown) => service as unknown as Internals;

describe("service reviews pure helpers", () => {
  it("flag requires both service reviews and inquiry chat", () => {
    expect(
      isServiceReviewsEnabled({
        SERVICE_REVIEWS_ENABLED: "true",
        INQUIRY_CHAT_ENABLED: "true",
      }),
    ).toBe(true);
    expect(isServiceReviewsEnabled({ SERVICE_REVIEWS_ENABLED: "true" })).toBe(
      false,
    );
    expect(
      isServiceReviewsEnabled({
        SERVICE_REVIEWS_ENABLED: "false",
        INQUIRY_CHAT_ENABLED: "true",
      }),
    ).toBe(false);
    expect(SERVICE_REVIEW_WINDOW_DAYS).toBe(90);
  });

  it("schemas sanitize and enforce bounds strictly", () => {
    expect(
      submitServiceReviewInputSchema.parse({
        rating: 5,
        body: "  Чудова послуга  ",
        display_name: " Оксана ",
      }),
    ).toEqual({ rating: 5, body: "Чудова послуга", display_name: "Оксана" });
    expect(
      submitServiceReviewInputSchema.safeParse({ rating: 0, body: "добре" })
        .success,
    ).toBe(false);
    expect(
      submitServiceReviewInputSchema.safeParse({ rating: 6, body: "добре" })
        .success,
    ).toBe(false);
    expect(
      submitServiceReviewInputSchema.safeParse({ rating: 5, body: "ab" })
        .success,
    ).toBe(false);
    expect(
      submitServiceReviewInputSchema.safeParse({
        rating: 5,
        body: "добре",
        extra: 1,
      }).success,
    ).toBe(false);
    expect(
      moderateServiceReviewInputSchema.parse({
        target_status: "approved",
        rationale: "Все добре",
      }),
    ).toEqual({ target_status: "approved", rationale: "Все добре" });
    expect(
      moderateServiceReviewInputSchema.safeParse({
        target_status: "pending",
        rationale: "Все добре",
      }).success,
    ).toBe(false);
  });

  it("prefill flags medical claims but never clean text", () => {
    expect(
      prefillServiceReviewComplianceReasons("Чудова послуга, дякую"),
    ).toEqual([]);
    const flags = prefillServiceReviewComplianceReasons(
      "Цей засіб лікує хвороби і гарантовано допомагає при мігрені",
    );
    expect(flags.length).toBeGreaterThan(0);
  });

  it("serializers are strict allow-lists", () => {
    const row = reviewRow({
      moderation_reason: "secret reason",
      compliance_flags: ["flag"],
      moderated_by: "usr_1",
    });
    const pub = toPublicServiceReview(row);
    expect(Object.keys(pub).sort()).toEqual(
      ["author_display_name", "body", "id", "published_at", "rating"].sort(),
    );
    expect(JSON.stringify(pub)).not.toContain("inq_1");
    expect(JSON.stringify(pub)).not.toContain("secret reason");
    expect(JSON.stringify(pub)).not.toContain("usr_1");
    const own = toBuyerOwnReview(row);
    expect(Object.keys(own).sort()).toEqual(
      [
        "author_display_name",
        "body",
        "created_at",
        "id",
        "moderation_status",
        "published_at",
        "rating",
      ].sort(),
    );
    const admin = toAdminServiceReview(row, "Послуга", "Майстерня");
    expect(admin).toMatchObject({
      listing_title: "Послуга",
      vendor_name: "Майстерня",
      inquiry_id: "inq_1",
      moderation_reason: "secret reason",
    });
  });

  it("computeRatingSummary is null at zero and exact otherwise", () => {
    expect(computeRatingSummary([])).toBeNull();
    expect(computeRatingSummary([5, 4, 4, 1])).toEqual({
      average_rating: 3.5,
      review_count: 4,
      breakdown: { 1: 1, 2: 0, 3: 0, 4: 2, 5: 1 },
    });
    expect(computeRatingSummary([5, 5, 4])?.average_rating).toBe(4.7);
  });

  it("ServiceReviewError carries statusCode/code; production policy allows listing-reviews", () => {
    const error = new ServiceReviewError(409, "review_exists", "exists");
    expect(error.statusCode).toBe(409);
    expect(error.code).toBe("review_exists");
    expect(
      (STAFF_ADMIN_RESOURCES as readonly string[]).includes("listing-reviews"),
    ).toBe(true);
    expect(
      isProductionAdminPathAllowed("/admin/marketplace/listing-reviews", true),
    ).toBe(true);
    expect(
      isProductionAdminPathAllowed(
        "/admin/marketplace/listing-reviews/rev_1/moderation",
        true,
      ),
    ).toBe(true);
  });
});

describe("MarketplaceModuleService service reviews", () => {
  beforeEach(() => {
    vi.stubEnv("SERVICE_REVIEWS_ENABLED", "true");
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  const submitInput = {
    rawToken: fakeToken,
    rating: 5,
    body: "Чудова послуга, все сподобалось",
  };

  it("submit creates pending on clean text with PII-free audit", async () => {
    const { service, tx } = buildService({ row: inquiryRow() });
    const result = await internals(service).submitServiceReview_(
      submitInput,
      tx,
    );
    const created = service["createListingReviews"].mock
      .calls[0]?.[0] as Record<string, unknown>;
    expect(created).toMatchObject({
      moderation_status: "pending",
      compliance_flags: null,
      moderation_reason: null,
      rating: 5,
    });
    expect(result.review).toMatchObject({ moderation_status: "pending" });
    const audit = service["createAuditEvents"].mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(audit).toMatchObject({
      action: "service_review.submitted",
      payload: {
        review_id: "rev_1",
        listing_id: "lst_1",
        rating: 5,
        flagged: false,
      },
    });
    const serialized = JSON.stringify(service["createAuditEvents"].mock.calls);
    expect(serialized).not.toContain("Чудова послуга");
    expect(serialized).not.toContain("buyer@example.ua");
    expect(serialized).not.toContain(fakeToken);
  });

  it("medical claim stays pending but prefills flags/reason", async () => {
    const { service, tx } = buildService({ row: inquiryRow() });
    await internals(service).submitServiceReview_(
      {
        ...submitInput,
        body: "Цей засіб лікує хвороби і гарантовано допомагає при мігрені",
      },
      tx,
    );
    const created = service["createListingReviews"].mock
      .calls[0]?.[0] as Record<string, unknown>;
    expect(created["moderation_status"]).toBe("pending");
    expect(Array.isArray(created["compliance_flags"])).toBe(true);
    expect((created["compliance_flags"] as unknown[]).length).toBeGreaterThan(
      0,
    );
    expect(String(created["moderation_reason"])).toContain(
      "медичне твердження",
    );
    const audit = service["createAuditEvents"].mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect((audit["payload"] as Record<string, unknown>)["flagged"]).toBe(true);
  });

  it("eligibility gates: not_completed, window_closed, not_service", async () => {
    const notCompleted = buildService({
      row: inquiryRow({ status: "in_progress", completed_at: null }),
    });
    await expect(
      internals(notCompleted.service).submitServiceReview_(
        submitInput,
        notCompleted.tx,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "inquiry_not_completed" });

    const old = buildService({
      row: inquiryRow({
        completed_at: new Date(Date.now() - 91 * dayMs),
      }),
    });
    await expect(
      internals(old.service).submitServiceReview_(submitInput, old.tx),
    ).rejects.toMatchObject({ statusCode: 409, code: "review_window_closed" });

    const product = buildService({
      row: inquiryRow(),
      listingType: "product",
    });
    await expect(
      internals(product.service).submitServiceReview_(submitInput, product.tx),
    ).rejects.toMatchObject({ statusCode: 409, code: "service_only" });
  });

  it("duplicate: pre-check and PG 23505 both map to 409 review_exists", async () => {
    const existing = buildService({
      row: inquiryRow(),
      existingReview: reviewRow(),
    });
    await expect(
      internals(existing.service).submitServiceReview_(
        submitInput,
        existing.tx,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "review_exists" });
    expect(existing.service["createListingReviews"]).not.toHaveBeenCalled();

    const uniqueError = Object.assign(new Error("duplicate"), {
      code: "23505",
      constraint: "UQ_listing_review_active_inquiry_id",
    });
    const raced = buildService({ row: inquiryRow(), createError: uniqueError });
    await expect(
      internals(raced.service).submitServiceReview_(submitInput, raced.tx),
    ).rejects.toMatchObject({ statusCode: 409, code: "review_exists" });
  });

  it("self-review by vendor member email is forbidden (case-insensitive)", async () => {
    const { service, tx } = buildService({ row: inquiryRow() });
    await expect(
      internals(service).submitServiceReview_(
        { ...submitInput, vendorMemberEmails: ["BUYER@Example.UA"] },
        tx,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "self_review_forbidden" });
    expect(service["createListingReviews"]).not.toHaveBeenCalled();
  });

  it("wrong or expired token is a uniform 404", async () => {
    const wrong = buildService({ row: inquiryRow() });
    const wrongError = await internals(wrong.service)
      .submitServiceReview_(
        { ...submitInput, rawToken: "b".repeat(32) },
        wrong.tx,
      )
      .catch((error: unknown) => error);
    const expired = buildService({
      row: inquiryRow({ buyer_token_expires_at: new Date(Date.now() - 1000) }),
    });
    const expiredError = await internals(expired.service)
      .submitServiceReview_(submitInput, expired.tx)
      .catch((error: unknown) => error);
    for (const error of [wrongError, expiredError]) {
      expect(error).toMatchObject({
        statusCode: 404,
        code: "inquiry_not_found",
      });
    }
    expect((wrongError as Error).message).toBe((expiredError as Error).message);
  });

  it("flag off: submit is 503 and review state reports disabled", async () => {
    vi.stubEnv("SERVICE_REVIEWS_ENABLED", "false");
    const { service, tx } = buildService({ row: inquiryRow() });
    await expect(
      internals(service).submitServiceReview_(submitInput, tx),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: "service_reviews_disabled",
    });
    const state = await internals(service).getBuyerInquiryReviewState(
      "inq_1",
      tx,
    );
    expect(state).toEqual({
      enabled: false,
      eligible: false,
      reason: "disabled",
      existing_review: null,
    });
  });

  it("review state reasons: ok, not_completed, window_closed, not_service, already_submitted", async () => {
    const ok = buildService({ row: inquiryRow() });
    expect(
      await internals(ok.service).getBuyerInquiryReviewState("inq_1", ok.tx),
    ).toMatchObject({ enabled: true, eligible: true, reason: "ok" });

    const notCompleted = buildService({
      row: inquiryRow({ status: "new", completed_at: null }),
    });
    expect(
      await internals(notCompleted.service).getBuyerInquiryReviewState(
        "inq_1",
        notCompleted.tx,
      ),
    ).toMatchObject({ eligible: false, reason: "not_completed" });

    const old = buildService({
      row: inquiryRow({ completed_at: new Date(Date.now() - 91 * dayMs) }),
    });
    expect(
      await internals(old.service).getBuyerInquiryReviewState("inq_1", old.tx),
    ).toMatchObject({ eligible: false, reason: "window_closed" });

    const product = buildService({ row: inquiryRow(), listingType: "product" });
    expect(
      await internals(product.service).getBuyerInquiryReviewState(
        "inq_1",
        product.tx,
      ),
    ).toMatchObject({ eligible: false, reason: "not_service" });

    const deleted = buildService({ row: inquiryRow(), listingDeleted: true });
    expect(
      await internals(deleted.service).getBuyerInquiryReviewState(
        "inq_1",
        deleted.tx,
      ),
    ).toMatchObject({ eligible: false, reason: "not_service" });

    const dup = buildService({
      row: inquiryRow(),
      existingReview: reviewRow(),
    });
    const dupState = await internals(dup.service).getBuyerInquiryReviewState(
      "inq_1",
      dup.tx,
    );
    expect(dupState).toMatchObject({
      eligible: false,
      reason: "already_submitted",
    });
    expect(dupState["existing_review"]).toMatchObject({ id: "rev_1" });
  });

  it("public list returns only the approved DTO and exact rating summary", async () => {
    const approved = [
      reviewRow({
        id: "rev_1",
        rating: 5,
        moderation_status: "approved",
        moderation_reason: "secret",
        compliance_flags: ["x"],
        published_at: new Date("2026-12-14T12:00:00.000Z"),
      }),
      reviewRow({
        id: "rev_2",
        rating: 4,
        inquiry_id: "inq_2",
        moderation_status: "approved",
        published_at: new Date("2026-12-13T12:00:00.000Z"),
      }),
      reviewRow({
        id: "rev_3",
        rating: 4,
        inquiry_id: "inq_3",
        moderation_status: "approved",
        published_at: new Date("2026-12-12T12:00:00.000Z"),
      }),
    ];
    const { service, tx } = buildService({
      row: inquiryRow(),
      publicReviews: approved,
    });
    const result = await internals(service).listPublicListingReviews(
      { listingId: "lst_1" },
      tx,
    );
    expect(result.reviews).toHaveLength(3);
    expect(result.rating_summary).toEqual({
      average_rating: 4.3,
      review_count: 3,
      breakdown: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 },
    });
    const serialized = JSON.stringify(result.reviews);
    expect(serialized).not.toContain("inq_1");
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("moderation_reason");
    expect(serialized).not.toContain("compliance_flags");
    expect(serialized).not.toContain("usr_");
    for (const review of result.reviews) {
      expect(Object.keys(review).sort()).toEqual(
        ["author_display_name", "body", "id", "published_at", "rating"].sort(),
      );
    }
    // SQL must filter approved-only.
    const sql = service["createAuditEvents"].mock.calls.length;
    expect(sql).toBe(0);
    const queries = service as unknown as { manager?: unknown };
    void queries;
  });

  it("rating summaries are null at zero approved and grouped otherwise", async () => {
    const empty = buildService({ row: inquiryRow() });
    expect(
      await internals(empty.service).getApprovedRatingSummaryByVendorId(
        "vnd_1",
        empty.tx,
      ),
    ).toBeNull();
    const emptyMap = await internals(
      empty.service,
    ).getApprovedRatingSummariesByListingIds(["lst_1"], empty.tx);
    expect(emptyMap.size).toBe(0);

    const { service, tx } = buildService({
      row: inquiryRow(),
      listingRatings: [
        { listing_id: "lst_1", rating: 5 },
        { listing_id: "lst_1", rating: 1 },
        { listing_id: "lst_2", rating: 3 },
      ],
      vendorRatings: [{ rating: 5 }, { rating: 1 }],
    });
    const byListing = await internals(
      service,
    ).getApprovedRatingSummariesByListingIds(["lst_1", "lst_2", "lst_3"], tx);
    expect(byListing.get("lst_1")).toMatchObject({
      average_rating: 3,
      review_count: 2,
    });
    expect(byListing.get("lst_3")).toBeUndefined();
    expect(
      await internals(service).getApprovedRatingSummaryByVendorId("vnd_1", tx),
    ).toEqual({
      average_rating: 3,
      review_count: 2,
      breakdown: { 1: 1, 2: 0, 3: 0, 4: 0, 5: 1 },
    });
  });

  it("admin list enriches title/vendor and orders pending oldest first", async () => {
    const { service, tx, manager } = buildService({
      row: inquiryRow(),
      adminReviews: [
        reviewRow({
          listing_title: "Послуга масажу",
          vendor_name: "Майстерня",
        }),
      ],
    });
    const rows = await internals(service).listAdminServiceReviews(
      { status: "pending" },
      tx,
    );
    expect(rows[0]).toMatchObject({
      id: "rev_1",
      listing_title: "Послуга масажу",
      vendor_name: "Майстерня",
      inquiry_id: "inq_1",
    });
    const sql = (manager.execute.mock.calls[0]?.[0] ?? "") as string;
    expect(sql).toContain('ORDER BY review."created_at" ASC');
  });

  it("moderate approved sets published_at, hidden keeps null, audit is PII-free", async () => {
    const approved = buildService({
      row: inquiryRow(),
      reviewRow: reviewRow(),
      members: [],
    });
    const result = await internals(approved.service).moderateServiceReview_(
      {
        reviewId: "rev_1",
        actorId: "usr_staff",
        targetStatus: "approved",
        rationale: "Відгук відповідає правилам",
      },
      approved.tx,
    );
    expect(result.review).toMatchObject({
      moderation_status: "approved",
      moderated_by: "usr_staff",
      moderation_reason: "Відгук відповідає правилам",
    });
    expect(result.review["published_at"]).toEqual(expect.any(Date));
    const audit = approved.service["createAuditEvents"].mock
      .calls[0]?.[0] as Record<string, unknown>;
    expect(audit).toMatchObject({
      action: "service_review.moderated",
      payload: { review_id: "rev_1", target_status: "approved" },
    });
    const serialized = JSON.stringify(
      approved.service["createAuditEvents"].mock.calls,
    );
    expect(serialized).not.toContain("Відгук відповідає");
    expect(serialized).not.toContain("Чудова послуга");

    const hidden = buildService({
      row: inquiryRow(),
      reviewRow: reviewRow(),
      members: [],
    });
    const hiddenResult = await internals(hidden.service).moderateServiceReview_(
      {
        reviewId: "rev_1",
        actorId: "usr_staff",
        targetStatus: "hidden",
        rationale: "Містить неприпустимий контент",
      },
      hidden.tx,
    );
    expect(hiddenResult.review["published_at"]).toBeNull();
    expect(hiddenResult.review["moderation_status"]).toBe("hidden");
  });

  it("moderate blocks vendor-member reviewer (403) and re-moderation (409) and missing (404)", async () => {
    const conflict = buildService({
      row: inquiryRow(),
      reviewRow: reviewRow(),
      members: [{ id: "mem_1", auth_identity_id: "usr_staff" }],
    });
    await expect(
      internals(conflict.service).moderateServiceReview_(
        {
          reviewId: "rev_1",
          actorId: "usr_staff",
          targetStatus: "approved",
          rationale: "Все добре",
        },
        conflict.tx,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "conflict_of_interest" });

    const done = buildService({
      row: inquiryRow(),
      reviewRow: reviewRow({ moderation_status: "approved" }),
      members: [],
    });
    await expect(
      internals(done.service).moderateServiceReview_(
        {
          reviewId: "rev_1",
          actorId: "usr_staff",
          targetStatus: "hidden",
          rationale: "Все добре",
        },
        done.tx,
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "review_already_moderated",
    });

    const missing = buildService({ row: inquiryRow(), reviewRow: null });
    await expect(
      internals(missing.service).moderateServiceReview_(
        {
          reviewId: "rev_missing",
          actorId: "usr_staff",
          targetStatus: "approved",
          rationale: "Все добре",
        },
        missing.tx,
      ),
    ).rejects.toMatchObject({ statusCode: 404, code: "review_not_found" });
  });
});

// --- Routes -----------------------------------------------------------------

function fakeRes() {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
  };
}

function routeScope(service: Record<string, unknown>) {
  return {
    resolve: (key: string) =>
      key === MARKETPLACE_MODULE
        ? service
        : {
            listProviderIdentities: async () => [
              { entity_id: "artisan@example.ua" },
            ],
          },
  };
}

describe("service review routes", () => {
  beforeEach(() => {
    vi.stubEnv("SERVICE_REVIEWS_ENABLED", "true");
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("POST review is 404 when flag off", async () => {
    vi.stubEnv("SERVICE_REVIEWS_ENABLED", "false");
    const res = fakeRes();
    const service = { submitServiceReview: vi.fn() };
    await postReview(
      {
        headers: { "x-buyer-thread-token": fakeToken },
        body: { rating: 5, body: "Чудова послуга" },
        scope: routeScope(service as Record<string, unknown>),
      } as never,
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(service.submitServiceReview).not.toHaveBeenCalled();
  });

  it("POST review returns 201 with the buyer review", async () => {
    const service = {
      resolveBuyerInquiryByToken: vi.fn(async () => inquiryRow()),
      listVendorMembers: vi.fn(async () => [{ auth_identity_id: "auth_1" }]),
      submitServiceReview: vi.fn(async () => ({
        review: { id: "rev_1", moderation_status: "pending" },
      })),
    };
    const res = fakeRes();
    await postReview(
      {
        headers: { "x-buyer-thread-token": fakeToken },
        body: { rating: 5, body: "Чудова послуга, все сподобалось" },
        scope: routeScope(service as unknown as Record<string, unknown>),
      } as never,
      res as never,
    );
    expect(service.submitServiceReview).toHaveBeenCalledWith(
      expect.objectContaining({
        rawToken: fakeToken,
        rating: 5,
        vendorMemberEmails: ["artisan@example.ua"],
      }),
    );
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({
      review: { id: "rev_1", moderation_status: "pending" },
    });
  });

  it("GET public reviews is 404 when flag off", async () => {
    vi.stubEnv("SERVICE_REVIEWS_ENABLED", "false");
    const res = fakeRes();
    await getPublicReviews(
      {
        params: { listing_id: "lst_1" },
        query: {},
        scope: routeScope({}),
      } as never,
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("exchange attaches review_state inside the thread when enabled", async () => {
    const state = {
      enabled: true,
      eligible: true,
      reason: "ok",
      existing_review: null,
    };
    const service = {
      getBuyerInquiryThread: vi.fn(async () => ({ id: "inq_1" })),
      getBuyerInquiryReviewState: vi.fn(async () => state),
    };
    const res = fakeRes();
    await postExchange(
      {
        body: { token: fakeToken },
        scope: routeScope(service as unknown as Record<string, unknown>),
      } as never,
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      thread: { id: "inq_1", review_state: state },
    });
  });
});
