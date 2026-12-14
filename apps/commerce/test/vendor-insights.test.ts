import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postAssistant } from "../src/api/vendor/marketplace/ai/assistant/route.js";
import {
  GET as getInsights,
  POST as postInsights,
} from "../src/api/vendor/marketplace/ai/insights/route.js";
import { artisanAssistantRequestSchema } from "../src/modules/ai-draft/assistant-contract.js";
import { buildArtisanAssistantPrompt } from "../src/modules/ai-draft/assistant-prompt.js";
import {
  buildVendorMetricsSnapshot,
  fingerprintMetrics,
  stableStringify,
  validateVendorInsightsResponse,
  VENDOR_INSIGHTS_OUTPUT_SCHEMA,
  type VendorMetricsV1,
} from "../src/modules/ai-draft/vendor-insights.js";
import type {
  MarketplaceServiceType,
  VendorInsightAggregates,
} from "../src/types/service-types.js";

const providerMocks = vi.hoisted(() => ({
  enabled: vi.fn(() => true),
  requestAssistant: vi.fn(),
}));

vi.mock("../src/modules/ai-draft/provider.js", () => ({
  assistantEnabled: providerMocks.enabled,
  requestAssistant: providerMocks.requestAssistant,
  OPENAI_ASSISTANT_MODEL: "test-model",
}));

type Row = Record<string, unknown>;

function validRawAdvice() {
  return {
    summary: "Кабінет має потенціал: варто додати фото та відповісти покупцям.",
    cards: [
      {
        title: "Додати фото",
        why: "approved_without_media дорівнює 2 з 4 затверджених позицій.",
        action: "Додайте фото до позицій без медіа.",
        priority: "high",
        metric_label: "listings.approved_without_media",
      },
      {
        title: "Відповісти покупцям",
        why: "unread_threads дорівнює 1 за останні 30 днів.",
        action: "Перевірте непрочитані звернення сьогодні.",
        priority: "medium",
        metric_label: "inquiries_30d.unread_threads",
      },
      {
        title: "Заповнити профіль",
        why: "summary_missing істинно, профіль неповний.",
        action: "Допишіть короткий опис майстерні.",
        priority: "low",
        metric_label: "profile.summary_missing",
      },
    ],
  };
}

type FakeState = {
  runs: Map<string, Row>;
  aggregates: VendorInsightAggregates;
  listings: Row[];
  medias: Row[];
  profiles: Row[];
  vendors: Row[];
  showcaseRows: Row[];
};

function showcaseRow(id: string, category: string, price: number | null): Row {
  return {
    id,
    vendor_id: "vnd_other",
    title: "Шоу виріб",
    description: "Готовий виріб",
    listing_type: "product",
    category_slug: category,
    state: "approved",
    synthetic: false,
    price_uah: price,
  };
}

function defaultState(): FakeState {
  return {
    runs: new Map(),
    aggregates: {
      inquiries_30d: {
        new_threads: 3,
        buyer_messages: 5,
        vendor_messages: 2,
        unread_threads: 1,
        unread_buyer_messages: 2,
        completed_threads: 1,
      },
      audit_30d: {
        media_added: 1,
        media_removed: 0,
        submitted: 2,
        edited_from_approved: 1,
        archived_or_withdrawn: 1,
        restored: 0,
      },
    },
    listings: [
      {
        id: "own_1",
        vendor_id: "vnd_own",
        title: "Чашка секретна назва",
        description: "Глиняна чашка",
        listing_type: "product",
        category_slug: "keramika-i-posud",
        state: "approved",
        price_uah: 400,
      },
      {
        id: "own_2",
        vendor_id: "vnd_own",
        title: "Тарілка",
        description: "Глиняна тарілка",
        listing_type: "product",
        category_slug: "keramika-i-posud",
        state: "approved",
        price_uah: 600,
      },
      {
        id: "own_3",
        vendor_id: "vnd_own",
        title: "Ваза",
        description: "Глиняна ваза",
        listing_type: "product",
        category_slug: "even-cat",
        state: "approved",
        price_uah: 700,
      },
      {
        id: "own_4",
        vendor_id: "vnd_own",
        title: "Чернетка",
        description: "Ще чернетка",
        listing_type: "product",
        category_slug: "prod-u",
        state: "draft",
        price_uah: 100,
      },
      {
        id: "own_5",
        vendor_id: "vnd_own",
        title: "Чай",
        description: "Смачний напій",
        listing_type: "product",
        category_slug: "yizha-i-smakolyky",
        state: "draft",
        price_uah: null,
      },
      {
        id: "own_6",
        vendor_id: "vnd_own",
        title: "Мило",
        description: "Ручне мило",
        listing_type: "product",
        category_slug: "krasa-i-dohliad",
        state: "draft",
        price_uah: null,
      },
      {
        id: "own_7",
        vendor_id: "vnd_own",
        title: "Майстер-клас",
        description: "Заняття для дорослих",
        listing_type: "service",
        category_slug: "tilesni-praktyky",
        state: "approved",
        price_uah: 900,
      },
    ],
    medias: [
      {
        id: "med_1",
        listing_id: "own_1",
        vendor_id: "vnd_own",
        storage_key: "secret-1",
        mime_type: "image/webp",
        width: 10,
        height: 10,
        position: 0,
      },
      {
        id: "med_2",
        listing_id: "own_1",
        vendor_id: "vnd_own",
        storage_key: "secret-2",
        mime_type: "image/webp",
        width: 10,
        height: 10,
        position: 1,
      },
      {
        id: "med_3",
        listing_id: "own_3",
        vendor_id: "vnd_own",
        storage_key: "secret-3",
        mime_type: "image/webp",
        width: 10,
        height: 10,
        position: 0,
      },
    ],
    profiles: [
      {
        vendor_id: "vnd_own",
        summary: "",
        location: null,
        public_contacts: null,
      },
      {
        vendor_id: "vnd_other",
        summary: "Чужа майстерня",
        location: "Київ",
        public_contacts: { primary: "email", email: "other@example.org" },
      },
    ],
    vendors: [
      { id: "vnd_own", handle: "own-handle", name: "Власна майстерня" },
      { id: "vnd_other", handle: "other-handle", name: "Чужа майстерня" },
    ],
    showcaseRows: [
      showcaseRow("show_k1", "keramika-i-posud", 100),
      showcaseRow("show_k2", "keramika-i-posud", 200),
      showcaseRow("show_k3", "keramika-i-posud", 300),
      showcaseRow("show_k4", "keramika-i-posud", 400),
      showcaseRow("show_k5", "keramika-i-posud", 1000),
      showcaseRow("show_e1", "even-cat", 100),
      showcaseRow("show_e2", "even-cat", 200),
      showcaseRow("show_e3", "even-cat", 300),
      showcaseRow("show_e4", "even-cat", 400),
      showcaseRow("show_e5", "even-cat", 500),
      showcaseRow("show_e6", "even-cat", 600),
      showcaseRow("show_p1", "prod-u", 50),
      showcaseRow("show_p2", "prod-u", 150),
    ],
  };
}

function makeFakeService(state: FakeState = defaultState()) {
  const today = () => new Date().toISOString().slice(0, 10);
  const service = {
    listVendorProfiles: vi.fn(async (query: Row) => {
      const vendorId = query["vendor_id"];
      if (typeof vendorId === "string") {
        return state.profiles.filter((row) => row["vendor_id"] === vendorId);
      }
      if (Array.isArray(vendorId)) {
        return state.profiles.filter((row) =>
          (vendorId as unknown[]).includes(row["vendor_id"]),
        );
      }
      return state.profiles;
    }),
    listCatalogListings: vi.fn(async (query: Row) => {
      let rows = state.listings;
      if (typeof query["vendor_id"] === "string") {
        rows = rows.filter((row) => row["vendor_id"] === query["vendor_id"]);
      }
      if (Array.isArray(query["state"])) {
        const states = query["state"] as unknown[];
        rows = rows.filter((row) => states.includes(row["state"]));
      }
      return rows;
    }),
    listListingMedias: vi.fn(async (query: Row) => {
      if (typeof query["vendor_id"] === "string") {
        return state.medias.filter(
          (row) => row["vendor_id"] === query["vendor_id"],
        );
      }
      if (Array.isArray(query["listing_id"])) {
        const ids = query["listing_id"] as unknown[];
        return state.medias.filter((row) => ids.includes(row["listing_id"]));
      }
      if (typeof query["listing_id"] === "string") {
        return state.medias.filter(
          (row) => row["listing_id"] === query["listing_id"],
        );
      }
      return state.medias;
    }),
    listModerationDecisions: vi.fn(async () => [] as Row[]),
    listVendors: vi.fn(async (query: Row) => {
      const ids = query["id"];
      if (Array.isArray(ids)) {
        return state.vendors.filter((row) =>
          (ids as unknown[]).includes(row["id"]),
        );
      }
      if (typeof ids === "string") {
        return state.vendors.filter((row) => row["id"] === ids);
      }
      return state.vendors;
    }),
    listPublicShowcaseCatalogListings: vi.fn(async () => state.showcaseRows),
    getApprovedRatingSummaryByVendorId: vi.fn(async (vendorId: string) =>
      vendorId === "vnd_own"
        ? {
            average_rating: 4.5,
            review_count: 2,
            breakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 2 },
          }
        : null,
    ),
    getVendorInsightAggregates: vi.fn(async () => state.aggregates),
    getVendorAiInsightRun: vi.fn(
      async (vendorId: string, dayUtc?: string) =>
        state.runs.get(`${vendorId}|${dayUtc ?? today()}`) ?? null,
    ),
    reserveVendorAiInsightGeneration: vi.fn(
      async (vendorId: string, maxPerDay = 6) => {
        const day = today();
        const key = `${vendorId}|${day}`;
        const existing = state.runs.get(key);
        const current = Number(existing?.["generation_count"] ?? 0);
        if (existing && current >= maxPerDay) {
          return { ok: false as const, dayUtc: day };
        }
        const generationCount = current + 1;
        const row: Row = existing ?? {
          id: `run_${vendorId}`,
          vendor_id: vendorId,
          day_utc: day,
          metrics: null,
          fingerprint: null,
          advice: null,
          model: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        row["generation_count"] = generationCount;
        state.runs.set(key, row);
        return {
          ok: true as const,
          dayUtc: day,
          generationCount,
          remainingToday: Math.max(0, maxPerDay - generationCount),
        };
      },
    ),
    saveVendorAiInsightRun: vi.fn(
      async (
        vendorId: string,
        dayUtc: string,
        data: {
          metrics: unknown;
          fingerprint: string;
          advice: unknown;
          model?: string | null;
        },
      ) => {
        const key = `${vendorId}|${dayUtc}`;
        const existing = state.runs.get(key);
        const row: Row = {
          ...(existing ?? {
            id: `run_${vendorId}`,
            vendor_id: vendorId,
            day_utc: dayUtc,
            generation_count: 1,
            created_at: new Date().toISOString(),
          }),
          metrics: data.metrics,
          fingerprint: data.fingerprint,
          advice: data.advice,
          model: data.model ?? null,
          updated_at: new Date().toISOString(),
        };
        state.runs.set(key, row);
        return row;
      },
    ),
  };
  return { service, state };
}

const asService = (value: unknown) => value as MarketplaceServiceType;

type MockRes = {
  statusCode: number;
  body: unknown;
  status: (code: number) => MockRes;
  json: (body: unknown) => MockRes;
};

function mockRes(): MockRes {
  const res: MockRes = {
    statusCode: 0,
    body: null,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
  };
  return res;
}

function bodyOf(res: MockRes): Row {
  return res.body as Row;
}

function insightsReq(
  service: unknown,
  vendorId: string | undefined,
  body?: unknown,
) {
  return {
    vendorMember: vendorId ? { vendor_id: vendorId } : undefined,
    body: body ?? {},
    scope: { resolve: () => service },
  } as unknown as Parameters<typeof getInsights>[0];
}

function reversedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => reversedKeys(item));
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(record).reverse()) {
      result[key] = reversedKeys(record[key]);
    }
    return result;
  }
  return value;
}

beforeEach(() => {
  vi.clearAllMocks();
  providerMocks.enabled.mockReturnValue(true);
  providerMocks.requestAssistant.mockImplementation(
    async (
      _input: unknown,
      options?: { validate?: (value: unknown) => unknown },
    ) => {
      const raw = validRawAdvice();
      return options?.validate ? options.validate(raw) : raw;
    },
  );
});

describe("buildVendorMetricsSnapshot", () => {
  it("computes exact medians, insufficient samples and PII-free aggregates", async () => {
    const { service, state } = makeFakeService();
    const metrics = await buildVendorMetricsSnapshot(
      asService(service),
      "vnd_own",
      new Date("2026-12-14T12:00:00Z"),
    );

    expect(metrics.window_days).toBe(30);
    expect(metrics.profile).toEqual({
      summary_missing: true,
      location_missing: true,
      public_contacts_missing: true,
      profile_photo_missing: true,
    });
    expect(metrics.listings.total).toBe(7);
    expect(metrics.listings.by_type).toEqual({ product: 6, service: 1 });
    expect(metrics.listings.by_state).toEqual({ approved: 4, draft: 3 });
    expect(metrics.listings.approved_public).toBe(4);
    expect(metrics.listings.with_price_uah).toBe(5);
    expect(metrics.listings.approved_without_media).toBe(2);
    expect(metrics.listings.mandatory_facts_missing).toEqual({
      food_listings: 1,
      cosmetics_listings: 1,
    });
    expect(metrics.media).toEqual({ total: 3, avg_per_approved_1dp: 0.8 });
    expect(metrics.reviews).toEqual({
      average_rating: 4.5,
      review_count: 2,
    });
    expect(metrics.inquiries_30d).toEqual(state.aggregates.inquiries_30d);
    expect(metrics.audit_30d).toEqual(state.aggregates.audit_30d);

    const byCategory = new Map(
      metrics.price_position.map((entry) => [entry.category_slug, entry]),
    );
    expect(byCategory.get("keramika-i-posud")).toEqual({
      category_slug: "keramika-i-posud",
      sample_size: 5,
      median_uah: 300,
      own_price_uah: 500,
      ratio_1dp: 1.7,
      insufficient_data: false,
    });
    expect(byCategory.get("even-cat")).toEqual({
      category_slug: "even-cat",
      sample_size: 6,
      median_uah: 350,
      own_price_uah: 700,
      ratio_1dp: 2,
      insufficient_data: false,
    });
    expect(byCategory.get("prod-u")).toEqual({
      category_slug: "prod-u",
      sample_size: 2,
      median_uah: null,
      own_price_uah: 100,
      ratio_1dp: null,
      insufficient_data: true,
    });

    const serialized = JSON.stringify(metrics);
    expect(serialized).not.toContain("секретна назва");
    expect(serialized).not.toContain("vnd_other");
    expect(serialized).not.toContain("other-handle");
    expect(serialized).not.toContain("Чужа майстерня");
    expect(service.getVendorInsightAggregates).toHaveBeenCalledWith(
      "vnd_own",
      "2026-11-14T12:00:00.000Z",
    );
  });
});

describe("fingerprintMetrics and stableStringify", () => {
  it("is stable under key order and changes on a metric delta", async () => {
    const { service } = makeFakeService();
    const metrics = await buildVendorMetricsSnapshot(
      asService(service),
      "vnd_own",
    );
    const reordered = reversedKeys(
      JSON.parse(JSON.stringify(metrics)) as unknown,
    ) as VendorMetricsV1;
    expect(fingerprintMetrics(reordered)).toBe(fingerprintMetrics(metrics));
    expect(stableStringify(reordered)).toBe(stableStringify(metrics));

    const changed = {
      ...metrics,
      listings: { ...metrics.listings, total: metrics.listings.total + 1 },
    };
    expect(fingerprintMetrics(changed)).not.toBe(fingerprintMetrics(metrics));
    expect(fingerprintMetrics(metrics)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("validateVendorInsightsResponse", () => {
  it("accepts 3-5 cards and trims text", () => {
    const result = validateVendorInsightsResponse(validRawAdvice());
    expect(result.cards).toHaveLength(3);
    expect(result.summary).toContain("Кабінет має потенціал");
  });

  it("drops cards with empty metric_label or control chars", () => {
    const raw = validRawAdvice();
    raw.cards[0] = { ...raw.cards[0], metric_label: "   " };
    raw.cards[1] = { ...raw.cards[1], why: "Поганий\u0001текст" };
    const result = validateVendorInsightsResponse(raw);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0]?.metric_label).toBe("profile.summary_missing");
  });

  it("redacts contacts in all text fields", () => {
    const raw = validRawAdvice();
    raw.summary =
      "Напишіть на test@example.com або зателефонуйте +380 67 123 45 67 soon.";
    raw.cards[0] = {
      ...raw.cards[0],
      why: "Контакт test@example.com не потрібен, метрика listings.total = 7.",
    };
    const result = validateVendorInsightsResponse(raw);
    expect(JSON.stringify(result)).not.toContain("test@example.com");
    expect(JSON.stringify(result)).not.toContain("+380 67 123 45 67");
    expect(result.summary).toContain("[контакт приховано]");
    expect(result.summary).toContain("[номер приховано]");
  });

  it("throws when no valid cards remain or summary is invalid", () => {
    const raw = validRawAdvice();
    raw.cards = raw.cards.map((card) => ({ ...card, metric_label: "" }));
    expect(() => validateVendorInsightsResponse(raw)).toThrow(
      "Invalid insights response",
    );
    expect(() =>
      validateVendorInsightsResponse({
        summary: "short",
        cards: validRawAdvice().cards,
      }),
    ).toThrow("Invalid insights response");
    expect(() => validateVendorInsightsResponse(null)).toThrow(
      "Invalid insights response",
    );
  });

  it("exposes a strict output schema for the provider", () => {
    expect(VENDOR_INSIGHTS_OUTPUT_SCHEMA.required).toEqual([
      "summary",
      "cards",
    ]);
    const properties = VENDOR_INSIGHTS_OUTPUT_SCHEMA.properties as Row;
    expect(properties["summary"]).toMatchObject({
      minLength: 10,
      maxLength: 320,
    });
    const cards = properties["cards"] as Row;
    expect(cards).toMatchObject({ minItems: 3, maxItems: 5 });
  });
});

describe("insights routes", () => {
  it("GET returns null run when none exists yet", async () => {
    const { service } = makeFakeService();
    const res = mockRes();
    await getInsights(insightsReq(service, "vnd_own"), res);
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)).toMatchObject({
      run: null,
      stale: false,
      has_updates_since_run: false,
      generations_used: 0,
      generations_limit: 6,
      generations_left: 6,
    });
  });

  it("GET detects stale only after metrics change", async () => {
    const { service, state } = makeFakeService();
    const postRes = mockRes();
    await postInsights(
      insightsReq(service, "vnd_own", { consent: true }),
      postRes,
    );
    expect(postRes.statusCode).toBe(200);

    const matchingRes = mockRes();
    await getInsights(insightsReq(service, "vnd_own"), matchingRes);
    expect(bodyOf(matchingRes)).toMatchObject({
      stale: false,
      has_updates_since_run: false,
      generations_used: 1,
      generations_left: 5,
    });
    expect(bodyOf(matchingRes)["run"]).toMatchObject({
      day_utc: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });

    state.aggregates.inquiries_30d.new_threads += 1;
    const staleRes = mockRes();
    await getInsights(insightsReq(service, "vnd_own"), staleRes);
    expect(bodyOf(staleRes)).toMatchObject({
      stale: true,
      has_updates_since_run: true,
    });
    expect(bodyOf(staleRes)["run"]).not.toBeNull();
  });

  it("POST enforces enabled, auth and consent before reserving", async () => {
    const { service } = makeFakeService();
    providerMocks.enabled.mockReturnValue(false);
    const disabledRes = mockRes();
    await postInsights(
      insightsReq(service, "vnd_own", { consent: true }),
      disabledRes,
    );
    expect(disabledRes.statusCode).toBe(503);
    expect(bodyOf(disabledRes)).toMatchObject({ code: "ai_unavailable" });

    providerMocks.enabled.mockReturnValue(true);
    const unauthRes = mockRes();
    await getInsights(insightsReq(service, undefined), unauthRes);
    expect(unauthRes.statusCode).toBe(401);

    const noConsentRes = mockRes();
    await postInsights(
      insightsReq(service, "vnd_own", { consent: false }),
      noConsentRes,
    );
    expect(noConsentRes.statusCode).toBe(400);
    expect(service.reserveVendorAiInsightGeneration).not.toHaveBeenCalled();
    expect(providerMocks.requestAssistant).not.toHaveBeenCalled();
  });

  it("POST reserves, validates provider output and reports generations", async () => {
    const { service } = makeFakeService();
    const res = mockRes();
    await postInsights(insightsReq(service, "vnd_own", { consent: true }), res);
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)).toMatchObject({
      stale: false,
      has_updates_since_run: false,
      generations_used: 1,
      generations_limit: 6,
      generations_left: 5,
    });
    const run = bodyOf(res)["run"] as Row;
    const advice = run["advice"] as Row;
    expect(Array.isArray(advice["cards"])).toBe(true);
    // Three provider cards plus the server-added profile-photo warning, placed first.
    const cards = advice["cards"] as Row[];
    expect(cards.length).toBe(4);
    expect(cards[0]?.["metric_label"]).toBe("profile.profile_photo_missing");
    expect(cards[0]?.["priority"]).toBe("high");

    const call = providerMocks.requestAssistant.mock.calls[0] as unknown[];
    const input = call[0] as Row;
    const options = call[1] as Row;
    expect(input["schema"]).toMatchObject({
      properties: { summary: { maxLength: 320 } },
    });
    expect((input["data"] as Row)["metrics"]).toEqual(bodyOf(res)["metrics"]);
    expect(options).toMatchObject({
      mode: "review",
      reasoning: "low",
      timeoutMs: 60_000,
    });
  });

  it("POST returns 429 ai_insight_limit on the 7th run", async () => {
    const { service } = makeFakeService();
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const res = mockRes();
      await postInsights(
        insightsReq(service, "vnd_own", { consent: true }),
        res,
      );
      expect(res.statusCode, `attempt ${attempt}`).toBe(200);
      expect(bodyOf(res)["generations_used"]).toBe(attempt);
    }
    expect(providerMocks.requestAssistant).toHaveBeenCalledTimes(6);

    const seventh = mockRes();
    await postInsights(
      insightsReq(service, "vnd_own", { consent: true }),
      seventh,
    );
    expect(seventh.statusCode).toBe(429);
    expect(bodyOf(seventh)).toMatchObject({ code: "ai_insight_limit" });
    expect(providerMocks.requestAssistant).toHaveBeenCalledTimes(6);
  });

  it("keeps runs isolated per vendor", async () => {
    const { service, state } = makeFakeService();
    const resA = mockRes();
    await postInsights(insightsReq(service, "vnd_a", { consent: true }), resA);
    expect(resA.statusCode).toBe(200);

    const getB = mockRes();
    await getInsights(insightsReq(service, "vnd_b"), getB);
    expect(bodyOf(getB)).toMatchObject({ run: null, generations_used: 0 });

    const resB = mockRes();
    await postInsights(insightsReq(service, "vnd_b", { consent: true }), resB);
    expect(bodyOf(resB)).toMatchObject({
      generations_used: 1,
      generations_left: 5,
    });

    const getA = mockRes();
    await getInsights(insightsReq(service, "vnd_a"), getA);
    expect(bodyOf(getA)["run"]).not.toBeNull();
    expect(bodyOf(getA)["generations_used"]).toBe(1);
    expect(state.runs.size).toBe(2);
    expect(service.reserveVendorAiInsightGeneration).toHaveBeenCalledWith(
      "vnd_a",
    );
    expect(service.reserveVendorAiInsightGeneration).toHaveBeenCalledWith(
      "vnd_b",
    );
  });

  it("maps provider errors to quota, timeout, unavailable and failed", async () => {
    const { service } = makeFakeService();
    const cases: Array<[string, number, string]> = [
      ["ai_quota", 429, "ai_quota"],
      ["ai_timeout", 504, "ai_timeout"],
      ["ai_unavailable", 503, "ai_unavailable"],
      ["ai_invalid_output", 502, "ai_failed"],
      ["boom", 502, "ai_failed"],
    ];
    for (const [message, status, code] of cases) {
      providerMocks.requestAssistant.mockRejectedValueOnce(new Error(message));
      const res = mockRes();
      await postInsights(
        insightsReq(service, "vnd_own", { consent: true }),
        res,
      );
      expect(res.statusCode, message).toBe(status);
      expect(bodyOf(res)["code"]).toBe(code);
    }
  });
});

describe("passive assistant metrics context", () => {
  const fields = {
    type: "product" as const,
    categorySlug: "",
    serviceFormat: "",
    serviceFormats: [],
    duration: "",
    title: "Чашка",
    description: "Глиняна чашка",
    priceUah: "",
    priceVariants: [],
    serviceParticipation: [],
    minParticipants: "",
    maxParticipants: "",
    priceUnit: "",
  };

  it("includes metrics_summary and the guidance line only when provided", async () => {
    const parsed = artisanAssistantRequestSchema.parse({
      mode: "chat",
      messages: [{ role: "user", text: "Допоможи з описом" }],
      fields,
      consent: true,
    });
    const { service } = makeFakeService();
    const metrics = await buildVendorMetricsSnapshot(
      asService(service),
      "vnd_own",
    );
    const withMetrics = buildArtisanAssistantPrompt(parsed, {
      recentListings: [],
      metricsSummary: metrics,
    });
    expect(withMetrics.instructions).toContain(
      "Якщо передано metrics_summary, спирайся на ці реальні показники кабінету і не вигадуй відсутніх цифр",
    );
    expect((withMetrics.data.workshop as Row)["metrics_summary"]).toEqual(
      metrics,
    );

    const withoutMetrics = buildArtisanAssistantPrompt(parsed, {
      recentListings: [],
    });
    expect("metrics_summary" in (withoutMetrics.data.workshop as Row)).toBe(
      false,
    );
  });

  it("assistant POST still succeeds when metrics snapshot cannot be built", async () => {
    providerMocks.requestAssistant.mockImplementation(
      async (
        _input: unknown,
        options?: { validate?: (value: unknown) => unknown },
      ) => {
        const raw = { reply: "Доброго дня, допоможу.", suggestions: [] };
        return options?.validate ? options.validate(raw) : raw;
      },
    );
    const incompleteService = {
      listCatalogListings: vi.fn(async () => [] as Row[]),
    };
    const req = {
      vendorMember: { vendor_id: "vnd_own" },
      body: {
        mode: "chat",
        messages: [{ role: "user", text: "Допоможи з описом" }],
        fields,
        consent: true,
      },
      scope: { resolve: () => incompleteService },
    } as unknown as Parameters<typeof postAssistant>[0];
    const res = mockRes();
    await postAssistant(
      req,
      res as unknown as Parameters<typeof postAssistant>[1],
    );
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)["reply"]).toContain("Доброго дня");
  });
});
