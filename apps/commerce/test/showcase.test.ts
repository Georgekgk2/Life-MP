import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VendorProfileUpdateInput } from "../src/api/vendor/marketplace/profile/route.js";
import middlewares from "../src/api/middlewares.js";
import { POST as postInquiry } from "../src/api/public/showcase/listings/[listing_id]/inquiries/route.js";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";
import {
  listShowcaseListings,
  ShowcaseInquiryInput,
} from "../src/modules/marketplace/showcase.js";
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

    expect(service.listCatalogListings).toHaveBeenCalledWith(
      { state: "approved" },
      expect.objectContaining({ take: expect.any(Number) }),
    );
    expect(service.listVendors).toHaveBeenCalledWith({
      id: ["vnd_1"],
      status: "active",
    });
    expect(found?.listing.artisan).toEqual({
      handle: "hlyna",
      name: "Глина",
      summary: "Про нас",
      location: "Львів",
    });
    expect(JSON.stringify(found?.listing)).not.toMatch(
      /vnd_1|secret-key|внутрішнє|latest_decision/,
    );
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
  };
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

  it("repeats the idempotency key for an identical inquiry", async () => {
    await submit(body);
    const { mails } = await submit(body);
    expect(mails[2].key).toBe(mails[0].key);
    expect(mails[1].key).not.toBe(mails[0].key);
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
    });
    expect(mail.html).not.toMatch(/<script>|<b>/);
    expect(ShowcaseInquiryInput.safeParse({ ...body, to: "x" }).success).toBe(
      false,
    );
  });
});
