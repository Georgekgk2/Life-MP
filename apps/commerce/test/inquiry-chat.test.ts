import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import middlewares, { redactInquiryLogBody } from "../src/api/middlewares.js";
import { POST as postInquiry } from "../src/api/public/showcase/listings/[listing_id]/inquiries/route.js";
import { POST as postExchange } from "../src/api/public/inquiry/exchange/route.js";
import { GET as getBuyerThreadRoute } from "../src/api/public/inquiry/thread/route.js";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";
import {
  buyerExchangeInputSchema,
  canTransitionInquiryStatus,
  generateBuyerThreadToken,
  hashBuyerThreadToken,
  INQUIRY_MESSAGE_DAILY_CAP,
  INQUIRY_MESSAGE_HOURLY_CAP,
  INQUIRY_TOKEN_TTL_DAYS,
  InquiryChatError,
  inquiryMessageInputSchema,
  isInquiryChatEnabled,
  sanitizeInquiryMessageBody,
  toBuyerInquiryThread,
  toVendorInquirySummary,
  toVendorInquiryThread,
  vendorInquiryStatusSchema,
} from "../src/modules/marketplace/inquiry-chat.js";
import MarketplaceModuleService from "../src/modules/marketplace/service.js";
import {
  renderBuyerInquiryThreadEmail,
  renderInquiryMessageNotificationEmail,
} from "../src/modules/resend-notification/templates.js";

const fakeToken = "a".repeat(32);
const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
const pastDate = new Date(Date.now() - 1000);

function inquiryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "inq_1",
    listing_id: "lst_1",
    vendor_id: "vnd_1",
    buyer_name: "Оксана",
    buyer_contact_channel: "email",
    buyer_contact_value: "buyer@example.ua",
    quote_variant_index: 0,
    quote_label: "Мала",
    quote_price_uah: 300,
    buyer_token_hash: hashBuyerThreadToken(fakeToken),
    buyer_token_expires_at: futureDate,
    status: "new",
    completed_at: null,
    last_message_at: new Date("2026-12-14T10:00:00.000Z"),
    vendor_last_read_at: null,
    buyer_last_read_at: null,
    created_at: new Date("2026-12-14T09:00:00.000Z"),
    deleted_at: null,
    ...overrides,
  };
}

const listingInfo = {
  listing_title: "Чашка",
  listing_type: "product",
  vendor_name: "Глина",
};

const messages = [
  {
    id: "msg_1",
    inquiry_id: "inq_1",
    sender: "buyer",
    body: "Чи є чашка в наявності?",
    created_at: new Date("2026-12-14T09:00:00.000Z"),
  },
  {
    id: "msg_2",
    inquiry_id: "inq_1",
    sender: "vendor",
    body: "Так, є.",
    created_at: new Date("2026-12-14T10:00:00.000Z"),
  },
];

describe("inquiry chat flag and tokens", () => {
  it("is enabled only when the env flag is exactly true", () => {
    expect(isInquiryChatEnabled({ INQUIRY_CHAT_ENABLED: "true" })).toBe(true);
    expect(isInquiryChatEnabled({ INQUIRY_CHAT_ENABLED: "TRUE" })).toBe(false);
    expect(isInquiryChatEnabled({ INQUIRY_CHAT_ENABLED: "1" })).toBe(false);
    expect(isInquiryChatEnabled({})).toBe(false);
  });

  it("generates 32-byte base64url tokens and sha256 hex hashes", () => {
    const token = generateBuyerThreadToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateBuyerThreadToken()).not.toBe(token);
    const expected = createHash("sha256").update(fakeToken).digest("hex");
    expect(hashBuyerThreadToken(fakeToken)).toBe(expected);
    expect(hashBuyerThreadToken(fakeToken)).toMatch(/^[0-9a-f]{64}$/);
    expect(INQUIRY_TOKEN_TTL_DAYS).toBe(365);
    expect(INQUIRY_MESSAGE_HOURLY_CAP).toBe(20);
    expect(INQUIRY_MESSAGE_DAILY_CAP).toBe(100);
  });

  it("carries statusCode, code and message on InquiryChatError", () => {
    const error = new InquiryChatError(404, "inquiry_not_found", "missing");
    expect(error).toBeInstanceOf(Error);
    expect(error.statusCode).toBe(404);
    expect(error.code).toBe("inquiry_not_found");
    expect(error.message).toBe("missing");
  });
});

describe("sanitizeInquiryMessageBody and schemas", () => {
  it("strips ASCII controls except newline/tab, normalizes CRLF and trims", () => {
    expect(
      sanitizeInquiryMessageBody("  привіт\r\nсвіт\u0001\u0007\t!  "),
    ).toBe("привіт\nсвіт\t!");
    expect(sanitizeInquiryMessageBody("\u0000\u001f")).toBe("");
  });

  it("message schema sanitizes then enforces 1..2000 and strict keys", () => {
    expect(
      inquiryMessageInputSchema.parse({ body: "  hi\r\nthere\u0002  " }),
    ).toEqual({ body: "hi\nthere" });
    expect(inquiryMessageInputSchema.safeParse({ body: "   " }).success).toBe(
      false,
    );
    expect(
      inquiryMessageInputSchema.safeParse({ body: "x".repeat(2001) }).success,
    ).toBe(false);
    expect(
      inquiryMessageInputSchema.safeParse({ body: "ok", token: fakeToken })
        .success,
    ).toBe(false);
  });

  it("status and exchange schemas are strict", () => {
    expect(vendorInquiryStatusSchema.parse({ status: "completed" })).toEqual({
      status: "completed",
    });
    expect(vendorInquiryStatusSchema.safeParse({ status: "new" }).success).toBe(
      false,
    );
    expect(
      buyerExchangeInputSchema.parse({ token: `  ${fakeToken}  ` }),
    ).toEqual({ token: fakeToken });
    expect(buyerExchangeInputSchema.safeParse({ token: "short" }).success).toBe(
      false,
    );
    expect(
      buyerExchangeInputSchema.safeParse({ token: fakeToken, extra: 1 })
        .success,
    ).toBe(false);
  });
});

describe("canTransitionInquiryStatus", () => {
  it("allows new/in_progress progress and completion flows", () => {
    expect(canTransitionInquiryStatus("new", "in_progress")).toBe(true);
    expect(canTransitionInquiryStatus("new", "completed")).toBe(true);
    expect(canTransitionInquiryStatus("new", "archived")).toBe(true);
    expect(canTransitionInquiryStatus("in_progress", "completed")).toBe(true);
    expect(canTransitionInquiryStatus("completed", "archived")).toBe(true);
  });

  it("treats completed->completed and archived->archived as idempotent", () => {
    expect(canTransitionInquiryStatus("completed", "completed")).toBe(true);
    expect(canTransitionInquiryStatus("archived", "archived")).toBe(true);
    expect(canTransitionInquiryStatus("in_progress", "in_progress")).toBe(true);
    expect(canTransitionInquiryStatus("new", "new")).toBe(false);
  });

  it("makes archived terminal and completed cannot reopen", () => {
    expect(canTransitionInquiryStatus("archived", "in_progress")).toBe(false);
    expect(canTransitionInquiryStatus("archived", "completed")).toBe(false);
    expect(canTransitionInquiryStatus("archived", "new")).toBe(false);
    expect(canTransitionInquiryStatus("completed", "in_progress")).toBe(false);
    expect(canTransitionInquiryStatus("completed", "new")).toBe(false);
  });
});

describe("inquiry DTO serializers never leak secrets", () => {
  const row = inquiryRow();

  it("vendor summary is an allow-list without the token hash", () => {
    const summary = toVendorInquirySummary(row, "Чашка", "Чи є чашка?", 2);
    expect(summary).toMatchObject({
      id: "inq_1",
      listing_id: "lst_1",
      listing_title: "Чашка",
      buyer_name: "Оксана",
      buyer_contact_channel: "email",
      buyer_contact_value: "buyer@example.ua",
      quote_label: "Мала",
      quote_price_uah: 300,
      status: "new",
      latest_message_preview: "Чи є чашка?",
      unread_count: 2,
    });
    expect(summary).not.toHaveProperty("buyer_token_hash");
    expect(JSON.stringify(summary)).not.toContain(row.buyer_token_hash);
    expect(JSON.stringify(summary)).not.toContain(fakeToken);
  });

  it("buyer thread never exposes vendor_id, contact value, or token hash", () => {
    const thread = toBuyerInquiryThread(row, listingInfo, messages);
    expect(Object.keys(thread).sort()).toEqual(
      [
        "id",
        "listing_id",
        "listing_title",
        "listing_type",
        "vendor_name",
        "buyer_name",
        "quote_label",
        "quote_price_uah",
        "status",
        "completed_at",
        "last_message_at",
        "messages",
      ].sort(),
    );
    const serialized = JSON.stringify(thread);
    expect(serialized).not.toContain("vnd_1");
    expect(serialized).not.toContain("buyer@example.ua");
    expect(serialized).not.toContain(row.buyer_token_hash);
    expect(serialized).not.toContain(fakeToken);
    expect(thread["messages"]).toHaveLength(2);
  });

  it("vendor thread includes buyer contact but never the token hash", () => {
    const thread = toVendorInquiryThread(row, listingInfo, messages);
    expect(thread).toMatchObject({
      buyer_contact_channel: "email",
      buyer_contact_value: "buyer@example.ua",
      quote_label: "Мала",
      status: "new",
    });
    expect(JSON.stringify(thread)).not.toContain(row.buyer_token_hash);
    expect(JSON.stringify(thread)).not.toContain(fakeToken);
  });

  it("truncates the latest preview to 120 chars", () => {
    const summary = toVendorInquirySummary(row, "Чашка", "x".repeat(200), 0);
    expect((summary["latest_message_preview"] as string).length).toBe(120);
  });
});

describe("email templates for inquiry chat", () => {
  it("buyer thread email carries the fragment link", () => {
    const mail = renderBuyerInquiryThreadEmail(
      `https://life-mp.pp.ua/inquiry#t=${fakeToken}`,
      "Чашка",
    );
    expect(mail.html).toContain(`/inquiry#t=${fakeToken}`);
    expect(mail.text).toContain("Відкрити діалог");
  });

  it("message notifications are body-free with the required subjects", () => {
    const artisan = renderInquiryMessageNotificationEmail({
      audience: "artisan",
      actionUrl: "https://life-mp.pp.ua/artisan/cabinet",
      listingTitle: "Чашка",
    });
    expect(artisan.subject).toContain("Нове повідомлення у зверненні");
    expect(artisan.html).toContain("https://life-mp.pp.ua/artisan/cabinet");
    const buyer = renderInquiryMessageNotificationEmail({
      audience: "buyer",
      actionUrl: "https://life-mp.pp.ua/inquiry",
    });
    expect(buyer.subject).toContain("Майстер відповів на ваше звернення");
    expect(buyer.html).toContain("https://life-mp.pp.ua/inquiry");
    expect(buyer.html).not.toContain(fakeToken);
  });

  it("redacts token and body from inquiry log bodies", () => {
    const redacted = redactInquiryLogBody({
      token: fakeToken,
      body: "secret message body",
      status: "completed",
    });
    expect(redacted).toEqual({
      token: "[REDACTED]",
      body: "[REDACTED]",
      status: "completed",
    });
    expect(JSON.stringify(redacted)).not.toContain(fakeToken);
    expect(JSON.stringify(redacted)).not.toContain("secret message body");
  });
});

// --- Service layer with a fake transactional manager -----------------------

type ManagerHandler = (
  query: string,
  params: unknown[],
) => Record<string, unknown>[];

function buildService(handler: ManagerHandler) {
  const service = Object.create(
    MarketplaceModuleService.prototype,
  ) as MarketplaceModuleService & {
    createListingInquiries: ReturnType<typeof vi.fn>;
    createInquiryMessages: ReturnType<typeof vi.fn>;
    updateListingInquiries: ReturnType<typeof vi.fn>;
    createAuditEvents: ReturnType<typeof vi.fn>;
    baseRepository_: unknown;
  };
  const manager = {
    execute: vi.fn(async (query: string, params: unknown[] = []) =>
      handler(query, params),
    ),
    flush: vi.fn(async () => undefined),
  };
  service.createListingInquiries = vi.fn(
    async (data: Record<string, unknown>) => ({
      id: "inq_1",
      created_at: new Date("2026-12-14T09:00:00.000Z"),
      ...data,
    }),
  );
  service.createInquiryMessages = vi.fn(
    async (data: Record<string, unknown>) => ({
      id: "msg_new",
      created_at: new Date("2026-12-14T11:00:00.000Z"),
      ...data,
    }),
  );
  service.updateListingInquiries = vi.fn(
    async (data: Record<string, unknown>) => ({ ...data }),
  );
  service.createAuditEvents = vi.fn(async () => ({ id: "audit_1" }));
  service.baseRepository_ = {
    getFreshManager: () => manager,
    transaction: async (
      callback: (manager: typeof manager) => Promise<unknown>,
    ) => callback(manager),
  };
  return { service, manager, tx: { transactionManager: manager } };
}

function handlerFor(options: {
  row?: Record<string, unknown> | null;
  counts?: number[];
  messages?: Record<string, unknown>[];
}): ManagerHandler {
  const counts = [...(options.counts ?? [])];
  return (query, params) => {
    if (query.includes('COUNT(*)::int AS "count"')) {
      return [{ count: counts.shift() ?? 0 }];
    }
    if (query.includes('"buyer_token_hash"')) {
      const row = options.row ?? null;
      if (!row) return [];
      return row["buyer_token_hash"] === params[0] ? [row] : [];
    }
    if (query.includes('"vendor_id" = ?') && query.includes("FOR UPDATE")) {
      const row = options.row ?? null;
      if (!row) return [];
      return row["vendor_id"] === params[1] ? [row] : [];
    }
    if (query.includes('FROM "catalog_listing"')) {
      return [
        { ...listingInfo, listing_state: "approved", listing_deleted_at: null },
      ];
    }
    // Reload-by-id after create: no persisted row registered here, so the
    // service falls back to the (timestamp-bearing) mock create return.
    if (
      query.includes('FROM "inquiry_message"') &&
      query.includes('"id" = ?')
    ) {
      return [];
    }
    if (query.includes('FROM "inquiry_message"')) {
      return options.messages ?? messages;
    }
    if (query.includes('FROM "listing_inquiry"')) {
      return options.row ? [options.row] : [];
    }
    return [];
  };
}

type InquiryServiceInternals = {
  createPersistedListingInquiry_: (
    input: Record<string, unknown>,
    context: object,
  ) => Promise<{
    inquiry: Record<string, unknown>;
    firstMessage: Record<string, unknown>;
    rawToken: string;
  }>;
  getVendorInquiryThread_: (
    input: object,
    context: object,
  ) => Promise<Record<string, unknown>>;
  postVendorInquiryMessage_: (
    input: object,
    context: object,
  ) => Promise<Record<string, unknown>>;
  updateVendorInquiryStatus_: (
    input: object,
    context: object,
  ) => Promise<{ inquiry: Record<string, unknown> }>;
  getBuyerInquiryThread_: (
    input: object,
    context: object,
  ) => Promise<Record<string, unknown>>;
  postBuyerInquiryMessage_: (
    input: object,
    context: object,
  ) => Promise<Record<string, unknown>>;
};

const internals = (service: unknown) =>
  service as unknown as InquiryServiceInternals;

describe("MarketplaceModuleService inquiry chat", () => {
  it("createPersistedListingInquiry stores only the hash and audits empty payload", async () => {
    const { service, tx } = buildService(handlerFor({}));
    const before = Date.now();
    const result = await internals(service).createPersistedListingInquiry_(
      {
        listingId: "lst_1",
        vendorId: "vnd_1",
        buyerName: "Оксана",
        buyerContactChannel: "email",
        buyerContactValue: "buyer@example.ua",
        quoteVariantIndex: 0,
        quoteLabel: "Мала",
        quotePriceUah: 300,
        message: "  Чи є чашка?\r\nДякую\u0001  ",
      },
      tx,
    );
    expect(result.rawToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const created = (service.createListingInquiries.mock.calls[0]?.[0] ??
      {}) as Record<string, unknown>;
    expect(created["buyer_token_hash"]).toBe(
      hashBuyerThreadToken(result.rawToken),
    );
    expect(created["buyer_token_hash"]).not.toBe(result.rawToken);
    expect(created["status"]).toBe("new");
    const expires = new Date(
      String(created["buyer_token_expires_at"]),
    ).getTime();
    expect(expires).toBeGreaterThanOrEqual(
      before + INQUIRY_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000 - 5000,
    );
    const first = (service.createInquiryMessages.mock.calls[0]?.[0] ??
      {}) as Record<string, unknown>;
    expect(first).toMatchObject({
      sender: "buyer",
      body: "Чи є чашка?\nДякую",
    });
    expect(service.createAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "listing_inquiry.sent",
        payload: {},
      }),
      tx,
    );
    expect(JSON.stringify(service.createAuditEvents.mock.calls)).not.toContain(
      "buyer@example.ua",
    );
  });

  it("getVendorInquiryThread enforces cross-tenant isolation with 404", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow({ vendor_id: "vnd_other" }) }),
    );
    await expect(
      internals(service).getVendorInquiryThread_(
        { vendorId: "vnd_1", inquiryId: "inq_1" },
        tx,
      ),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: "inquiry_not_found",
    });
    expect(service.updateListingInquiries).not.toHaveBeenCalled();
  });

  it("getVendorInquiryThread marks vendor read and returns the thread", async () => {
    const { service, tx } = buildService(handlerFor({ row: inquiryRow() }));
    const thread = await internals(service).getVendorInquiryThread_(
      { vendorId: "vnd_1", inquiryId: "inq_1" },
      tx,
    );
    expect(thread).toMatchObject({
      id: "inq_1",
      buyer_contact_value: "buyer@example.ua",
    });
    expect(thread["messages"]).toHaveLength(2);
    expect(service.updateListingInquiries).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "inq_1",
        vendor_last_read_at: expect.any(Date),
      }),
      tx,
    );
    expect(JSON.stringify(thread)).not.toContain(
      inquiryRow()["buyer_token_hash"],
    );
  });

  it("postVendorInquiryMessage moves new to in_progress and audits ids only", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow(), counts: [0, 0] }),
    );
    const result = await internals(service).postVendorInquiryMessage_(
      {
        vendorId: "vnd_1",
        actorId: "member_1",
        inquiryId: "inq_1",
        body: "Так, чашка є в наявності.",
      },
      tx,
    );
    expect(result["status"]).toBe("in_progress");
    expect(result["message"]).toMatchObject({
      id: "msg_new",
      sender: "vendor",
      body: "Так, чашка є в наявності.",
    });
    const audit = service.createAuditEvents.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(audit).toMatchObject({
      action: "inquiry.vendor_reply",
      payload: { inquiry_id: "inq_1", message_id: "msg_new" },
    });
    const serialized = JSON.stringify(service.createAuditEvents.mock.calls);
    expect(serialized).not.toContain("Так, чашка є");
    expect(serialized).not.toContain("buyer@example.ua");
    expect(serialized).not.toContain(fakeToken);
  });

  it("postVendorInquiryMessage rejects archived threads with 409 inquiry_closed", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow({ status: "archived" }), counts: [0, 0] }),
    );
    await expect(
      internals(service).postVendorInquiryMessage_(
        { vendorId: "vnd_1", actorId: "m", inquiryId: "inq_1", body: "hi" },
        tx,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "inquiry_closed" });
    expect(service.createInquiryMessages).not.toHaveBeenCalled();
  });

  it("postVendorInquiryMessage enforces durable hourly and daily caps with 429", async () => {
    const hourly = buildService(
      handlerFor({ row: inquiryRow(), counts: [INQUIRY_MESSAGE_HOURLY_CAP] }),
    );
    await expect(
      internals(hourly.service).postVendorInquiryMessage_(
        { vendorId: "vnd_1", actorId: "m", inquiryId: "inq_1", body: "hi" },
        hourly.tx,
      ),
    ).rejects.toMatchObject({ statusCode: 429, code: "rate_limited" });

    const daily = buildService(
      handlerFor({
        row: inquiryRow(),
        counts: [0, INQUIRY_MESSAGE_DAILY_CAP],
      }),
    );
    await expect(
      internals(daily.service).postVendorInquiryMessage_(
        { vendorId: "vnd_1", actorId: "m", inquiryId: "inq_1", body: "hi" },
        daily.tx,
      ),
    ).rejects.toMatchObject({ statusCode: 429, code: "rate_limited" });
    expect(daily.service.createInquiryMessages).not.toHaveBeenCalled();
  });

  it("updateVendorInquiryStatus completed is idempotent and keeps completed_at", async () => {
    const completedAt = new Date("2026-12-14T12:00:00.000Z");
    const { service, tx } = buildService(
      handlerFor({
        row: inquiryRow({ status: "completed", completed_at: completedAt }),
      }),
    );
    const result = await internals(service).updateVendorInquiryStatus_(
      {
        vendorId: "vnd_1",
        actorId: "m",
        inquiryId: "inq_1",
        status: "completed",
      },
      tx,
    );
    expect(result.inquiry["status"]).toBe("completed");
    expect(result.inquiry["completed_at"]).toEqual(completedAt);
    expect(service.updateListingInquiries).not.toHaveBeenCalled();
    expect(service.createAuditEvents).not.toHaveBeenCalled();
  });

  it("updateVendorInquiryStatus rejects reopening completed and leaving archived", async () => {
    const completed = buildService(
      handlerFor({ row: inquiryRow({ status: "completed" }) }),
    );
    await expect(
      internals(completed.service).updateVendorInquiryStatus_(
        {
          vendorId: "vnd_1",
          actorId: "m",
          inquiryId: "inq_1",
          status: "in_progress",
        },
        completed.tx,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    const archived = buildService(
      handlerFor({ row: inquiryRow({ status: "archived" }) }),
    );
    await expect(
      internals(archived.service).updateVendorInquiryStatus_(
        {
          vendorId: "vnd_1",
          actorId: "m",
          inquiryId: "inq_1",
          status: "in_progress",
        },
        archived.tx,
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("provides the approved title to the buyer completion email", async () => {
    const original = handlerFor({ row: inquiryRow({ status: "in_progress" }) });
    const { service, tx } = buildService((query, params) =>
      query.includes('FROM "catalog_listing"')
        ? [
            {
              ...listingInfo,
              listing_title: "Чернетка B",
              listing_state: "draft",
              listing_deleted_at: null,
              listing_approved_snapshot: {
                title: "Погоджена A",
                listing_type: "product",
                media: [],
              },
            },
          ]
        : original(query, params),
    );
    const result = await internals(service).updateVendorInquiryStatus_(
      {
        vendorId: "vnd_1",
        actorId: "m",
        inquiryId: "inq_1",
        status: "completed",
      },
      tx,
    );
    expect(result).toMatchObject({
      inquiry: { listing_title: "Чернетка B" },
      completed_transition: { listing_title: "Погоджена A" },
    });
  });

  it("updateVendorInquiryStatus audits only inquiry id and from/to", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow({ status: "in_progress" }) }),
    );
    const result = await internals(service).updateVendorInquiryStatus_(
      {
        vendorId: "vnd_1",
        actorId: "m",
        inquiryId: "inq_1",
        status: "completed",
      },
      tx,
    );
    expect(result.inquiry["status"]).toBe("completed");
    expect(result.inquiry["completed_at"]).toEqual(expect.any(Date));
    const audit = service.createAuditEvents.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(audit).toMatchObject({
      action: "inquiry.status_changed",
      payload: { inquiry_id: "inq_1", from: "in_progress", to: "completed" },
    });
    const serialized = JSON.stringify(service.createAuditEvents.mock.calls);
    expect(serialized).not.toContain("buyer@example.ua");
    expect(serialized).not.toContain("Оксана");
    expect(serialized).not.toContain(fakeToken);
  });

  it("buyer token resolution is a uniform 404 for wrong and expired tokens", async () => {
    const wrong = buildService(handlerFor({ row: inquiryRow() }));
    const wrongError = await internals(wrong.service)
      .getBuyerInquiryThread_({ rawToken: "b".repeat(32) }, wrong.tx)
      .catch((error: unknown) => error);

    const expired = buildService(
      handlerFor({ row: inquiryRow({ buyer_token_expires_at: pastDate }) }),
    );
    const expiredError = await internals(expired.service)
      .getBuyerInquiryThread_({ rawToken: fakeToken }, expired.tx)
      .catch((error: unknown) => error);

    for (const error of [wrongError, expiredError]) {
      expect(error).toBeInstanceOf(InquiryChatError);
      expect(error).toMatchObject({
        statusCode: 404,
        code: "inquiry_not_found",
      });
    }
    expect((wrongError as Error).message).toBe((expiredError as Error).message);
  });

  it("getBuyerInquiryThread marks buyer read and returns a leak-free DTO", async () => {
    const { service, tx } = buildService(handlerFor({ row: inquiryRow() }));
    const thread = await internals(service).getBuyerInquiryThread_(
      { rawToken: fakeToken, limit: 999 },
      tx,
    );
    expect(thread).toMatchObject({
      id: "inq_1",
      listing_title: "Чашка",
      vendor_name: "Глина",
      buyer_name: "Оксана",
    });
    expect(thread).not.toHaveProperty("vendor_id");
    expect(thread).not.toHaveProperty("buyer_token_hash");
    expect(service.updateListingInquiries).toHaveBeenCalledWith(
      expect.objectContaining({ buyer_last_read_at: expect.any(Date) }),
      tx,
    );
    const messageQueries = service.createAuditEvents.mock.calls;
    expect(messageQueries).toHaveLength(0);
  });

  it("postBuyerInquiryMessage blocks archived threads", async () => {
    const { service, tx } = buildService(
      handlerFor({
        row: inquiryRow({ status: "archived" }),
        counts: [0, 0],
      }),
    );
    await expect(
      internals(service).postBuyerInquiryMessage_(
        { rawToken: fakeToken, body: "ще повідомлення" },
        tx,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "inquiry_closed" });
    expect(service.createInquiryMessages).not.toHaveBeenCalled();
  });

  it("postBuyerInquiryMessage enforces caps and audits ids only, without body or token", async () => {
    const capped = buildService(
      handlerFor({
        row: inquiryRow(),
        counts: [INQUIRY_MESSAGE_HOURLY_CAP],
      }),
    );
    await expect(
      internals(capped.service).postBuyerInquiryMessage_(
        { rawToken: fakeToken, body: "привіт" },
        capped.tx,
      ),
    ).rejects.toMatchObject({ statusCode: 429 });

    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow(), counts: [0, 0] }),
    );
    const secretBody = "таємний текст повідомлення покупця";
    const result = await internals(service).postBuyerInquiryMessage_(
      { rawToken: fakeToken, body: secretBody },
      tx,
    );
    expect(result["message"]).toMatchObject({
      sender: "buyer",
      body: secretBody,
    });
    const audit = service.createAuditEvents.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(audit).toMatchObject({
      action: "inquiry_message.sent",
      payload: { inquiry_id: "inq_1", message_id: "msg_new" },
    });
    const serialized = JSON.stringify(service.createAuditEvents.mock.calls);
    expect(serialized).not.toContain(secretBody);
    expect(serialized).not.toContain(fakeToken);
    expect(serialized).not.toContain("buyer@example.ua");
  });
});

// --- Route / middleware behaviour ------------------------------------------

const listingRow = {
  id: "lst_1",
  vendor_id: "vnd_1",
  title: "Чашка",
  description: "Глиняна чашка",
  listing_type: "product",
  category_slug: "keramika-i-posud",
  state: "approved",
  synthetic: false,
  price_uah: 500,
};

function routeService(extra: Record<string, unknown> = {}) {
  return {
    listPublicShowcaseCatalogListings: vi.fn(async () => [listingRow]),
    listVendors: vi.fn(async () => [
      { id: "vnd_1", handle: "hlyna", name: "Глина" },
    ]),
    listVendorProfiles: vi.fn(async () => [
      { vendor_id: "vnd_1", summary: "Про нас", location: "Львів" },
    ]),
    listListingMedias: vi.fn(async () => []),
    listModerationDecisions: vi.fn(async () => []),
    createAuditEvents: vi.fn(async () => ({})),
    listVendorMembers: vi.fn(async () => [{ auth_identity_id: "auth_1" }]),
    createPersistedListingInquiry: vi.fn(async () => ({
      inquiry: { id: "inq_1" },
      firstMessage: { id: "msg_1" },
      rawToken: fakeToken,
    })),
    ...extra,
  };
}

function fakeRes() {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
  };
}

describe("inquiry routes and flag behaviour", () => {
  const fetchMock = vi.fn();
  const inquiryBody = {
    name: "Оксана",
    email: "buyer@example.ua",
    message: "Чи можна замовити дві чашки?",
    accepted_privacy: true,
    quote: { variant_index: null, label: null, price_uah: 500 },
  };

  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("ARTISAN_EMAIL_FROM", "noreply@example.ua");
    vi.stubEnv("STOREFRONT_PUBLIC_URL", "https://life-mp.pp.ua");
    vi.stubEnv("STAFF_NOTIFY_EMAIL", "team@example.ua");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => Response.json({ id: "mail" }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function scopeFor(service: Record<string, unknown>) {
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

  function mails() {
    return fetchMock.mock.calls.map(([, init]) => ({
      ...JSON.parse(init.body as string),
      key: (init.headers as Record<string, string>)["Idempotency-Key"],
    }));
  }

  it("flag off preserves the email-only flow without persisting or a thread_url", async () => {
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "false");
    const service = routeService();
    const res = fakeRes();
    await postInquiry(
      {
        body: inquiryBody,
        params: { listing_id: "lst_1" },
        scope: scopeFor(service),
      } as never,
      res as never,
    );
    expect(service.createPersistedListingInquiry).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({ status: "sent" });
    expect(mails().map((mail) => mail.to[0])).toEqual([
      "artisan@example.ua",
      "team@example.ua",
    ]);
  });

  it("flag on persists, emails artisan and the email-channel buyer, returns thread_url", async () => {
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "true");
    const service = routeService();
    const res = fakeRes();
    await postInquiry(
      {
        body: inquiryBody,
        params: { listing_id: "lst_1" },
        scope: scopeFor(service),
      } as never,
      res as never,
    );
    expect(service.createPersistedListingInquiry).toHaveBeenCalledWith(
      expect.objectContaining({
        listingId: "lst_1",
        vendorId: "vnd_1",
        buyerContactChannel: "email",
        buyerContactValue: "buyer@example.ua",
      }),
    );
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({
      status: "sent",
      thread_url: `/inquiry#t=${fakeToken}`,
    });
    const sent = mails();
    expect(sent.map((mail) => mail.to[0])).toEqual([
      "artisan@example.ua",
      "buyer@example.ua",
    ]);
    // Artisan keeps contact + message + cabinet note, but no buyer token.
    expect(sent[0].text).toContain("buyer@example.ua");
    expect(sent[0].text).toContain(inquiryBody.message);
    expect(sent[0].text).toContain("Ви можете відповісти в кабінеті майстра");
    expect(sent[0].text).toContain(
      "https://life-mp.pp.ua/artisan/cabinet#inquiries",
    );
    expect(JSON.stringify(sent[0])).not.toContain(fakeToken);
    // Buyer gets the saved-dialogue link with the token in the fragment.
    expect(sent[1].text).toContain(`/inquiry#t=${fakeToken}`);
  });

  it("flag on with a telegram contact sends no buyer email", async () => {
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "true");
    const service = routeService();
    const res = fakeRes();
    await postInquiry(
      {
        body: {
          name: "Оксана",
          message: inquiryBody.message,
          accepted_privacy: true,
          quote: inquiryBody.quote,
          reply_contact: { channel: "telegram", value: "@buyer_name" },
        },
        params: { listing_id: "lst_1" },
        scope: scopeFor(service),
      } as never,
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(202);
    expect(mails().map((mail) => mail.to[0])).toEqual(["artisan@example.ua"]);
    expect(mails()[0].text).toContain("buyer_name");
  });

  it("exchange route returns the thread and maps InquiryChatError uniformly", async () => {
    const okService = routeService({
      getBuyerInquiryThread: vi.fn(async () => ({ id: "inq_1" })),
    });
    const okRes = fakeRes();
    await postExchange(
      {
        body: { token: fakeToken },
        scope: scopeFor(okService),
      } as never,
      okRes as never,
    );
    expect(okRes.status).toHaveBeenCalledWith(200);
    expect(okRes.json).toHaveBeenCalledWith({ thread: { id: "inq_1" } });

    const missingService = routeService({
      getBuyerInquiryThread: vi.fn(async () => {
        throw new InquiryChatError(
          404,
          "inquiry_not_found",
          "Звернення не знайдено.",
        );
      }),
    });
    const missingRes = fakeRes();
    await postExchange(
      {
        body: { token: "b".repeat(32) },
        scope: scopeFor(missingService),
      } as never,
      missingRes as never,
    );
    expect(missingRes.status).toHaveBeenCalledWith(404);
    expect(missingRes.json).toHaveBeenCalledWith(
      expect.objectContaining({ type: "inquiry_not_found" }),
    );
  });

  it("buyer thread GET without the header token is a uniform 404", async () => {
    const service = routeService({
      getBuyerInquiryThread: vi.fn(async () => ({ id: "inq_1" })),
    });
    const res = fakeRes();
    await getBuyerThreadRoute(
      { headers: {}, query: {}, scope: scopeFor(service) } as never,
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(service.getBuyerInquiryThread).not.toHaveBeenCalled();
  });

  it("public inquiry middleware gates on the flag with 404 when disabled", () => {
    const route = (
      middlewares as unknown as {
        routes: { matcher: string; middlewares: unknown[] }[];
      }
    ).routes.find(({ matcher }) => matcher === "/public/inquiry/*");
    expect(route).toBeDefined();
    const guard = route?.middlewares[0] as (...args: unknown[]) => void;

    vi.stubEnv("INQUIRY_CHAT_ENABLED", "false");
    const offRes = fakeRes();
    const offNext = vi.fn();
    guard({}, offRes, offNext);
    expect(offRes.status).toHaveBeenCalledWith(404);
    expect(offNext).not.toHaveBeenCalled();

    vi.stubEnv("INQUIRY_CHAT_ENABLED", "true");
    const onRes = fakeRes();
    const onNext = vi.fn();
    guard({}, onRes, onNext);
    expect(onNext).toHaveBeenCalled();
  });
});
