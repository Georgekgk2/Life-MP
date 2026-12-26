import { createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticate } from "@medusajs/medusa";
import middlewares, {
  isCustomerInquiriesRoute,
  syntheticCustomerRoute,
} from "../src/api/middlewares.js";
import { POST as postInquiry } from "../src/api/public/showcase/listings/[listing_id]/inquiries/route.js";
import { GET as listCustomerInquiriesRoute } from "../src/api/store/customer/inquiries/route.js";
import { GET as getCustomerInquiryRoute } from "../src/api/store/customer/inquiries/[id]/route.js";
import { POST as postCustomerInquiryMessageRoute } from "../src/api/store/customer/inquiries/[id]/messages/route.js";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";
import {
  decodeBuyerInquiryCursor,
  hashBuyerThreadToken,
  InquiryChatError,
  toBuyerInquirySummary,
} from "../src/modules/marketplace/inquiry-chat.js";
import MarketplaceModuleService from "../src/modules/marketplace/service.js";

const fakeToken = "a".repeat(32);
const JWT_SECRET = "customer-inquiries-test-secret";

function inquiryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "inq_1",
    listing_id: "lst_1",
    vendor_id: "vnd_1",
    customer_id: "cus_1",
    buyer_name: "Оксана",
    buyer_contact_channel: "email",
    buyer_contact_value: "buyer@example.ua",
    quote_variant_index: 0,
    quote_label: "Мала",
    quote_price_uah: 300,
    buyer_token_hash: hashBuyerThreadToken(fakeToken),
    buyer_token_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
    status: "in_progress",
    completed_at: null,
    last_message_at: new Date("2026-12-14T10:00:00.000Z"),
    vendor_last_read_at: null,
    buyer_last_read_at: new Date("2026-12-14T09:30:00.000Z"),
    created_at: new Date("2026-12-14T09:00:00.000Z"),
    deleted_at: null,
    ...overrides,
  };
}

const listingInfo = {
  listing_title: "Чашка",
  listing_type: "product",
  listing_state: "approved",
  listing_deleted_at: null,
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
  listRows?: Record<string, unknown>[];
  createdMessage?: Record<string, unknown> | null;
  listingDeleted?: boolean;
}): ManagerHandler {
  const counts = [...(options.counts ?? [])];
  return (query, params) => {
    if (query.includes('COUNT(*)::int AS "count"')) {
      return [{ count: counts.shift() ?? 0 }];
    }
    // Customer list query (latest-body subquery selects this marker).
    if (query.includes('"latest_message_body"')) {
      return options.listRows ?? [];
    }
    // Customer-scoped single-row fetch: params are [inquiryId, customerId].
    if (query.includes('"customer_id" = ?')) {
      const row = options.row ?? null;
      if (!row) return [];
      return row["customer_id"] === params[1] && row["id"] === params[0]
        ? [row]
        : [];
    }
    if (query.includes('"buyer_token_hash"')) {
      const row = options.row ?? null;
      if (!row) return [];
      return row["buyer_token_hash"] === params[0] ? [row] : [];
    }
    if (query.includes('FROM "catalog_listing"')) {
      const hidesDeleted = query.includes('listing."deleted_at" IS NULL');
      if (options.listingDeleted && hidesDeleted) return [];
      return [
        {
          ...listingInfo,
          ...(options.listingDeleted
            ? { listing_state: "archived", listing_deleted_at: new Date(0) }
            : {}),
        },
      ];
    }
    // Reload-by-id after create (serializeCreatedInquiryMessage): only the
    // persisted created row matches; absence exercises the fallback path.
    if (
      query.includes('FROM "inquiry_message"') &&
      query.includes('"id" = ?')
    ) {
      const created = options.createdMessage ?? null;
      return created && created["id"] === params[0] ? [created] : [];
    }
    if (query.includes('FROM "inquiry_message"')) {
      return messages;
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
  listCustomerInquiries: (
    input: object,
    context: object,
  ) => Promise<{
    inquiries: Record<string, unknown>[];
    next_cursor: string | null;
  }>;
  getBuyerInquiryThread_: (
    input: object,
    context: object,
  ) => Promise<Record<string, unknown>>;
  getCustomerInquiryThread_: (
    input: object,
    context: object,
  ) => Promise<Record<string, unknown>>;
  postCustomerInquiryMessage_: (
    input: object,
    context: object,
  ) => Promise<Record<string, unknown>>;
  postBuyerInquiryMessage_: (
    input: object,
    context: object,
  ) => Promise<Record<string, unknown>>;
  postVendorInquiryMessage_: (
    input: object,
    context: object,
  ) => Promise<Record<string, unknown>>;
};

const internals = (service: unknown) =>
  service as unknown as InquiryServiceInternals;

const createInput = {
  listingId: "lst_1",
  vendorId: "vnd_1",
  buyerName: "Оксана",
  buyerContactChannel: "email",
  buyerContactValue: "buyer@example.ua",
  message: "Чи є чашка?",
};

describe("customer inquiry service: creation stamping", () => {
  it("stamps customer_id when a customer actor is supplied", async () => {
    const { service, tx } = buildService(handlerFor({}));
    await internals(service).createPersistedListingInquiry_(
      { ...createInput, customerId: "cus_1" },
      tx,
    );
    const created = service.createListingInquiries.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(created["customer_id"]).toBe("cus_1");
    const audit = service.createAuditEvents.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(audit).toMatchObject({
      actor_id: "cus_1",
      actor_type: "customer",
      action: "listing_inquiry.sent",
    });
  });

  it("defaults customer_id to NULL for anonymous creation", async () => {
    const { service, tx } = buildService(handlerFor({}));
    await internals(service).createPersistedListingInquiry_(createInput, tx);
    const created = service.createListingInquiries.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(created["customer_id"]).toBeNull();
    const audit = service.createAuditEvents.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(audit).toMatchObject({
      actor_id: "public",
      actor_type: "public_visitor",
    });
  });
});

describe("customer inquiry service: list/detail/post scoping", () => {
  it("lists only the actor's threads with buyer-safe summaries and a cursor", async () => {
    const longBody = "Д".repeat(200);
    const listRows = [
      {
        ...inquiryRow({ id: "inq_2" }),
        ...listingInfo,
        latest_message_body: longBody,
        unread_count: 3,
      },
      {
        ...inquiryRow({
          id: "inq_1",
          last_message_at: new Date("2026-12-14T09:00:00.000Z"),
        }),
        ...listingInfo,
        latest_message_body: "Так, є.",
        unread_count: 0,
      },
    ];
    const { service, manager, tx } = buildService(handlerFor({ listRows }));
    const result = await internals(service).listCustomerInquiries(
      { customerId: "cus_1", limit: 1 },
      tx,
    );
    // Scoped by the actor id server-side, never by client input.
    const listCall = manager.execute.mock.calls.find(([q]) =>
      String(q).includes('"latest_message_body"'),
    );
    expect(listCall?.[1]?.[0]).toBe("cus_1");
    expect(String(listCall?.[0])).toContain('"customer_id" = ?');
    expect(String(listCall?.[0])).toContain('"deleted_at" IS NULL');
    expect(result.inquiries).toHaveLength(1);
    const summary = result.inquiries[0]!;
    expect(summary["id"]).toBe("inq_2");
    expect(summary["listing_title"]).toBe("Чашка");
    expect(summary["vendor_name"]).toBe("Глина");
    expect(summary["latest_message_preview"]).toHaveLength(120);
    expect(summary["unread_count"]).toBe(3);
    expect(result.next_cursor).not.toBeNull();
    expect(decodeBuyerInquiryCursor(result.next_cursor!)).toMatchObject({
      id: "inq_2",
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("buyer@example.ua");
    expect(serialized).not.toContain(hashBuyerThreadToken(fakeToken));
    expect(serialized).not.toContain("buyer_token_hash");
    expect(serialized).not.toContain("customer_id");
  });

  it("rejects an undecodable list cursor", async () => {
    const { service, tx } = buildService(handlerFor({}));
    await expect(
      internals(service).listCustomerInquiries(
        { customerId: "cus_1", cursor: "not-a-cursor" },
        tx,
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "invalid_cursor" });
  });

  it("detail for another customer's thread is a uniform 404", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow({ customer_id: "cus_other" }) }),
    );
    await expect(
      internals(service).getCustomerInquiryThread_(
        { customerId: "cus_1", inquiryId: "inq_1" },
        tx,
      ),
    ).rejects.toMatchObject({ statusCode: 404, code: "inquiry_not_found" });
    expect(service.updateListingInquiries).not.toHaveBeenCalled();
  });

  it.each([
    ["approved", "Погоджена A", null, null, "Погоджена A", "product"],
    [
      "draft",
      "Чернетка B",
      { title: "Погоджена A", listing_type: "product", media: [] },
      null,
      "Погоджена A",
      "product",
    ],
    [
      "changes_requested",
      "Чернетка B",
      { title: "Погоджена A", listing_type: "product", media: [] },
      null,
      "Погоджена A",
      "product",
    ],
    ["draft", "Чернетка B", { title: "Чернетка B" }, null, null, null],
    ["rejected", "Відхилена B", null, null, null, null],
    ["archived", "Чернетка B", null, "2026-12-14T11:00:00Z", null, null],
    [
      "approved",
      "Погоджена C",
      { title: "Погоджена A", listing_type: "product", media: [] },
      null,
      "Погоджена C",
      "service",
    ],
  ] as const)(
    "returns only a buyer-safe title and type in state %s (%s)",
    async (state, title, snapshot, deletedAt, safeTitle, safeType) => {
      const db = new DatabaseSync(":memory:");
      try {
        db.exec(`
        CREATE TABLE catalog_listing (id TEXT PRIMARY KEY, vendor_id TEXT, title TEXT,
          listing_type TEXT, state TEXT, approved_snapshot TEXT, deleted_at TEXT);
        CREATE TABLE vendor (id TEXT PRIMARY KEY, name TEXT);
        CREATE TABLE listing_inquiry (id TEXT PRIMARY KEY, listing_id TEXT,
          vendor_id TEXT, customer_id TEXT, last_message_at TEXT,
          buyer_last_read_at TEXT, deleted_at TEXT, listing_title TEXT);
        CREATE TABLE inquiry_message (inquiry_id TEXT, sender TEXT, body TEXT,
          created_at TEXT, deleted_at TEXT);
        INSERT INTO vendor VALUES ('vnd_1', 'Глина');
        INSERT INTO listing_inquiry VALUES ('inq_1', 'lst_1', 'vnd_1', 'cus_1',
          '2026-12-14T10:00:00Z', NULL, NULL, 'Застаріла чернетка');
      `);
        db.prepare(
          "INSERT INTO catalog_listing VALUES ('lst_1', 'vnd_1', ?, ?, ?, ?, ?)",
        ).run(
          title,
          title === "Погоджена A" ? "product" : "service",
          state,
          snapshot ? JSON.stringify(snapshot) : null,
          deletedAt,
        );

        const original = handlerFor({
          row: inquiryRow({ listing_title: "Застаріла чернетка" }),
        });
        const { service, tx } = buildService((query, params) => {
          if (
            query.includes('"latest_message_body"') ||
            query.includes('FROM "catalog_listing"')
          ) {
            // The ordinary SELECTs also run in SQLite once the PostgreSQL cast
            // on the unread count is removed. The transactional writes are faked.
            return db
              .prepare(query.replace("COUNT(*)::int", "COUNT(*)"))
              .all(...(params as (string | number)[]));
          }
          return original(query, params);
        });
        const buyer = internals(service);
        const list = await buyer.listCustomerInquiries(
          { customerId: "cus_1", limit: 10 },
          tx,
        );
        const detail = await buyer.getCustomerInquiryThread_(
          { customerId: "cus_1", inquiryId: "inq_1" },
          tx,
        );
        const guest = await buyer.getBuyerInquiryThread_(
          { rawToken: fakeToken },
          tx,
        );
        expect({
          list: list.inquiries[0],
          detail,
          guest,
        }).toMatchObject({
          list: { listing_title: safeTitle, vendor_name: "Глина" },
          detail: {
            listing_title: safeTitle,
            listing_type: safeType,
            vendor_name: "Глина",
          },
          guest: {
            listing_title: safeTitle,
            listing_type: safeType,
            vendor_name: "Глина",
          },
        });
      } finally {
        db.close();
      }
    },
  );

  it("detail for a NULL-customer (anonymous) thread is a uniform 404", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow({ customer_id: null }) }),
    );
    await expect(
      internals(service).getCustomerInquiryThread_(
        { customerId: "cus_1", inquiryId: "inq_1" },
        tx,
      ),
    ).rejects.toMatchObject({ statusCode: 404, code: "inquiry_not_found" });
  });

  it("keeps the artisan name and hides the title after the listing is deleted", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow(), listingDeleted: true }),
    );
    const names = { listing_title: null, vendor_name: "Глина" };
    expect(
      await internals(service).getCustomerInquiryThread_(
        { customerId: "cus_1", inquiryId: "inq_1" },
        tx,
      ),
    ).toMatchObject(names);
    expect(
      await internals(service).getBuyerInquiryThread_(
        { rawToken: fakeToken },
        tx,
      ),
    ).toMatchObject(names);
  });

  it("own detail stamps buyer_last_read_at and leaks no secrets", async () => {
    const { service, tx } = buildService(handlerFor({ row: inquiryRow() }));
    const thread = await internals(service).getCustomerInquiryThread_(
      { customerId: "cus_1", inquiryId: "inq_1" },
      tx,
    );
    expect(thread).toMatchObject({
      id: "inq_1",
      listing_title: "Чашка",
      vendor_name: "Глина",
    });
    expect(thread["messages"]).toHaveLength(2);
    expect(service.updateListingInquiries).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "inq_1",
        buyer_last_read_at: expect.any(Date),
      }),
      tx,
    );
    const serialized = JSON.stringify(thread);
    expect(serialized).not.toContain(hashBuyerThreadToken(fakeToken));
    expect(serialized).not.toContain("buyer@example.ua");
    expect(serialized).not.toContain("cus_1");
  });

  it("posting to another customer's thread is a uniform 404", async () => {
    const { service, tx } = buildService(
      handlerFor({
        row: inquiryRow({ customer_id: "cus_other" }),
        counts: [0, 0],
      }),
    );
    await expect(
      internals(service).postCustomerInquiryMessage_(
        { customerId: "cus_1", inquiryId: "inq_1", body: "Привіт" },
        tx,
      ),
    ).rejects.toMatchObject({ statusCode: 404, code: "inquiry_not_found" });
    expect(service.createInquiryMessages).not.toHaveBeenCalled();
  });

  it("posting to an archived own thread is 409 inquiry_closed", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow({ status: "archived" }), counts: [0, 0] }),
    );
    await expect(
      internals(service).postCustomerInquiryMessage_(
        { customerId: "cus_1", inquiryId: "inq_1", body: "Привіт" },
        tx,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "inquiry_closed" });
  });

  it("JWT path enforces the same per-thread caps as the token path", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow(), counts: [20] }),
    );
    await expect(
      internals(service).postCustomerInquiryMessage_(
        { customerId: "cus_1", inquiryId: "inq_1", body: "Привіт" },
        tx,
      ),
    ).rejects.toMatchObject({ statusCode: 429, code: "rate_limited" });
  });

  it("own post succeeds, stamps read state, and audits as the customer", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow(), counts: [0, 0] }),
    );
    const result = await internals(service).postCustomerInquiryMessage_(
      { customerId: "cus_1", inquiryId: "inq_1", body: "  Дякую!  " },
      tx,
    );
    expect(result["message"]).toMatchObject({
      sender: "buyer",
      body: "Дякую!",
    });
    const audit = service.createAuditEvents.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(audit).toMatchObject({
      actor_id: "cus_1",
      actor_type: "customer",
      action: "inquiry_message.sent",
      payload: { inquiry_id: "inq_1", message_id: "msg_new" },
    });
    expect(JSON.stringify(service.createAuditEvents.mock.calls)).not.toContain(
      "Дякую!",
    );
  });

  it("cabinet post returns the persisted created_at when the create return lacks timestamps", async () => {
    const persistedAt = new Date("2026-12-14T11:00:00.000Z");
    const { service, manager, tx } = buildService(
      handlerFor({
        row: inquiryRow(),
        counts: [0, 0],
        createdMessage: {
          id: "msg_new",
          inquiry_id: "inq_1",
          sender: "buyer",
          body: "Дякую!",
          created_at: persistedAt,
        },
      }),
    );
    // Faithful to production MedusaService creates: no DB timestamps on the
    // returned object (created_at would serialize as null without reload).
    service.createInquiryMessages = vi.fn(
      async (data: Record<string, unknown>) => ({ id: "msg_new", ...data }),
    );
    const result = await internals(service).postCustomerInquiryMessage_(
      { customerId: "cus_1", inquiryId: "inq_1", body: "Дякую!" },
      tx,
    );
    const message = result["message"] as Record<string, unknown>;
    expect(message["created_at"]).toEqual(persistedAt);
    expect(JSON.stringify(message)).toContain("2026-12-14T11:00:00.000Z");
    expect(
      manager.execute.mock.calls.some(
        ([q, p]) =>
          String(q).includes('FROM "inquiry_message"') &&
          String(q).includes('"id" = ?') &&
          p?.[0] === "msg_new",
      ),
    ).toBe(true);
  });

  it("token post returns the persisted created_at when the create return lacks timestamps", async () => {
    const persistedAt = new Date("2026-12-14T11:00:00.000Z");
    const { service, tx } = buildService(
      handlerFor({
        row: inquiryRow(),
        counts: [0, 0],
        createdMessage: {
          id: "msg_new",
          inquiry_id: "inq_1",
          sender: "buyer",
          body: "Токенне повідомлення",
          created_at: persistedAt,
        },
      }),
    );
    service.createInquiryMessages = vi.fn(
      async (data: Record<string, unknown>) => ({ id: "msg_new", ...data }),
    );
    const result = await internals(service).postBuyerInquiryMessage_(
      { rawToken: fakeToken, body: "Токенне повідомлення" },
      tx,
    );
    const message = result["message"] as Record<string, unknown>;
    expect(message["created_at"]).toEqual(persistedAt);
    expect(JSON.stringify(message)).toContain("2026-12-14T11:00:00.000Z");
  });

  it("vendor post returns the persisted created_at when the create return lacks timestamps", async () => {
    const persistedAt = new Date("2026-12-14T11:00:00.000Z");
    const { service, tx } = buildService(
      handlerFor({
        row: inquiryRow(),
        counts: [0, 0],
        createdMessage: {
          id: "msg_new",
          inquiry_id: "inq_1",
          sender: "vendor",
          body: "Так, чашка є в наявності.",
          created_at: persistedAt,
        },
      }),
    );
    service.createInquiryMessages = vi.fn(
      async (data: Record<string, unknown>) => ({ id: "msg_new", ...data }),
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
    const message = result["message"] as Record<string, unknown>;
    expect(message["created_at"]).toEqual(persistedAt);
    expect(JSON.stringify(message)).toContain("2026-12-14T11:00:00.000Z");
  });

  it("token path still audits as public_visitor through the shared core", async () => {
    const { service, tx } = buildService(
      handlerFor({ row: inquiryRow(), counts: [0, 0] }),
    );
    await internals(service).postBuyerInquiryMessage_(
      { rawToken: fakeToken, body: "Токенне повідомлення" },
      tx,
    );
    const audit = service.createAuditEvents.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(audit).toMatchObject({
      actor_id: "public",
      actor_type: "public_visitor",
      action: "inquiry_message.sent",
    });
  });
});

describe("toBuyerInquirySummary", () => {
  it("never echoes contact value, token hash, vendor_id, or customer_id", () => {
    const summary = toBuyerInquirySummary(
      inquiryRow(),
      "Чашка",
      "Глина",
      "x".repeat(200),
      1,
    );
    expect(summary["latest_message_preview"]).toHaveLength(120);
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("buyer@example.ua");
    expect(serialized).not.toContain("cus_1");
    expect(serialized).not.toContain(hashBuyerThreadToken(fakeToken));
    expect(Object.keys(summary)).not.toContain("vendor_id");
    expect(Object.keys(summary)).not.toContain("buyer_contact_value");
  });
});

// --- Routes ------------------------------------------------------------------

function fakeRes() {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
  };
}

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

const inquiryBody = {
  name: "Оксана",
  email: "buyer@example.ua",
  message: "Чи можна замовити дві чашки?",
  accepted_privacy: true,
  quote: { variant_index: null, label: null, price_uah: 500 },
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
    listCustomerInquiries: vi.fn(async () => ({
      inquiries: [{ id: "inq_1" }],
      next_cursor: null,
    })),
    getCustomerInquiryThread: vi.fn(async () => ({ id: "inq_1" })),
    postCustomerInquiryMessage: vi.fn(async () => ({
      message: { id: "msg_9", sender: "buyer", body: "Привіт" },
      inquiry: { id: "inq_1", vendor_id: "vnd_1" },
      status: "in_progress",
      thread_status: "in_progress",
    })),
    ...extra,
  };
}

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

function hs256Jwt(payload: Record<string, unknown>, secret: string): string {
  const enc = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const data = `${enc({ alg: "HS256", typ: "JWT" })}.${enc(payload)}`;
  const signature = createHmac("sha256", secret)
    .update(data)
    .digest("base64url");
  return `${data}.${signature}`;
}

function authScope(secret: string) {
  return {
    resolve: () => ({
      projectConfig: { http: { jwtSecret: secret } },
    }),
  };
}

describe("optional customer auth at inquiry creation", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "true");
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

  it("valid customer JWT stamps customer_id and still returns thread_url", async () => {
    const service = routeService();
    const res = fakeRes();
    await postInquiry(
      {
        body: inquiryBody,
        params: { listing_id: "lst_1" },
        auth_context: {
          actor_id: "cus_1",
          actor_type: "customer",
          auth_identity_id: "auth_cus_1",
        },
        scope: scopeFor(service),
      } as never,
      res as never,
    );
    expect(service.createPersistedListingInquiry).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: "cus_1" }),
    );
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({
      status: "sent",
      thread_url: `/inquiry#t=${fakeToken}`,
    });
  });

  it("no auth context proceeds anonymous with NULL customer_id", async () => {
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
      expect.objectContaining({ customerId: null }),
    );
    expect(res.status).toHaveBeenCalledWith(202);
  });

  it("invalid Bearer token never 401s: authenticate(allowUnauthenticated) passes through actorless", async () => {
    // Real Medusa 2.18 authenticate middleware, exactly as wired on the
    // showcase matcher: a garbage token must call next() with no
    // auth_context (and must not write a 401), so creation stays anonymous.
    const middleware = authenticate("customer", ["session", "bearer"], {
      allowUnauthenticated: true,
    });
    const req = {
      headers: { authorization: "Bearer not-a-real-token" },
      session: undefined,
      scope: authScope(JWT_SECRET),
    } as never;
    const res = fakeRes();
    const next = vi.fn();
    await middleware(req, res as never, next as never);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
    expect(
      (req as unknown as { auth_context?: unknown }).auth_context,
    ).toBeUndefined();

    // End-to-end at the route: that actorless request still creates (202)
    // with a NULL customer_id and a thread_url.
    const service = routeService();
    const routeRes = fakeRes();
    await postInquiry(
      {
        body: inquiryBody,
        params: { listing_id: "lst_1" },
        headers: { authorization: "Bearer not-a-real-token" },
        scope: scopeFor(service),
      } as never,
      routeRes as never,
    );
    expect(service.createPersistedListingInquiry).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: null }),
    );
    expect(routeRes.status).toHaveBeenCalledWith(202);
    expect(routeRes.json).toHaveBeenCalledWith({
      status: "sent",
      thread_url: `/inquiry#t=${fakeToken}`,
    });
  });

  it("valid customer Bearer JWT populates auth_context through the same middleware", async () => {
    const token = hs256Jwt(
      {
        actor_id: "cus_1",
        actor_type: "customer",
        auth_identity_id: "auth_cus_1",
      },
      JWT_SECRET,
    );
    const middleware = authenticate("customer", ["session", "bearer"], {
      allowUnauthenticated: true,
    });
    const req = {
      headers: { authorization: `Bearer ${token}` },
      session: undefined,
      scope: authScope(JWT_SECRET),
    } as never;
    const next = vi.fn();
    await middleware(req, fakeRes() as never, next as never);
    expect(next).toHaveBeenCalledTimes(1);
    expect(
      (req as unknown as { auth_context?: { actor_id?: string } }).auth_context
        ?.actor_id,
    ).toBe("cus_1");
  });

  it("showcase matcher wires the optional authenticate between guard and rate limiter", () => {
    const route = (
      middlewares as unknown as {
        routes: { matcher: string; middlewares: unknown[] }[];
      }
    ).routes.find(({ matcher }) => matcher === "/public/showcase/*");
    expect(route).toBeDefined();
    expect(route?.middlewares).toHaveLength(3);
  });
});

describe("customer inquiry routes", () => {
  beforeEach(() => {
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "true");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const authContext = {
    actor_id: "cus_1",
    actor_type: "customer",
    auth_identity_id: "auth_cus_1",
  };

  it("list returns the scoped writer shape and ignores any spoofed customer param", async () => {
    const service = routeService();
    const res = fakeRes();
    await listCustomerInquiriesRoute(
      {
        auth_context: authContext,
        query: { customer_id: "cus_other", limit: "10" },
        scope: scopeFor(service),
      } as never,
      res as never,
    );
    expect(service.listCustomerInquiries).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: "cus_1", limit: 10 }),
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      inquiries: [{ id: "inq_1" }],
      next_cursor: null,
    });
  });

  it("list without auth is unauthorized (401 via MedusaError)", async () => {
    const service = routeService();
    await expect(
      listCustomerInquiriesRoute(
        { query: {}, scope: scopeFor(service) } as never,
        fakeRes() as never,
      ),
    ).rejects.toMatchObject({ type: "unauthorized" });
    expect(service.listCustomerInquiries).not.toHaveBeenCalled();
  });

  it("list with the flag off is 404 and never queries", async () => {
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "false");
    const service = routeService();
    const res = fakeRes();
    await listCustomerInquiriesRoute(
      {
        auth_context: authContext,
        query: {},
        scope: scopeFor(service),
      } as never,
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(service.listCustomerInquiries).not.toHaveBeenCalled();
  });

  it("detail cross-customer surfaces the uniform 404", async () => {
    const service = routeService({
      getCustomerInquiryThread: vi.fn(async () => {
        throw new InquiryChatError(
          404,
          "inquiry_not_found",
          "Звернення не знайдено.",
        );
      }),
    });
    const res = fakeRes();
    await getCustomerInquiryRoute(
      {
        auth_context: authContext,
        params: { id: "inq_other" },
        query: {},
        scope: scopeFor(service),
      } as never,
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ type: "inquiry_not_found" }),
    );
  });

  it("post to archived thread surfaces 409 inquiry_closed", async () => {
    const service = routeService({
      postCustomerInquiryMessage: vi.fn(async () => {
        throw new InquiryChatError(409, "inquiry_closed", "Звернення закрито.");
      }),
    });
    const res = fakeRes();
    await postCustomerInquiryMessageRoute(
      {
        auth_context: authContext,
        params: { id: "inq_1" },
        body: { body: "Привіт" },
        scope: scopeFor(service),
      } as never,
      res as never,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ type: "inquiry_closed" }),
    );
  });

  it("post ok returns 201 with the sanitized message", async () => {
    const service = routeService();
    const res = fakeRes();
    await postCustomerInquiryMessageRoute(
      {
        auth_context: authContext,
        params: { id: "inq_1" },
        body: { body: "  Привіт  " },
        scope: scopeFor(service),
      } as never,
      res as never,
    );
    expect(service.postCustomerInquiryMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: "cus_1",
        inquiryId: "inq_1",
        body: "Привіт",
      }),
    );
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("post without auth is unauthorized", async () => {
    const service = routeService();
    await expect(
      postCustomerInquiryMessageRoute(
        {
          params: { id: "inq_1" },
          body: { body: "Привіт" },
          scope: scopeFor(service),
        } as never,
        fakeRes() as never,
      ),
    ).rejects.toMatchObject({ type: "unauthorized" });
    expect(service.postCustomerInquiryMessage).not.toHaveBeenCalled();
  });
});

// --- Middleware predicates / production behaviour ----------------------------

describe("isCustomerInquiriesRoute", () => {
  it.each([
    ["GET", "/store/customer/inquiries", true],
    ["GET", "/store/customer/inquiries/", true],
    ["GET", "/store/customer/inquiries/inq_1", true],
    ["GET", "/store/customer/inquiries/inq_1?limit=5", true],
    ["POST", "/store/customer/inquiries/inq_1/messages", true],
    ["DELETE", "/store/customer/inquiries/inq_1", false],
    ["POST", "/store/customer/inquiries", false],
    ["POST", "/store/customer/inquiries/inq_1", false],
    ["GET", "/store/customer/inquiries/inq_1/messages", false],
    ["DELETE", "/store/customer/inquiries/inq_1/messages", false],
    ["GET", "/store/customer/inquiriesXYZ", false],
    ["GET", "/store/customer/inquiries/%2e%2e/orders", false],
    ["GET", "/store/customer/orders", false],
  ])("%s %s -> %s", (method, path, expected) => {
    expect(isCustomerInquiriesRoute({ method, originalUrl: path })).toBe(
      expected,
    );
  });
});

describe("customer inquiries middleware in production", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function routeFor(matcher: string) {
    return (
      middlewares as unknown as {
        routes: {
          matcher: string;
          methods?: string[];
          middlewares: ((...args: never[]) => unknown)[];
        }[];
      }
    ).routes.find((route) => route.matcher === matcher);
  }

  it("production + closed-beta: /store/customer/* local gate skips inquiries and answers the designed 503 for synthetic orders", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ARTISAN_CABINET_MODE", "closed-beta");
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "true");
    const route = routeFor("/store/customer/*");
    expect(route).toBeDefined();
    const localGate = route?.middlewares[1] as (...args: never[]) => unknown;

    const next = vi.fn();
    localGate(
      {
        method: "GET",
        originalUrl: "/store/customer/inquiries",
      } as never,
      fakeRes() as never,
      next as never,
    );
    expect(next).toHaveBeenCalledTimes(1);

    const res = fakeRes();
    const ordersNext = vi.fn();
    expect(() =>
      localGate(
        {
          method: "GET",
          originalUrl: "/store/customer/orders",
        } as never,
        res as never,
        ordersNext as never,
      ),
    ).not.toThrow();
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({
      type: "capability_unavailable",
      message: "Історія замовлень недоступна в цьому режимі.",
    });
    expect(ordersNext).not.toHaveBeenCalled();
  });

  it("production: inquiries flag off 404s at the /store/customer/* gate too", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("INQUIRY_CHAT_ENABLED", "false");
    const route = routeFor("/store/customer/*");
    const localGate = route?.middlewares[1] as (...args: never[]) => unknown;
    const res = fakeRes();
    const next = vi.fn();
    localGate(
      {
        method: "POST",
        originalUrl: "/store/customer/inquiries/inq_1/messages",
      } as never,
      res as never,
      next as never,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
  });
});

describe("syntheticCustomerRoute", () => {
  it.each([
    ["GET", "/store/customer/orders", "orders_list"],
    ["GET", "/store/customer/orders/", "orders_list"],
    ["GET", "/store/customer/orders?limit=5", "orders_list"],
    ["POST", "/store/customer/orders", "orders_create"],
    ["GET", "/store/customer/orders/SYN-1", "order_detail"],
    ["POST", "/store/customer/order-lines/line_1/review", "order_line_review"],
    ["DELETE", "/store/customer/orders", null],
    ["PUT", "/store/customer/orders/SYN-1", null],
    ["POST", "/store/customer/orders/SYN-1", null],
    ["GET", "/store/customer/order-lines/line_1/review", null],
    ["POST", "/store/customer/order-lines/line_1", null],
    ["GET", "/store/customer/orders/SYN-1/extra", null],
    ["GET", "/store/customer/inquiries", null],
    ["GET", "/store/customer/ordersXYZ", null],
    ["GET", "/store/customer/orders/%2e%2e/x", null],
  ])("%s %s -> %s", (method, path, expected) => {
    expect(syntheticCustomerRoute({ method, originalUrl: path })).toBe(
      expected,
    );
  });
});

describe("synthetic orders middleware gate in production", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function routeFor(matcher: string) {
    return (
      middlewares as unknown as {
        routes: {
          matcher: string;
          methods?: string[];
          middlewares: ((...args: never[]) => unknown)[];
        }[];
      }
    ).routes.find((route) => route.matcher === matcher);
  }

  function localGate() {
    const route = routeFor("/store/customer/*");
    expect(route).toBeDefined();
    return route?.middlewares[1] as (...args: never[]) => unknown;
  }

  it.each([
    [
      "GET",
      "/store/customer/orders",
      "Історія замовлень недоступна в цьому режимі.",
    ],
    [
      "POST",
      "/store/customer/orders",
      "Створення замовлень недоступне в цьому режимі.",
    ],
    [
      "GET",
      "/store/customer/orders/SYN-1",
      "Деталі замовлення недоступні в цьому режимі.",
    ],
    [
      "POST",
      "/store/customer/order-lines/line_1/review",
      "Надсилання відгуків недоступне в цьому режимі.",
    ],
  ])(
    "production (flags on): %s %s answers 503 capability_unavailable before the local-mode assert",
    (method, path, message) => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ALLOW_SYNTHETIC_ORDERS", "true");
      vi.stubEnv("ALLOW_SYNTHETIC_REVIEWS", "true");
      const res = fakeRes();
      const next = vi.fn();
      expect(() =>
        localGate()(
          { method, originalUrl: path } as never,
          res as never,
          next as never,
        ),
      ).not.toThrow();
      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith({
        type: "capability_unavailable",
        message,
      });
      expect(next).not.toHaveBeenCalled();
    },
  );

  it("production: non-synthetic /store/customer/* routes still hit the local-mode assert", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_SYNTHETIC_ORDERS", "true");
    vi.stubEnv("ALLOW_SYNTHETIC_REVIEWS", "true");
    expect(() =>
      localGate()(
        {
          method: "GET",
          originalUrl: "/store/customer/ordersXYZ",
        } as never,
        fakeRes() as never,
        vi.fn() as never,
      ),
    ).toThrow();
  });

  it("test runtime with synthetic flags on passes the middleware gate", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("ALLOW_SYNTHETIC_ORDERS", "true");
    vi.stubEnv("ALLOW_SYNTHETIC_REVIEWS", "true");
    for (const [method, path] of [
      ["GET", "/store/customer/orders"],
      ["POST", "/store/customer/orders"],
      ["GET", "/store/customer/orders/SYN-1"],
      ["POST", "/store/customer/order-lines/line_1/review"],
    ] as const) {
      const res = fakeRes();
      const next = vi.fn();
      localGate()(
        { method, originalUrl: path } as never,
        res as never,
        next as never,
      );
      expect(next).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
    }
  });
});
