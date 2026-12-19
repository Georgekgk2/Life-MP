import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeBuyerContact } from "@life/types";
import { createHash } from "node:crypto";
import { VendorProfileUpdateInput } from "../src/api/vendor/marketplace/profile/route.js";
import middlewares from "../src/api/middlewares.js";
import { POST as postInquiry } from "../src/api/public/showcase/listings/[listing_id]/inquiries/route.js";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";
import {
  listShowcaseListings,
  ShowcaseInquiryInput,
} from "../src/modules/marketplace/showcase.js";
import {
  checkShowcaseQuote,
  ShowcaseInquiryWithQuoteInput,
} from "../src/modules/marketplace/showcase-inquiry-quote.js";
import { renderInquiryEmail } from "../src/modules/resend-notification/templates.js";
import type { MarketplaceServiceType } from "../src/types/service-types.js";

const listing = (overrides: Record<string, unknown> = {}) => ({
  id: "lst_1",
  vendor_id: "vnd_1",
  title: "Чашка",
  description: "Глиняна чашка",
  listing_type: "product",
  category_slug: "keramika-i-posud",
  state: "approved",
  synthetic: false,
  price_uah: 500,
  ...overrides,
});

function fakeService(rows: Record<string, unknown>[], vendors?: unknown[]) {
  return {
    listCatalogListings: vi.fn(async () => rows),
    listPublicShowcaseCatalogListings: vi.fn(async () => rows),
    listVendors: vi.fn(
      async () => vendors ?? [{ id: "vnd_1", handle: "hlyna", name: "Глина" }],
    ),
    listVendorProfiles: vi.fn(async (): Promise<Record<string, unknown>[]> => [
      { vendor_id: "vnd_1", summary: "Про нас", location: "Львів" },
    ]),
    listListingMedias: vi.fn(async () => [
      {
        id: "med_1",
        listing_id: "lst_1",
        storage_key: "secret-key",
        width: 10,
        height: 10,
      },
    ]),
    listModerationDecisions: vi.fn(async () => [
      { listing_id: "lst_1", to_state: "approved", rationale: "внутрішнє" },
    ]),
    createAuditEvents: vi.fn(async () => ({})),
  };
}

const asService = (value: unknown) => value as MarketplaceServiceType;

describe("listShowcaseListings", () => {
  it("publishes only explicitly supplied contacts for the matching workshop", async () => {
    const contacts = {
      primary: "telegram",
      telegram: "potter_ua",
      phone1: "+380501234567",
    };
    const service = fakeService([listing()]);
    service.listVendorProfiles.mockResolvedValue([
      {
        vendor_id: "vnd_2",
        public_contacts: { primary: "email", email: "other@example.org" },
      },
      {
        vendor_id: "vnd_1",
        email: "login@example.org",
        public_contacts: contacts,
      },
    ]);
    const result = await listShowcaseListings(asService(service));
    expect(result[0]?.listing.artisan.public_contacts).toEqual(contacts);
    expect(JSON.stringify(result)).not.toContain("example.org");
    service.listVendorProfiles.mockResolvedValue([
      {
        vendor_id: "vnd_1",
        public_contacts: { ...contacts, private_email: "hidden@example.org" },
      },
    ]);
    const invalidProjection = await listShowcaseListings(asService(service));
    expect(
      invalidProjection[0]?.listing.artisan.public_contacts,
    ).toBeUndefined();
    expect(
      VendorProfileUpdateInput.safeParse({ public_contacts: contacts }).success,
    ).toBe(true);
    for (const invalid of [
      {},
      null,
      { primary: "email" },
      { ...contacts, primary: "phone2" },
      { ...contacts, login: "private" },
      { ...contacts, telegram: "https://evil.example" },
    ]) {
      expect(
        VendorProfileUpdateInput.safeParse({ public_contacts: invalid })
          .success,
      ).toBe(false);
    }
  });
  it("asks for approved listings of active vendors and hides internals", async () => {
    const service = fakeService([listing()]);
    const [found] = await listShowcaseListings(asService(service));

    expect(service.listPublicShowcaseCatalogListings).toHaveBeenCalledWith({});
    expect(service.listVendors).toHaveBeenCalledWith({
      id: ["vnd_1"],
      status: "active",
    });
    expect(found?.listing.artisan).toEqual({
      handle: "hlyna",
      name: "Глина",
      summary: "Про нас",
      location: "Львів",
      photo: null,
    });
    expect(JSON.stringify(found?.listing)).not.toMatch(
      /vnd_1|secret-key|внутрішнє|latest_decision/,
    );
  });

  it("uses the approved listing and media snapshot while a draft is pending", async () => {
    const service = fakeService([
      listing({
        state: "draft",
        title: "Нова чернетка",
        description: "Приватні зміни",
        category_slug: "yizha-i-smakolyky",
        listing_type: "product",
        price_uah: 0,
        approved_snapshot: {
          title: "Опубліковане горнятко",
          description: "Схвалений опис",
          listing_type: "product",
          category_slug: "podarunky",
          price_uah: 300,
          price_variants: [{ label: "Безкоштовно", price_uah: 0, free: true }],
          media: [
            {
              id: "published-media",
              storage_key: "secret-published-key",
              mime_type: "image/webp",
              width: 320,
              height: 240,
              size_bytes: 100,
              position: 0,
              created_at: "2026-12-12T00:00:00.000Z",
            },
          ],
        },
      }),
    ]);

    const [result] = await listShowcaseListings(asService(service));

    expect(result?.listing).toMatchObject({
      title: "Опубліковане горнятко",
      description: "Схвалений опис",
      category_slug: "podarunky",
      price_uah: 300,
      price_variants: [
        {
          label: "Безкоштовно",
          price_uah: 0,
          free: true,
          description: null,
        },
      ],
      media: [{ id: "published-media", width: 320, height: 240 }],
    });
    expect(JSON.stringify(result?.listing)).not.toContain(
      "secret-published-key",
    );
    expect(JSON.stringify(result?.listing)).not.toContain("Приватні зміни");
  });

  it("projects current approved data and media over a stale snapshot", async () => {
    const service = fakeService([
      listing({
        title: "Актуальна назва",
        description: "Актуальний опис",
        price_uah: 450,
        price_variants: [{ label: " Нова ціна ", price_uah: 450 }],
        approved_snapshot: {
          title: "Стара назва",
          description: "Старий опис",
          listing_type: "product",
          category_slug: "podarunky",
          price_uah: 250,
          price_variants: [{ label: "Стара ціна", price_uah: 250 }],
          media: [
            {
              id: "old-media",
              storage_key: "old-private-key",
              mime_type: "image/webp",
              width: 20,
              height: 20,
              position: 0,
            },
          ],
        },
        current_approved_media: [
          {
            id: "current-media",
            listing_id: "lst_1",
            storage_key: "current-private-key",
            mime_type: "image/webp",
            width: 30,
            height: 30,
            size_bytes: 100,
            position: 1,
          },
        ],
      }),
    ]);

    const [result] = await listShowcaseListings(asService(service));

    expect(result?.listing).toMatchObject({
      title: "Актуальна назва",
      description: "Актуальний опис",
      price_uah: 450,
      price_variants: [
        {
          label: "Нова ціна",
          price_uah: 450,
          free: false,
          description: null,
        },
      ],
      media: [{ id: "current-media", width: 30, height: 30 }],
    });
    expect(JSON.stringify(result)).not.toContain("private-key");
    expect(JSON.stringify(result)).not.toContain("Стара");
  });

  it.each([
    ["not approved", { state: "submitted" }],
    ["synthetic", { synthetic: true }],
    ["without a category", { category_slug: null }],
    ["a food product", { category_slug: "yizha-i-smakolyky" }],
  ])("skips a listing that is %s", async (_label, overrides) => {
    expect(
      await listShowcaseListings(asService(fakeService([listing(overrides)]))),
    ).toEqual([]);
  });

  it("skips listings of a suspended vendor", async () => {
    expect(
      await listShowcaseListings(asService(fakeService([listing()], []))),
    ).toEqual([]);
  });
});

describe("showcase route guard", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("answers 404 unless SHOWCASE_ENABLED is exactly true", () => {
    const route = (
      middlewares as {
        routes: { matcher: string; middlewares: unknown[] }[];
      }
    ).routes.find(({ matcher }) => matcher === "/public/showcase/*");
    const guard = route?.middlewares[0] as (...args: unknown[]) => void;
    const run = () => {
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
      const next = vi.fn();
      guard({}, res, next);
      return { res, next };
    };

    vi.stubEnv("SHOWCASE_ENABLED", "TRUE");
    expect(run().res.status).toHaveBeenCalledWith(404);
    vi.stubEnv("SHOWCASE_ENABLED", "true");
    expect(run().next).toHaveBeenCalled();
  });
});

describe("listing inquiry", () => {
  const body = {
    name: "Оксана",
    email: "buyer@example.ua",
    message: "Чи можна замовити дві чашки?",
    accepted_privacy: true,
    quote: { variant_index: null, label: null, price_uah: 500 },
  };
  const variants = [
    { label: "Мала", price_uah: 300, description: null },
    { label: "Велика", price_uah: 0, description: null },
  ];
  const withVariants = (overrides: Record<string, unknown> = {}) =>
    listing({ price_uah: null, price_variants: variants, ...overrides });
  const fetchMock = vi.fn();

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

  async function submit(payload: unknown, rows = [listing()]) {
    const service = {
      ...fakeService(rows),
      listVendorMembers: vi.fn(async () => [{ auth_identity_id: "auth_1" }]),
    };
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    const req = {
      body: payload,
      params: { listing_id: "lst_1" },
      scope: {
        resolve: (key: string) =>
          key === MARKETPLACE_MODULE
            ? service
            : {
                listProviderIdentities: async () => [
                  { entity_id: "artisan@example.ua" },
                ],
              },
      },
    };
    await postInquiry(req as never, res as never);
    const mails = fetchMock.mock.calls.map(([, init]) => ({
      ...JSON.parse(init.body as string),
      key: init.headers["Idempotency-Key"] as string,
    }));
    return { res, mails, service };
  }

  it("emails the artisan and the team, replying to the buyer", async () => {
    const { res, mails, service } = await submit(body);

    expect(res.status).toHaveBeenCalledWith(202);
    expect(mails.map(({ to }) => to[0])).toEqual([
      "artisan@example.ua",
      "team@example.ua",
    ]);
    expect(mails.every((mail) => mail.reply_to === body.email)).toBe(true);
    expect(mails[0].text).toContain(
      "https://life-mp.pp.ua/catalog/keramika-i-posud/lst_1",
    );
    expect(JSON.stringify(mails[1])).not.toContain("artisan@example.ua");
    expect(JSON.stringify(service.createAuditEvents.mock.calls)).not.toContain(
      body.email,
    );
  });

  it("normalizes supported buyer reply contacts and rejects unsafe values", () => {
    for (const [channel, value, expected] of [
      ["email", "Buyer.Name+tag@example.ua", "Buyer.Name+tag@example.ua"],
      ["phone", "(050) 123-45-67", "+380501234567"],
      ["telegram", "@buyer_name", "buyer_name"],
      ["telegram", "t.me/buyer_name", "buyer_name"],
      ["viber", "+1 (202) 555-0101", "+12025550101"],
      ["whatsapp", "050 123 45 67", "+380501234567"],
      ["messenger", "m.me/buyer.name", "buyer.name"],
      ["messenger", "https://m.me/buyer.name", "buyer.name"],
    ]) {
      expect(normalizeBuyerContact(channel!, value!)).toBe(expected);
    }

    for (const [channel, value] of [
      ["phone", "javascript:alert(1)"],
      ["telegram", "https://evil.example/buyer_name"],
      ["telegram", "t.me/buyer_name?next=https://evil.example"],
      ["messenger", "<script>alert(1)</script>"],
      ["messenger", "javascript:alert(1)"],
      ["whatsapp", "+1"],
      ["email", "buyer@example.ua\r\nBcc:evil@example.ua"],
      ["phone", "+380501234567\n"],
      ["unknown", "buyer"],
    ]) {
      expect(normalizeBuyerContact(channel!, value!)).toBeNull();
    }
  });

  it("sends a validated alternate contact to both templates without reply-to or audit PII", async () => {
    const payload = {
      name: "Оксана",
      message: body.message,
      accepted_privacy: true,
      quote: body.quote,
      reply_contact: { channel: "telegram", value: "@buyer_name" },
    };
    const { res, mails, service } = await submit(payload);

    expect(res.status).toHaveBeenCalledWith(202);
    expect(mails).toHaveLength(2);
    for (const mail of mails) {
      expect(mail.reply_to).toBeUndefined();
      expect(mail.html).toContain('<a href="https://t.me/buyer_name">');
      expect(mail.text).toContain("https://t.me/buyer_name");
      expect(mail.html.match(/Від кого:/g)).toHaveLength(1);
      expect(mail.html).toContain("Для відповіді: Telegram · buyer_name");
      expect(mail.html).not.toContain("javascript:");
    }
    expect(service.createAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({ payload: {} }),
    );
    expect(JSON.stringify(service.createAuditEvents.mock.calls)).not.toContain(
      "buyer_name",
    );
  });

  it("renders only vetted reply links with plain-text fallbacks", () => {
    const links = [
      ["phone", "+380501234567", "tel:+380501234567"],
      ["telegram", "buyer_name", "https://t.me/buyer_name"],
      ["viber", "+380501234567", "viber://chat?number=%2B380501234567"],
      ["whatsapp", "+380501234567", "https://wa.me/380501234567"],
      ["messenger", "buyer.name", "https://m.me/buyer.name"],
    ] as const;
    for (const [channel, value, url] of links) {
      const mail = renderInquiryEmail("staff", {
        listingTitle: "Чашка",
        listingUrl: "https://life-mp.pp.ua/catalog/x/y",
        workshopName: "Глина",
        name: "Оксана",
        email: null,
        reply_contact: { channel, value },
        message: "Чи можна замовити дві чашки?",
        quote: { label: null, price_uah: 500 },
      });
      expect(mail.html).toContain(`href="${url}"`);
      expect(mail.text).toContain(`Відповісти через`);
      expect(mail.text).toContain(url);
    }
  });

  it("keeps the alternate contact in the undelivered staff template", async () => {
    fetchMock.mockImplementationOnce(
      async () => new Response("", { status: 500 }),
    );
    const { res, mails } = await submit({
      name: "Оксана",
      message: body.message,
      accepted_privacy: true,
      quote: body.quote,
      reply_contact: { channel: "whatsapp", value: "+380501234567" },
    });

    expect(res.status).toHaveBeenCalledWith(202);
    expect(mails[1].subject).toContain("майстер не отримав");
    expect(mails[1].reply_to).toBeUndefined();
    expect(mails[1].html).toContain('<a href="https://wa.me/380501234567">');
    expect(mails[1].text).toContain("https://wa.me/380501234567");
    expect(mails[1].html.match(/Від кого:/g)).toHaveLength(1);
  });

  it("rejects ambiguous or unsafe alternate-contact payloads before sending", async () => {
    for (const payload of [
      { ...body, reply_contact: { channel: "telegram", value: "buyer_name" } },
      {
        ...body,
        email: undefined,
        reply_contact: { channel: "email", value: "buyer@example.ua" },
      },
      {
        ...body,
        email: undefined,
        reply_contact: { channel: "telegram", value: "https://evil.example" },
      },
    ]) {
      const { res } = await submit(payload);
      expect(res.status).toHaveBeenCalledWith(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("repeats the idempotency key for an identical inquiry", async () => {
    await submit(body);
    const { mails } = await submit(body);
    expect(mails[2].key).toBe(mails[0].key);
    expect(mails[1].key).not.toBe(mails[0].key);
    const legacyDigest = createHash("sha256")
      .update(
        JSON.stringify([
          "lst_1",
          body.name,
          body.email,
          body.message,
          null,
          null,
          500,
        ]),
      )
      .digest("hex");
    expect(mails[0].key).toBe(`inquiry/${legacyDigest}/artisan-0`);
  });

  it("includes an alternate contact only in its hashed idempotency key", async () => {
    const payload = {
      name: "Оксана",
      message: body.message,
      accepted_privacy: true,
      quote: body.quote,
      reply_contact: { channel: "telegram", value: "buyer_name" },
    };
    await submit(payload);
    const { mails } = await submit({
      ...payload,
      reply_contact: { channel: "telegram", value: "another_buyer" },
    });
    expect(mails[0].key).not.toBe(mails[2].key);
    expect(mails[0].key).not.toContain("buyer_name");
    expect(mails[2].key).not.toContain("another_buyer");
  });

  it("asks the team to step in when the artisan email fails", async () => {
    fetchMock.mockImplementationOnce(
      async () => new Response("", { status: 500 }),
    );
    const { res, mails } = await submit(body);
    expect(res.status).toHaveBeenCalledWith(202);
    expect(mails[1].subject).toContain("майстер не отримав");
  });

  it("reports a failure when no email was accepted", async () => {
    fetchMock.mockImplementation(async () => new Response("", { status: 500 }));
    const { res, service } = await submit(body);
    expect(res.status).toHaveBeenCalledWith(502);
    expect(service.createAuditEvents).not.toHaveBeenCalled();
  });

  it("sends nothing for a bot, a hidden listing or invalid data", async () => {
    await submit({ ...body, website: "https://spam.example" });
    const hidden = await submit(body, [listing({ state: "submitted" })]);
    expect(hidden.res.status).toHaveBeenCalledWith(404);
    const invalid = await submit({ ...body, accepted_privacy: false });
    expect(invalid.res.status).toHaveBeenCalledWith(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("escapes buyer text and rejects unknown fields", () => {
    const mail = renderInquiryEmail("artisan", {
      listingTitle: "Чашка",
      listingUrl: "https://life-mp.pp.ua/catalog/x/y",
      workshopName: "Глина",
      name: "<b>Оксана</b>",
      email: body.email,
      message: "<script>alert(1)</script>",
      quote: { label: "<i>Мала</i>", price_uah: 300 },
    });
    expect(mail.html).not.toMatch(/<\/?(?:script|b|i)\b/i);
    expect(ShowcaseInquiryInput.safeParse({ ...body, to: "x" }).success).toBe(
      false,
    );
    expect(
      ShowcaseInquiryWithQuoteInput.safeParse({ ...body, to: "x" }).success,
    ).toBe(false);
    expect(
      ShowcaseInquiryWithQuoteInput.safeParse({
        ...body,
        quote: { ...body.quote, extra: 1 },
      }).success,
    ).toBe(false);
  });

  it("requires a well-formed quote", async () => {
    const withoutQuote: Record<string, unknown> = { ...body };
    delete withoutQuote["quote"];
    for (const payload of [
      withoutQuote,
      { ...body, quote: null },
      { ...body, quote: { variant_index: -1, label: null, price_uah: 1 } },
      { ...body, quote: { variant_index: 0.5, label: "Мала", price_uah: 1 } },
      { ...body, quote: { variant_index: null, label: null } },
      { ...body, quote: { variant_index: null, label: null, price_uah: "5" } },
    ]) {
      const { res } = await submit(payload);
      expect(res.status).toHaveBeenCalledWith(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the honeypot silent before any quote check", async () => {
    const { res, service } = await submit(
      {
        ...body,
        website: "https://spam.example",
        quote: { variant_index: 7, label: "Немає", price_uah: 1 },
      },
      [withVariants()],
    );
    expect(res.status).toHaveBeenCalledWith(202);
    expect(service.listPublicShowcaseCatalogListings).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("puts the server-confirmed variant and price into both emails", async () => {
    const { res, mails } = await submit(
      { ...body, quote: { variant_index: 0, label: "Мала", price_uah: 300 } },
      [withVariants()],
    );
    expect(res.status).toHaveBeenCalledWith(202);
    expect(mails).toHaveLength(2);
    for (const mail of mails) {
      expect(mail.text).toContain("Варіант: Мала");
      expect(mail.text).toMatch(/Ціна на момент запиту: 300 грн/);
    }
  });

  it("shows a zero price and a missing price explicitly", async () => {
    const zero = await submit(
      { ...body, quote: { variant_index: 1, label: "Велика", price_uah: 0 } },
      [withVariants()],
    );
    expect(zero.res.status).toHaveBeenCalledWith(202);
    expect(zero.mails[0].text).toContain("Ціна на момент запиту: 0 грн");

    fetchMock.mockClear();
    const none = await submit(
      { ...body, quote: { variant_index: null, label: null, price_uah: null } },
      [listing({ price_uah: null })],
    );
    expect(none.res.status).toHaveBeenCalledWith(202);
    expect(none.mails[0].text).not.toContain("Варіант:");
    expect(none.mails[0].text).toContain("Ціна на момент запиту: не вказана");
  });

  it("answers 409 with the current quote and sends nothing", async () => {
    const cases: [unknown, Record<string, unknown>, unknown][] = [
      // Listing price changed.
      [
        body.quote,
        listing({ price_uah: 650 }),
        { ...body.quote, price_uah: 650 },
      ],
      // Variant price changed.
      [
        { variant_index: 0, label: "Мала", price_uah: 250 },
        withVariants(),
        { variant_index: 0, label: "Мала", price_uah: 300 },
      ],
      // Variants were reordered.
      [
        { variant_index: 0, label: "Велика", price_uah: 0 },
        withVariants(),
        { variant_index: 1, label: "Велика", price_uah: 0 },
      ],
      // Variant removed.
      [
        { variant_index: 2, label: "Середня", price_uah: 400 },
        withVariants(),
        null,
      ],
      // All variants removed.
      [{ variant_index: 0, label: "Мала", price_uah: 300 }, listing(), null],
      // Variants added after the buyer opened the page.
      [body.quote, withVariants(), null],
    ];
    for (const [quote, row, current] of cases) {
      const { res, service } = await submit({ ...body, quote }, [row]);
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        type: "quote_changed",
        current_quote: current,
        message: expect.any(String),
      });
      expect(service.createAuditEvents).not.toHaveBeenCalled();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses a separate idempotency key per variant and price", async () => {
    const send = (index: number, label: string, price: number) =>
      submit(
        { ...body, quote: { variant_index: index, label, price_uah: price } },
        [withVariants()],
      );
    await send(0, "Мала", 300);
    await send(0, "Мала", 300);
    await send(1, "Велика", 0);
    await submit(
      { ...body, quote: { variant_index: 0, label: "Мала", price_uah: 350 } },
      [withVariants({ price_variants: [{ ...variants[0], price_uah: 350 }] })],
    );
    const artisanKeys = fetchMock.mock.calls
      .filter(
        ([, init]) =>
          JSON.parse(init.body as string).to[0] !== "team@example.ua",
      )
      .map(([, init]) => init.headers["Idempotency-Key"] as string);
    expect(artisanKeys).toHaveLength(4);
    expect(artisanKeys[1]).toBe(artisanKeys[0]);
    expect(new Set([artisanKeys[0], artisanKeys[2], artisanKeys[3]]).size).toBe(
      3,
    );
    for (const key of artisanKeys) {
      expect(key).not.toMatch(/Мала|Велика|buyer|Оксана/);
    }
  });

  it("keeps buyer data, texts and the quote out of the audit log and logs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      fetchMock.mockImplementationOnce(
        async () => new Response("", { status: 500 }),
      );
      const quote = { variant_index: 0, label: "Мала", price_uah: 300 };
      const { service } = await submit({ ...body, quote }, [withVariants()]);
      const stored = JSON.stringify(service.createAuditEvents.mock.calls);
      expect(service.createAuditEvents).toHaveBeenCalledTimes(1);
      expect(stored).toContain('"payload":{}');
      const logged = JSON.stringify([
        warn.mock.calls,
        log.mock.calls,
        error.mock.calls,
      ]);
      for (const secret of [
        body.name,
        body.email,
        body.message,
        "Мала",
        "artisan@example.ua",
      ]) {
        expect(stored).not.toContain(secret);
        expect(logged).not.toContain(secret);
      }
    } finally {
      warn.mockRestore();
      log.mockRestore();
      error.mockRestore();
    }
  });
});

describe("checkShowcaseQuote", () => {
  it("treats a malformed variant array as unavailable without shifting indexes", () => {
    const result = checkShowcaseQuote(
      {
        price_uah: null,
        price_variants: [{ broken: true }, { label: "Мала", price_uah: 300 }],
      },
      { variant_index: 1, label: "Мала", price_uah: 300 },
    );
    expect(result).toEqual({ ok: false, currentQuote: null });
  });

  it("trims public labels and preserves a legacy zero-priced free option", () => {
    const result = checkShowcaseQuote(
      {
        price_uah: 0,
        price_variants: [
          { label: " Безкоштовний пробник ", price_uah: 0 },
          { label: " Платний набір ", price_uah: 500 },
        ],
      },
      { variant_index: 0, label: "Безкоштовний пробник", price_uah: 0 },
    );
    expect(result).toEqual({
      ok: true,
      quote: {
        variant_index: 0,
        label: "Безкоштовний пробник",
        price_uah: 0,
      },
    });
  });

  it("asks to choose again when a label is ambiguous", () => {
    const result = checkShowcaseQuote(
      {
        price_uah: null,
        price_variants: [
          { label: "Мала", price_uah: 300 },
          { label: "Мала", price_uah: 310 },
        ],
      },
      { variant_index: 5, label: "Мала", price_uah: 300 },
    );
    expect(result).toEqual({ ok: false, currentQuote: null });
  });
});
