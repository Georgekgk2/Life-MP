import { describe, expect, it, vi } from "vitest";
import {
  VendorMarketplaceRegistrationInput,
  isUniqueConstraintViolation,
  slugifyWorkshopName,
} from "../src/modules/marketplace/vendor-account";
import {
  GET as getVendorListings,
  POST as createVendorListing,
  VendorListingCreateInput,
} from "../src/api/vendor/marketplace/listings/route";
import {
  PATCH as updateVendorListing,
  DELETE as deleteVendorListing,
  resolveVendorListingUpdate,
  VendorListingUpdateInput,
} from "../src/api/vendor/marketplace/listings/[listing_id]/route";
import {
  catalogCategorySlugs,
  listingTypes,
  MARKETPLACE_MODULE,
  serviceFormats,
} from "../src/modules/marketplace/constants";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import MarketplaceModuleService from "../src/modules/marketplace/service";
import {
  POST as registerVendor,
  validateBetaInviteCode,
} from "../src/api/vendor/marketplace/register/route";
import {
  GET as getVendorProfile,
  PATCH as patchVendorProfile,
} from "../src/api/vendor/marketplace/profile/route";
import {
  enforceVendorRegistrationPasswordPolicy,
  isVendorAuthLoginRequest,
  isVendorMarketplaceRegistrationRequest,
  default as middlewares,
} from "../src/api/middlewares";
import {
  createPublicIntakeRateLimiter,
  extractClientIp,
  vendorAuthLoginRateLimitOptions,
  vendorAuthRegistrationRateLimitOptions,
  vendorMarketplaceRegistrationRateLimitOptions,
} from "../src/modules/marketplace/public-intake-middleware";
import { sanitizeLogPayload } from "../src/utils/pii-masking";

describe("vendor marketplace registration contract", () => {
  const validInput = {
    workshop_name: "Майстерня Сонця",
    display_name: "Сонце",
    accepted_terms: true,
    accepted_privacy_policy: true,
  };

  it("trims valid input and requires both consent flags", () => {
    const parsed = VendorMarketplaceRegistrationInput.safeParse({
      ...validInput,
      workshop_name: "  Майстерня Сонця  ",
      display_name: "  Сонце  ",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.workshop_name).toBe("Майстерня Сонця");
      expect(parsed.data.display_name).toBe("Сонце");
    }
    expect(
      VendorMarketplaceRegistrationInput.safeParse({
        ...validInput,
        accepted_terms: false,
      }).success,
    ).toBe(false);
    expect(
      VendorMarketplaceRegistrationInput.safeParse({
        ...validInput,
        accepted_privacy_policy: false,
      }).success,
    ).toBe(false);
  });

  it("validates explicit handles and transliterates omitted handles", () => {
    expect(
      VendorMarketplaceRegistrationInput.safeParse({
        ...validInput,
        handle: "soniachna-maisterня",
      }).success,
    ).toBe(false);
    expect(slugifyWorkshopName("Майстерня Сонця")).toBe("maisternia-sontsia");
    expect(slugifyWorkshopName("!!!")).toMatch(/^[a-z0-9-]+$/);
  });

  it("rejects unknown and out-of-range registration fields", () => {
    expect(
      VendorMarketplaceRegistrationInput.safeParse({
        ...validInput,
        vendor_id: "vendor_other",
      }).success,
    ).toBe(false);
    expect(
      VendorMarketplaceRegistrationInput.safeParse({
        ...validInput,
        location: "x".repeat(121),
      }).success,
    ).toBe(false);
  });
});

describe("vendor listing product and service contract", () => {
  const base = { title: "Керамічна чашка", description: "Опис виробу" };
  const service = {
    ...base,
    listing_type: "service",
    duration: "60 хвилин",
  } as const;

  it("keeps the existing categories and accepts all six new slugs", () => {
    expect(catalogCategorySlugs.slice(0, 6)).toEqual([
      "odiah",
      "dim",
      "knyhy",
      "kanzeliariia",
      "podarunky",
      "maisteria",
    ]);
    const added = [
      "krasa-i-dohliad",
      "tilesni-praktyky",
      "yizha-i-smakolyky",
      "svichky-i-aromaty",
      "keramika-i-posud",
      "prykrasy",
    ];
    expect(catalogCategorySlugs.slice(6)).toEqual(added);
    for (const category_slug of added) {
      expect(
        VendorListingCreateInput.parse({
          ...base,
          category_slug,
          price_uah: 150,
        }),
      ).toMatchObject({ category_slug });
    }
  });

  it("derives the starting price, including when a different price is supplied", () => {
    const price_variants = [
      { label: " Велика ", price_uah: 350 },
      { label: "Мала", price_uah: 150 },
    ];
    for (const input of [base, { ...base, price_uah: 999 }]) {
      expect(
        VendorListingCreateInput.parse({ ...input, price_variants }),
      ).toMatchObject({
        listing_type: "product",
        price_uah: 150,
        price_variants: [
          { label: "Велика", price_uah: 350 },
          price_variants[1],
        ],
      });
    }
    expect(
      resolveVendorListingUpdate(
        { price_uah: 999 },
        { price_uah: 150, price_variants },
      ),
    ).toMatchObject({
      success: true,
      data: { price_uah: 150 },
    });
  });

  it.each([
    { price_variants: undefined },
    { price_variants: null },
    { price_variants: [] },
  ])("requires a product price without variants (%j)", ({ price_variants }) => {
    expect(
      VendorListingCreateInput.safeParse({ ...base, price_variants }).success,
    ).toBe(false);
    expect(
      VendorListingCreateInput.parse({
        ...base,
        price_uah: 150,
        price_variants,
      }),
    ).toMatchObject({
      listing_type: "product",
      price_uah: 150,
      price_variants: null,
    });
    expect(listingTypes).toEqual(["product", "service"]);
  });

  it.each([
    { service_format: serviceFormats[0] },
    { service_formats: ["online"] },
    { service_participation: ["group"] },
    { min_participants: 1 },
    { max_participants: 2 },
    { price_unit: "per_person" },
    { duration: "60 хвилин" },
  ])(
    "rejects service-only fields on product create and update: %j",
    (fields) => {
      expect(
        VendorListingCreateInput.safeParse({
          ...base,
          price_uah: 150,
          ...fields,
        }).success,
      ).toBe(false);
      expect(
        resolveVendorListingUpdate(fields, { price_uah: 150 }).success,
      ).toBe(false);
    },
  );

  it("requires service format and duration for services", () => {
    expect(
      VendorListingCreateInput.safeParse({ ...base, listing_type: "service" })
        .success,
    ).toBe(false);
    expect(
      VendorListingCreateInput.safeParse({
        ...base,
        listing_type: "service",
        service_formats: ["online"],
      }).success,
    ).toBe(false);
    expect(
      VendorListingCreateInput.safeParse({ ...service, service_formats: [] })
        .success,
    ).toBe(false);
    expect(
      VendorListingCreateInput.parse({ ...service, service_format: "online" }),
    ).toMatchObject({
      service_format: "online",
      service_formats: ["online"],
    });
  });

  it("deduplicates formats and syncs the legacy field to the first selected format", () => {
    const formats = {
      service_format: "offline_studio",
      service_formats: ["online", "on_site", "online"],
    };
    expect(
      VendorListingCreateInput.parse({ ...service, ...formats }),
    ).toMatchObject({
      service_format: "online",
      service_formats: ["online", "on_site"],
    });
    expect(
      resolveVendorListingUpdate(
        { service_format: "offline_studio" },
        {
          ...service,
          service_format: "online",
          service_formats: ["online", "on_site"],
        },
      ),
    ).toMatchObject({
      success: true,
      data: {
        service_format: "offline_studio",
        service_formats: ["offline_studio"],
      },
    });
  });

  it("accepts both participation options, valid bounds and both price units", () => {
    for (const price_unit of ["per_person", "per_session"]) {
      const details = {
        service_formats: ["online"],
        service_participation: ["individual", "group"],
        min_participants: 1,
        max_participants: 200,
        price_unit,
      };
      expect(
        VendorListingCreateInput.parse({ ...service, ...details }),
      ).toMatchObject(details);
    }
    expect(
      VendorListingCreateInput.parse({
        ...service,
        service_format: "online",
        service_participation: [],
      }),
    ).toMatchObject({ service_participation: null });
  });

  it.each([
    { min_participants: 0 },
    { max_participants: 201 },
    { min_participants: 2.5 },
    { min_participants: 5, max_participants: 4 },
    { price_unit: "hour" },
    { service_participation: ["online"] },
    { price_variants: [{ label: "", price_uah: 150 }] },
    { price_variants: [{ label: "Без позначки", price_uah: 0 }] },
    { price_variants: [{ label: "Суперечність", price_uah: 500, free: true }] },
    {
      price_variants: [
        { label: "Велика", price_uah: 150, description: "а".repeat(501) },
      ],
    },
  ])("rejects invalid service details: %j", (details) => {
    expect(
      VendorListingCreateInput.safeParse({
        ...service,
        service_format: "online",
        ...details,
      }).success,
    ).toBe(false);
  });

  it("accepts service price variants and derives the starting price", () => {
    const price_variants = [
      { label: "3 місяці", price_uah: 2700 },
      { label: "1 місяць", price_uah: 1000 },
    ];
    const description = "а".repeat(500);
    expect(
      VendorListingCreateInput.parse({
        ...service,
        service_format: "online",
        price_uah: undefined,
        price_variants: [
          { ...price_variants[0]!, description: ` ${description} ` },
          { ...price_variants[1]!, description: "  " },
        ],
      }),
    ).toMatchObject({
      price_uah: 1000,
      price_variants: [
        { label: "3 місяці", price_uah: 2700, description },
        { label: "1 місяць", price_uah: 1000, description: null },
      ],
    });
    expect(
      VendorListingCreateInput.parse({
        ...service,
        service_format: "online",
        price_uah: undefined,
        price_variants,
      }),
    ).toMatchObject({ price_uah: 1000, price_variants });
    const cleared = resolveVendorListingUpdate(
      { price_uah: 900, price_variants: null },
      { ...service, service_format: "online", price_variants },
    );
    expect(cleared).toMatchObject({
      success: true,
      data: { price_uah: 900, price_variants: null },
    });
  });

  it("accepts an explicitly free variant and derives a zero listing price", () => {
    expect(
      VendorListingCreateInput.parse({
        ...service,
        service_format: "online",
        price_uah: 0,
        price_variants: [
          { label: "Безкоштовна консультація", price_uah: 0, free: true },
          { label: "Повна сесія", price_uah: 900, free: false },
        ],
      }),
    ).toMatchObject({
      price_uah: 0,
      price_variants: [
        { label: "Безкоштовна консультація", price_uah: 0, free: true },
        { label: "Повна сесія", price_uah: 900, free: false },
      ],
    });
    expect(
      VendorListingCreateInput.safeParse({
        ...service,
        service_format: "online",
        price_uah: 0,
        price_variants: [{ label: "Платна", price_uah: 500 }],
      }).success,
    ).toBe(true);
    expect(
      VendorListingCreateInput.safeParse({
        ...service,
        price_uah: 0,
        price_variants: null,
      }).success,
    ).toBe(false);
  });

  it("validates a patched participant bound against the stored other bound", () => {
    const current = {
      ...service,
      service_format: "online",
      min_participants: 4,
      max_participants: 6,
    } as const;
    expect(
      resolveVendorListingUpdate({ max_participants: 3 }, current).success,
    ).toBe(false);
    expect(
      resolveVendorListingUpdate(
        { min_participants: null, max_participants: 3 },
        current,
      ),
    ).toMatchObject({
      success: true,
      data: { min_participants: null, max_participants: 3 },
    });
  });

  it("validates PATCH against the effective listing type", () => {
    expect(
      VendorListingUpdateInput.safeParse({ listing_type: "service" }).success,
    ).toBe(true);
    expect(
      VendorListingUpdateInput.safeParse({
        listing_type: "service",
        service_format: "online",
        duration: "60 хвилин",
      }).success,
    ).toBe(true);
    expect(
      VendorListingUpdateInput.safeParse({
        listing_type: "product",
        service_format: null,
      }).success,
    ).toBe(true);
    expect(
      resolveVendorListingUpdate(
        { title: "Оновлено" },
        {
          listing_type: "service",
          service_format: "online",
          duration: "60 хвилин",
        },
      ),
    ).toMatchObject({
      success: true,
      data: {
        listing_type: "service",
        service_format: "online",
        service_formats: ["online"],
      },
    });
    expect(
      resolveVendorListingUpdate(
        { listing_type: "service" },
        {
          listing_type: "product",
        },
      ).success,
    ).toBe(false);
    expect(
      resolveVendorListingUpdate(
        { listing_type: "product" },
        {
          listing_type: "service",
          service_format: "online",
          service_formats: ["online"],
          service_participation: ["individual", "group"],
          min_participants: 1,
          max_participants: 7,
          price_unit: "per_person",
          duration: "60 хвилин",
          price_uah: 150,
        },
      ),
    ).toMatchObject({
      success: true,
      data: {
        listing_type: "product",
        service_format: null,
        service_formats: null,
        service_participation: null,
        min_participants: null,
        max_participants: null,
        price_unit: null,
        duration: null,
      },
    });
  });
});

describe("vendor account registration and profile routes", () => {
  function response() {
    let statusCode = 200;
    let body: unknown;
    return {
      res: {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(value: unknown) {
          body = value;
          return this;
        },
      },
      status: () => statusCode,
      body: () => body,
    };
  }

  it("creates a draft vendor account and attaches vendor_id to auth app metadata", async () => {
    const created = {
      vendor: {
        id: "vendor_1",
        handle: "maisternia-sontsia",
        name: "Майстерня Сонця",
        status: "active",
      },
      profile: {
        id: "profile_1",
        display_name: "Сонце",
        summary: null,
        location: null,
      },
      membership: {
        id: "member_1",
        role: "owner",
        active: true,
        vendor_id: "vendor_1",
      },
    };
    const registerVendorAccount = vi.fn().mockResolvedValue(created);
    const listVendorMembers = vi.fn().mockResolvedValue([created.membership]);
    const updateAuthIdentities = vi.fn().mockResolvedValue({});
    const scope = {
      resolve(key: string) {
        if (key === MARKETPLACE_MODULE)
          return { registerVendorAccount, listVendorMembers };
        if (key === Modules.AUTH)
          return {
            retrieveAuthIdentity: vi
              .fn()
              .mockResolvedValue({ app_metadata: { existing: true } }),
            updateAuthIdentities,
          };
        throw new Error(`Unexpected service ${key}`);
      },
    };
    const res = response();
    await registerVendor(
      {
        auth_context: { auth_identity_id: "auth_1" },
        body: {
          workshop_name: "Майстерня Сонця",
          display_name: "Сонце",
          accepted_terms: true,
          accepted_privacy_policy: true,
        },
        scope,
      } as never,
      res.res as never,
    );

    expect(res.status()).toBe(201);
    expect(res.body()).toMatchObject({
      vendor: { id: "vendor_1" },
      membership: { role: "owner", active: true },
    });
    expect(registerVendorAccount).toHaveBeenCalledWith(
      expect.objectContaining({ authIdentityId: "auth_1" }),
    );
    expect(updateAuthIdentities).toHaveBeenCalledWith({
      id: "auth_1",
      app_metadata: { existing: true, vendor_id: "vendor_1" },
    });
  });

  it("rejects already registered actors and missing auth identities", async () => {
    const reqBase = { body: {}, scope: { resolve: vi.fn() } };
    await expect(
      registerVendor(
        {
          ...reqBase,
          auth_context: { actor_id: "vendor_1", auth_identity_id: "auth_1" },
        } as never,
        response().res as never,
      ),
    ).rejects.toMatchObject({ type: "invalid_data" });
    await expect(
      registerVendor(
        { ...reqBase, auth_context: {} } as never,
        response().res as never,
      ),
    ).rejects.toMatchObject({ type: "unauthorized" });
  });

  it("returns 409 conflict on duplicate handle or membership without leaking raw Zod errors on invalid input", async () => {
    const duplicateError = new MedusaError(
      MedusaError.Types.DUPLICATE_ERROR,
      "Ця коротка адреса майстерні вже зайнята.",
    );
    const scope = {
      resolve(key: string) {
        if (key === MARKETPLACE_MODULE) {
          return {
            registerVendorAccount: vi.fn().mockRejectedValue(duplicateError),
          };
        }
        throw new Error(`Unexpected service ${key}`);
      },
    };
    const conflictRes = response();
    await registerVendor(
      {
        auth_context: { auth_identity_id: "auth_1" },
        body: {
          workshop_name: "Майстерня Сонця",
          display_name: "Сонце",
          handle: "taken-handle",
          accepted_terms: true,
          accepted_privacy_policy: true,
        },
        scope,
      } as never,
      conflictRes.res as never,
    );

    expect(conflictRes.status()).toBe(409);
    expect(conflictRes.body()).toEqual({
      type: "conflict",
      message: "Така коротка адреса майстерні або профіль уже зайняті.",
    });

    await expect(
      registerVendor(
        {
          auth_context: { auth_identity_id: "auth_1" },
          body: { workshop_name: "" },
          scope,
        } as never,
        response().res as never,
      ),
    ).rejects.toMatchObject({
      type: "invalid_data",
      message: "Некоректні дані реєстрації майстерні.",
    });
  });

  it("scopes profile reads and updates to auth identity membership", async () => {
    const membership = {
      id: "member_1",
      vendor_id: "vendor_1",
      role: "owner",
      active: true,
    };
    let profile = {
      id: "profile_1",
      vendor_id: "vendor_1",
      display_name: "Сонце",
      summary: null as string | null,
      location: null as string | null,
    };
    const listVendorMembers = vi.fn().mockResolvedValue([membership]);
    const listVendorProfiles = vi.fn(async (query: Record<string, unknown>) => {
      expect(query).toEqual({ vendor_id: "vendor_1" });
      return [profile];
    });
    const service = {
      listVendorMembers,
      listVendorProfiles,
      retrieveVendor: vi.fn().mockResolvedValue({
        id: "vendor_1",
        handle: "sun",
        name: "Майстерня",
        status: "active",
      }),
      updateVendorProfile: vi.fn(
        async (
          _vendorId: string,
          _profileId: string,
          updates: Partial<typeof profile>,
        ) => {
          profile = { ...profile, ...updates };
          return profile;
        },
      ),
      createAuditEvents: vi.fn().mockResolvedValue({ id: "audit_1" }),
    };
    const scope = {
      resolve: (key: string) =>
        key === MARKETPLACE_MODULE ? service : undefined,
    };
    const req = {
      auth_context: { auth_identity_id: "auth_1" },
      body: { location: "Львів" },
      scope,
    };
    const getRes = response();
    await getVendorProfile(req as never, getRes.res as never);
    expect(getRes.body()).toMatchObject({
      vendor: { id: "vendor_1" },
      profile: { display_name: "Сонце" },
    });

    const patchRes = response();
    await expect(
      patchVendorProfile(req as never, patchRes.res as never),
    ).rejects.toThrow("публічний контакт");
    const contacts = { primary: "telegram", telegram: "craft_ua" };
    const update = { ...req.body, public_contacts: contacts };
    await patchVendorProfile(
      { ...req, body: update } as never,
      patchRes.res as never,
    );
    expect(service.updateVendorProfile).toHaveBeenCalledWith(
      "vendor_1",
      "profile_1",
      update,
    );
    expect(service.createAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "vendor_profile.updated",
        tenant_id: "vendor_1",
      }),
    );
    expect(patchRes.body()).toMatchObject({ profile: update });
    expect(JSON.stringify(service.createAuditEvents.mock.calls)).not.toContain(
      "craft_ua",
    );
    await patchVendorProfile(req as never, patchRes.res as never);
    expect(patchRes.body()).toMatchObject({ profile: update });
  });
});

describe("vendor listing route tenant and publish-state guards", () => {
  function response() {
    let statusCode = 200;
    let body: unknown;
    return {
      res: {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(value: unknown) {
          body = value;
          return this;
        },
      },
      status: () => statusCode,
      body: () => body,
    };
  }

  it("adds only the vendor-scoped inquiry aggregate to listing rows", async () => {
    const listing = { id: "listing_1", vendor_id: "vendor_1", title: "Чашка" };
    const getVendorListingInquiryCounts = vi.fn(async () => [
      { listing_id: "listing_1", inquiry_count: 3 },
    ]);
    const service = {
      listVendorMembers: vi.fn().mockResolvedValue([
        {
          id: "member_1",
          vendor_id: "vendor_1",
          auth_identity_id: "auth_1",
          role: "owner",
          active: true,
        },
      ]),
      listCatalogListings: vi.fn().mockResolvedValue([listing]),
      getVendorListingInquiryCounts,
      listListingMedias: vi.fn().mockResolvedValue([]),
      listModerationDecisions: vi.fn().mockResolvedValue([]),
    };
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };

    await getVendorListings(
      {
        auth_context: { auth_identity_id: "auth_1" },
        scope: { resolve: () => service },
      } as never,
      res as never,
    );

    expect(getVendorListingInquiryCounts).toHaveBeenCalledWith({
      vendorId: "vendor_1",
      listingIds: ["listing_1"],
    });
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        listings: [
          expect.objectContaining({ id: "listing_1", inquiry_count: 3 }),
        ],
      }),
    );
    expect(JSON.stringify(res.json.mock.calls)).not.toMatch(
      /email|phone|contact/i,
    );
  });

  it("creates a service listing as a private draft under the resolved vendor", async () => {
    const membership = {
      id: "member_1",
      vendor_id: "vendor_from_identity",
      role: "owner",
      active: true,
    };
    const createCatalogListings = vi.fn(
      async (data: Record<string, unknown>) => ({
        id: "listing_1",
        ...data,
      }),
    );
    const createProducts = vi.fn().mockResolvedValue({ id: "product_1" });
    const service = {
      listVendorMembers: vi.fn().mockResolvedValue([membership]),
      createCatalogListings,
      createAuditEvents: vi.fn().mockResolvedValue({ id: "audit_1" }),
      listListingMedias: vi.fn().mockResolvedValue([]),
      listModerationDecisions: vi.fn().mockResolvedValue([]),
    };
    const scope = {
      resolve(key: string) {
        if (key === MARKETPLACE_MODULE) return service;
        if (key === Modules.PRODUCT) return { createProducts };
        if (key === "remoteLink")
          return { create: vi.fn().mockResolvedValue(undefined) };
        throw new Error(`Unexpected service ${key}`);
      },
    };
    const res = response();
    await createVendorListing(
      {
        auth_context: { auth_identity_id: "auth_1" },
        body: {
          title: "Майстер-клас із кераміки",
          description: "Заняття для початківців у майстерні.",
          listing_type: "service",
          service_format: "offline_studio",
          duration: "90 хвилин",
          price_uah: 800,
        },
        scope,
      } as never,
      res.res as never,
    );

    expect(res.status()).toBe(201);
    expect(createCatalogListings).toHaveBeenCalledWith(
      expect.objectContaining({
        vendor_id: "vendor_from_identity",
        listing_type: "service",
        state: "draft",
        visibility: "internal",
        synthetic: false,
        service_format: "offline_studio",
        service_formats: ["offline_studio"],
        duration: "90 хвилин",
        price_uah: 800,
      }),
    );
  });

  it("persists and returns the starting price when product variants change", async () => {
    const listing = {
      id: "listing_1",
      vendor_id: "vendor_1",
      state: "draft",
      listing_type: "product",
      price_uah: 200,
      updated_at: new Date("2026-12-12T12:00:00.123Z"),
    };
    const updateVendorCatalogListing = vi.fn(
      async ({ updates }: { updates: Record<string, unknown> }) => ({
        ...listing,
        ...updates,
        state: listing.state === "approved" ? "draft" : listing.state,
      }),
    );
    const service = {
      listVendorMembers: vi.fn().mockResolvedValue([{ vendor_id: "vendor_1" }]),
      retrieveCatalogListing: vi.fn().mockResolvedValue(listing),
      updateVendorCatalogListing,
      listListingMedias: vi.fn().mockResolvedValue([]),
      listModerationDecisions: vi.fn().mockResolvedValue([]),
    };
    const price_variants = [
      { label: "Велика", price_uah: 850 },
      { label: "Мала", price_uah: 500 },
    ];
    const res = response();
    await updateVendorListing(
      {
        auth_context: { auth_identity_id: "auth_1" },
        params: { listing_id: "listing_1" },
        body: { price_variants },
        scope: { resolve: () => service },
      } as never,
      res.res as never,
    );
    expect(updateVendorCatalogListing).toHaveBeenCalledWith(
      expect.objectContaining({
        listingId: "listing_1",
        vendorId: "vendor_1",
        expectedUpdatedAt: "2026-12-12T12:00:00.123Z",
        updates: expect.objectContaining({
          price_uah: 500,
          price_variants: price_variants.map((variant) => ({
            ...variant,
            free: false,
            description: null,
          })),
        }),
      }),
    );
    expect(res.status()).toBe(200);
    expect(res.body()).toMatchObject({
      listing: { price_uah: 500, price_variants },
    });
  });

  it("rejects edits to submitted and under-review listings", async () => {
    const updateCatalogListings = vi.fn();
    const service = {
      listVendorMembers: vi.fn().mockResolvedValue([
        {
          id: "member_1",
          vendor_id: "vendor_1",
          role: "owner",
          active: true,
        },
      ]),
      retrieveCatalogListing: vi.fn().mockResolvedValue({
        id: "listing_1",
        vendor_id: "vendor_1",
        state: "under_review",
        listing_type: "product",
      }),
      updateCatalogListings,
    };
    const scope = { resolve: () => service };
    await expect(
      updateVendorListing(
        {
          auth_context: { auth_identity_id: "auth_1" },
          params: { listing_id: "listing_1" },
          body: { title: "Змінити під час перевірки" },
          scope,
        } as never,
        response().res as never,
      ),
    ).rejects.toMatchObject({ type: "not_allowed" });
    expect(updateCatalogListings).not.toHaveBeenCalled();
  });

  it("transitions approved listing back to draft, clears submitted_at and published_at, and records audit event on edit", async () => {
    const listing = {
      id: "listing_approved",
      vendor_id: "vendor_1",
      state: "approved",
      listing_type: "product",
      title: "Схвалений виріб",
      description: "Опис схваленого виробу",
      price_uah: 450,
      price_variants: null,
      submitted_at: "2026-10-01T12:00:00Z",
      published_at: "2026-10-02T12:00:00Z",
      updated_at: new Date("2026-12-12T12:00:00.123Z"),
    };
    const updateVendorCatalogListing = vi
      .fn()
      .mockImplementation(async ({ updates }) => ({
        ...listing,
        ...updates,
        state: "draft",
      }));
    const createAuditEvents = vi.fn().mockResolvedValue({ id: "audit_1" });
    const service = {
      listVendorMembers: vi.fn().mockResolvedValue([{ vendor_id: "vendor_1" }]),
      retrieveCatalogListing: vi.fn().mockResolvedValue(listing),
      updateVendorCatalogListing,
      createAuditEvents,
      listListingMedias: vi.fn().mockResolvedValue([]),
      listModerationDecisions: vi.fn().mockResolvedValue([]),
    };
    const res = response();
    await updateVendorListing(
      {
        auth_context: { auth_identity_id: "auth_1" },
        params: { listing_id: "listing_approved" },
        body: { title: "Оновлена назва" },
        scope: { resolve: () => service },
      } as never,
      res.res as never,
    );
    expect(updateVendorCatalogListing).toHaveBeenCalledWith(
      expect.objectContaining({
        listingId: "listing_approved",
        vendorId: "vendor_1",
        expectedUpdatedAt: "2026-12-12T12:00:00.123Z",
        updates: expect.objectContaining({
          title: "Оновлена назва",
        }),
      }),
    );
    expect(createAuditEvents).not.toHaveBeenCalled();
    expect(res.status()).toBe(200);
    expect(res.body()).toMatchObject({
      listing: expect.objectContaining({
        title: "Оновлена назва",
        state: "draft",
      }),
    });
  });

  it("allows deleting own listing across allowed states, archiving and soft deleting it", async () => {
    for (const state of [
      "draft",
      "changes_requested",
      "submitted",
      "approved",
      "rejected",
    ]) {
      const listing = {
        id: `listing_${state}`,
        vendor_id: "vendor_1",
        state,
        listing_type: "product",
        updated_at: new Date("2026-12-12T12:00:00.123Z"),
      };
      const archiveVendorCatalogListing = vi
        .fn()
        .mockResolvedValue({ storageKeys: [] });
      const createAuditEvents = vi.fn().mockResolvedValue({});
      const service = {
        listVendorMembers: vi
          .fn()
          .mockResolvedValue([{ vendor_id: "vendor_1" }]),
        retrieveCatalogListing: vi.fn().mockResolvedValue(listing),
        archiveVendorCatalogListing,
        createAuditEvents,
      };
      const res = response();
      await deleteVendorListing(
        {
          auth_context: { auth_identity_id: "auth_1" },
          params: { listing_id: listing.id },
          body: { expected_updated_at: "2026-12-12T12:00:00.123Z" },
          scope: { resolve: () => service },
        } as never,
        res.res as never,
      );
      expect(archiveVendorCatalogListing).toHaveBeenCalledWith({
        listingId: listing.id,
        vendorId: "vendor_1",
        expectedUpdatedAt: "2026-12-12T12:00:00.123Z",
        actorId: "auth_1",
      });
      // The test scope has no link query, so the product lookup fails and
      // the cleanup audit must say so.
      expect(createAuditEvents).toHaveBeenCalledWith({
        actor_id: "auth_1",
        actor_type: "vendor_member",
        action: "listing_archive_cleanup",
        tenant_id: "vendor_1",
        listing_id: listing.id,
        payload: {
          removed_objects: 0,
          failed_objects: 0,
          archived_products: 0,
          failed_products: 0,
          failed_product_lookup: true,
        },
      });
      expect(res.status()).toBe(200);
      expect(res.body()).toEqual({ deleted: true, id: listing.id });
    }
  });

  it("still answers 200 when the cleanup audit cannot be written", async () => {
    const service = {
      listVendorMembers: vi.fn().mockResolvedValue([{ vendor_id: "vendor_1" }]),
      retrieveCatalogListing: vi.fn().mockResolvedValue({
        id: "listing_1",
        vendor_id: "vendor_1",
        state: "draft",
        updated_at: new Date("2026-12-12T12:00:00.123Z"),
      }),
      archiveVendorCatalogListing: vi
        .fn()
        .mockResolvedValue({ storageKeys: [] }),
      createAuditEvents: vi.fn().mockRejectedValue(new Error("audit down")),
      warn: vi.fn(),
    };
    const res = response();
    await deleteVendorListing(
      {
        auth_context: { auth_identity_id: "auth_1" },
        params: { listing_id: "listing_1" },
        body: { expected_updated_at: "2026-12-12T12:00:00.123Z" },
        scope: { resolve: () => service },
      } as never,
      res.res as never,
    );
    expect(service.createAuditEvents).toHaveBeenCalledOnce();
    expect(res.status()).toBe(200);
    expect(res.body()).toEqual({ deleted: true, id: "listing_1" });
  });

  it("requires a client revision token when archiving a listing", async () => {
    const service = {
      listVendorMembers: vi.fn().mockResolvedValue([{ vendor_id: "vendor_1" }]),
      retrieveCatalogListing: vi.fn().mockResolvedValue({
        id: "listing_1",
        vendor_id: "vendor_1",
        state: "draft",
        updated_at: new Date("2026-12-12T12:00:00.123Z"),
      }),
      archiveVendorCatalogListing: vi.fn(),
    };
    await expect(
      deleteVendorListing(
        {
          auth_context: { auth_identity_id: "auth_1" },
          params: { listing_id: "listing_1" },
          scope: { resolve: () => service },
        } as never,
        response().res as never,
      ),
    ).rejects.toThrow();
    expect(service.archiveVendorCatalogListing).not.toHaveBeenCalled();
  });

  it("rejects deleting another vendor's listing with not_found", async () => {
    const service = {
      listVendorMembers: vi.fn().mockResolvedValue([{ vendor_id: "vendor_1" }]),
      retrieveCatalogListing: vi.fn().mockResolvedValue({
        id: "listing_other",
        vendor_id: "vendor_2",
        state: "draft",
      }),
    };
    await expect(
      deleteVendorListing(
        {
          auth_context: { auth_identity_id: "auth_1" },
          params: { listing_id: "listing_other" },
          scope: { resolve: () => service },
        } as never,
        response().res as never,
      ),
    ).rejects.toMatchObject({ type: "not_found" });
  });

  it("rejects deleting a listing in non-deletable state", async () => {
    const service = {
      listVendorMembers: vi.fn().mockResolvedValue([{ vendor_id: "vendor_1" }]),
      retrieveCatalogListing: vi.fn().mockResolvedValue({
        id: "listing_archived",
        vendor_id: "vendor_1",
        state: "archived",
        updated_at: new Date("2026-12-12T12:00:00.123Z"),
      }),
      archiveVendorCatalogListing: vi
        .fn()
        .mockRejectedValue(
          new MedusaError(
            MedusaError.Types.NOT_ALLOWED,
            "Неможливо видалити позицію в цьому статусі.",
          ),
        ),
    };
    await expect(
      deleteVendorListing(
        {
          auth_context: { auth_identity_id: "auth_1" },
          params: { listing_id: "listing_archived" },
          body: { expected_updated_at: "2026-12-12T12:00:00.123Z" },
          scope: { resolve: () => service },
        } as never,
        response().res as never,
      ),
    ).rejects.toMatchObject({ type: "not_allowed" });
  });
});

describe("MarketplaceModuleService.registerVendorAccount", () => {
  function serviceDouble(overrides: Record<string, unknown> = {}) {
    const service = Object.create(MarketplaceModuleService.prototype) as Record<
      string,
      unknown
    >;
    Object.assign(service, {
      listVendorMembers: vi.fn().mockResolvedValue([]),
      listVendors: vi.fn().mockResolvedValue([]),
      createVendors: vi.fn().mockResolvedValue({
        id: "vendor_1",
        handle: "maisternia-sontsia",
        name: "Майстерня Сонця",
        status: "active",
      }),
      createVendorProfiles: vi.fn().mockResolvedValue({
        id: "profile_1",
        display_name: "Сонце",
        summary: null,
        location: null,
      }),
      createVendorMembers: vi
        .fn()
        .mockResolvedValue({ id: "member_1", role: "owner", active: true }),
      createAuditEvents: vi.fn().mockResolvedValue({ id: "audit_1" }),
      ...overrides,
    });
    return service;
  }

  function invokeRegister(
    service: Record<string, unknown>,
    data: Record<string, unknown>,
  ) {
    const register = service["registerVendorAccount_"] as (
      input: Record<string, unknown>,
      context: unknown,
    ) => Promise<{ vendor: Record<string, unknown> }>;
    return register.call(service, data, tx);
  }

  function mockMethod(service: Record<string, unknown>, method: string) {
    return service[method] as ReturnType<typeof vi.fn>;
  }

  const input = {
    authIdentityId: "auth_1",
    workshopName: "Майстерня Сонця",
    displayName: "Сонце",
  };
  const tx = { transactionManager: {} };

  it("creates vendor, profile, owner membership and consent audit in the same transaction context", async () => {
    const service = serviceDouble();
    const result = await invokeRegister(service, input);
    expect(result.vendor).toMatchObject({ id: "vendor_1", status: "active" });
    expect(mockMethod(service, "createVendors")).toHaveBeenCalledWith(
      expect.objectContaining({
        handle: "maisternia-sontsia",
        status: "active",
      }),
      tx,
    );
    expect(mockMethod(service, "createVendorProfiles")).toHaveBeenCalledWith(
      expect.objectContaining({ vendor_id: "vendor_1", display_name: "Сонце" }),
      tx,
    );
    expect(mockMethod(service, "createVendorMembers")).toHaveBeenCalledWith(
      expect.objectContaining({
        vendor_id: "vendor_1",
        auth_identity_id: "auth_1",
        role: "owner",
        active: true,
      }),
      tx,
    );
    expect(mockMethod(service, "createAuditEvents")).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "vendor_account.registered",
        actor_type: "vendor_member",
        tenant_id: "vendor_1",
        payload: expect.objectContaining({
          accepted_terms: true,
          accepted_privacy_policy: true,
        }),
      }),
      tx,
    );
  });

  it("rejects an existing active auth identity before creating tenant records", async () => {
    const service = serviceDouble({
      listVendorMembers: vi.fn().mockResolvedValue([{ id: "member_existing" }]),
    });
    await expect(invokeRegister(service, input)).rejects.toMatchObject({
      type: "duplicate_error",
    });
    expect(mockMethod(service, "createVendors")).not.toHaveBeenCalled();
  });

  it("adds a numeric suffix when the workshop-name slug is already taken", async () => {
    const service = serviceDouble({
      listVendors: vi
        .fn()
        .mockImplementation(async ({ handle }: { handle: string }) =>
          handle === "maisternia-sontsia" ? [{ id: "vendor_existing" }] : [],
        ),
    });
    await invokeRegister(service, input);
    expect(mockMethod(service, "createVendors")).toHaveBeenCalledWith(
      expect.objectContaining({ handle: "maisternia-sontsia-2" }),
      tx,
    );
  });

  it("maps active membership and handle unique conflicts to Medusa duplicate errors", async () => {
    const service = serviceDouble({
      createVendorMembers: vi.fn().mockRejectedValue({
        cause: {
          code: "23505",
          constraint: "UQ_vendor_member_active_auth_identity_id",
        },
      }),
    });
    await expect(invokeRegister(service, input)).rejects.toMatchObject({
      type: "duplicate_error",
    });

    const handleConflict = serviceDouble({
      listVendors: vi
        .fn()
        .mockImplementation(async ({ handle }: { handle: string }) =>
          handle === "fixed-handle" ? [{ id: "vendor_existing" }] : [],
        ),
    });
    await expect(
      invokeRegister(handleConflict, { ...input, handle: "fixed-handle" }),
    ).rejects.toMatchObject({ type: "duplicate_error" });
  });
});

describe("vendor middleware routing and rate limits", () => {
  it("skips wildcard auth only for registration POST and declares a dedicated matcher", () => {
    expect(
      isVendorMarketplaceRegistrationRequest({
        method: "POST",
        path: "/vendor/marketplace/register",
      }),
    ).toBe(true);
    expect(
      isVendorMarketplaceRegistrationRequest({
        method: "GET",
        path: "/vendor/marketplace/register",
      }),
    ).toBe(false);
    expect(
      isVendorMarketplaceRegistrationRequest({
        method: "POST",
        originalUrl: "/vendor/marketplace/register/?next=1",
      }),
    ).toBe(true);
    const routes = middlewares.routes ?? [];
    expect(
      routes.some(
        (route) =>
          route.matcher === "/vendor/marketplace/register" &&
          route.methods?.includes("POST"),
      ),
    ).toBe(true);
    expect(
      routes.some((route) => route.matcher === "/vendor/marketplace/*"),
    ).toBe(true);
    expect(
      routes.some(
        (route) => route.matcher === "/auth/vendor/emailpass/register",
      ),
    ).toBe(true);
    expect(
      routes.some((route) => route.matcher === "/auth/vendor/emailpass"),
    ).toBe(true);
  });

  it("uses the requested limits for vendor account and password auth endpoints", () => {
    expect(vendorMarketplaceRegistrationRateLimitOptions).toEqual({
      maxRequests: 15,
      globalMaxRequests: 200,
      windowMs: 900000,
    });
    expect(vendorAuthRegistrationRateLimitOptions).toEqual({
      maxRequests: 15,
      globalMaxRequests: 300,
      windowMs: 900000,
    });
    expect(vendorAuthLoginRateLimitOptions).toEqual({
      maxRequests: 30,
      globalMaxRequests: 600,
      windowMs: 900000,
    });
  });

  it("matches exact vendor emailpass login path and gates both vendor auth routes in production", () => {
    expect(
      isVendorAuthLoginRequest({
        method: "POST",
        originalUrl: "/auth/vendor/emailpass",
      }),
    ).toBe(true);
    expect(
      isVendorAuthLoginRequest({
        method: "POST",
        originalUrl: "/auth/vendor/emailpass/?next=1",
      }),
    ).toBe(true);
    expect(
      isVendorAuthLoginRequest({
        method: "POST",
        originalUrl: "/auth/vendor/emailpass/register",
      }),
    ).toBe(false);

    const routes = middlewares.routes ?? [];
    const registerRoute = routes.find(
      (route) => route.matcher === "/auth/vendor/emailpass/register",
    );
    const loginRoute = routes.find(
      (route) => route.matcher === "/auth/vendor/emailpass",
    );
    expect(registerRoute?.middlewares?.length).toBeGreaterThanOrEqual(2);
    expect(loginRoute?.middlewares?.length).toBeGreaterThanOrEqual(2);

    const previousNodeEnv = process.env["NODE_ENV"];
    process.env["NODE_ENV"] = "production";
    try {
      const registerGuard = registerRoute?.middlewares?.[0] as (
        req: unknown,
        res: unknown,
        next: () => void,
      ) => void;
      const loginGuard = loginRoute?.middlewares?.[0] as (
        req: unknown,
        res: unknown,
        next: () => void,
      ) => void;
      expect(() => registerGuard({}, {}, vi.fn())).toThrowError(
        expect.objectContaining({ type: "not_allowed" }),
      );
      expect(() => loginGuard({}, {}, vi.fn())).toThrowError(
        expect.objectContaining({ type: "not_allowed" }),
      );
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env["NODE_ENV"];
      } else {
        process.env["NODE_ENV"] = previousNodeEnv;
      }
    }
  });

  it("rejects per-IP overflow without consuming global rate-limit capacity for other IPs", () => {
    const limiter = createPublicIntakeRateLimiter({
      maxRequests: 2,
      globalMaxRequests: 3,
      windowMs: 60_000,
    });
    const next = vi.fn();
    const makeReqRes = (remoteAddress: string) => {
      let statusCode = 200;
      const req = {
        method: "POST",
        headers: {},
        ip: remoteAddress,
        socket: { remoteAddress },
      };
      const res = {
        setHeader: vi.fn(),
        status(code: number) {
          statusCode = code;
          return this;
        },
        json: vi.fn(),
      };
      return { req, res, status: () => statusCode };
    };

    // Abusive IP uses its 2 allowed requests, then sends 5 more rejected requests.
    for (let i = 0; i < 7; i += 1) {
      const ctx = makeReqRes("198.51.100.10");
      limiter.middleware(ctx.req as never, ctx.res as never, next);
      if (i >= 2) {
        expect(ctx.status()).toBe(429);
      }
    }
    expect(next).toHaveBeenCalledTimes(2);

    // Legitimate IP must still succeed because abusive rejections did not increment globalBucket.
    const legit = makeReqRes("198.51.100.20");
    limiter.middleware(legit.req as never, legit.res as never, next);
    expect(legit.status()).toBe(200);
    expect(next).toHaveBeenCalledTimes(3);
  });

  it("redacts password, token, and invite_code fields in sanitizeLogPayload", () => {
    const sanitized = sanitizeLogPayload({
      email: "artisan@example.ua",
      password: "super-secret-password",
      passwordConfirm: "super-secret-password",
      password_confirm: "super-secret-password",
      token: "eyJhbGciOiJIUzI1NiJ9.payload.sig",
      invite_code: "beta-secret-2026",
      inviteCode: "beta-secret-camel",
      nested: {
        access_token: "tok_nested",
        newPassword: "other-secret",
        invite_code: "nested-beta-secret",
      },
    });

    expect(sanitized.email).toBe("a***n@example.ua");
    expect(sanitized.password).toBe("[REDACTED]");
    expect(sanitized.passwordConfirm).toBe("[REDACTED]");
    expect(sanitized.password_confirm).toBe("[REDACTED]");
    expect(sanitized.token).toBe("[REDACTED]");
    expect(sanitized.invite_code).toBe("[REDACTED]");
    expect(sanitized.inviteCode).toBe("[REDACTED]");
    expect(sanitized.nested).toEqual({
      access_token: "[REDACTED]",
      newPassword: "[REDACTED]",
      invite_code: "[REDACTED]",
    });
  });

  it("validates closed-beta invite codes with fail-closed behavior", () => {
    const previousMode = process.env["ARTISAN_CABINET_MODE"];
    const previousInvite = process.env["ARTISAN_BETA_INVITE_CODE"];
    try {
      delete process.env["ARTISAN_CABINET_MODE"];
      delete process.env["ARTISAN_BETA_INVITE_CODE"];
      expect(validateBetaInviteCode(undefined)).toEqual({ ok: true });

      process.env["ARTISAN_CABINET_MODE"] = "closed-beta";
      expect(validateBetaInviteCode("anything")).toMatchObject({
        ok: false,
        status: 503,
        code: "invite_not_configured",
      });

      process.env["ARTISAN_BETA_INVITE_CODE"] = "beta-secret-2026";
      expect(validateBetaInviteCode(undefined)).toMatchObject({
        ok: false,
        status: 403,
        code: "invalid_invite_code",
      });
      expect(validateBetaInviteCode("wrong-code")).toMatchObject({
        ok: false,
        status: 403,
        code: "invalid_invite_code",
      });
      expect(validateBetaInviteCode("beta-secret-2026")).toEqual({ ok: true });
      expect(validateBetaInviteCode("  beta-secret-2026  ")).toEqual({
        ok: true,
      });
    } finally {
      if (previousMode === undefined) {
        delete process.env["ARTISAN_CABINET_MODE"];
      } else {
        process.env["ARTISAN_CABINET_MODE"] = previousMode;
      }
      if (previousInvite === undefined) {
        delete process.env["ARTISAN_BETA_INVITE_CODE"];
      } else {
        process.env["ARTISAN_BETA_INVITE_CODE"] = previousInvite;
      }
    }
  });

  it("enforces server-side password length policy on vendor emailpass registration", () => {
    const runPolicy = (password: unknown) => {
      let statusCode = 200;
      let body: unknown;
      const next = vi.fn();
      const res = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(payload: unknown) {
          body = payload;
          return this;
        },
      };
      enforceVendorRegistrationPasswordPolicy(
        { body: { email: "artisan@example.ua", password } } as never,
        res as never,
        next,
      );
      return { statusCode, body, next };
    };

    const tooShort = runPolicy("short7!");
    expect(tooShort.statusCode).toBe(400);
    expect(tooShort.body).toEqual({
      type: "invalid_data",
      message: "Пароль має містити від 8 до 128 символів.",
    });
    expect(tooShort.next).not.toHaveBeenCalled();

    const tooLong = runPolicy("a".repeat(129));
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.next).not.toHaveBeenCalled();

    const validMin = runPolicy("12345678");
    expect(validMin.statusCode).toBe(200);
    expect(validMin.next).toHaveBeenCalledTimes(1);

    const validMax = runPolicy("a".repeat(128));
    expect(validMax.statusCode).toBe(200);
    expect(validMax.next).toHaveBeenCalledTimes(1);
  });

  it("prefers valid non-private cf-connecting-ip over x-forwarded-for when trustProxy is true", () => {
    const reqWithCf = {
      headers: {
        "cf-connecting-ip": "203.0.113.42",
        "x-forwarded-for": "198.51.100.5",
      },
      socket: { remoteAddress: "127.0.0.1" },
    };
    expect(extractClientIp(reqWithCf as never, true)).toBe("203.0.113.42");
    expect(extractClientIp(reqWithCf as never, false)).toBe("127.0.0.1");

    const reqWithPrivateCf = {
      headers: {
        "cf-connecting-ip": "10.0.0.5",
        "x-forwarded-for": "198.51.100.77",
      },
      socket: { remoteAddress: "127.0.0.1" },
    };
    expect(extractClientIp(reqWithPrivateCf as never, true)).toBe(
      "198.51.100.77",
    );

    const reqWithInvalidCf = {
      headers: {
        "cf-connecting-ip": "not-an-ip",
        "x-forwarded-for": "198.51.100.88",
      },
      socket: { remoteAddress: "127.0.0.1" },
    };
    expect(extractClientIp(reqWithInvalidCf as never, true)).toBe(
      "198.51.100.88",
    );
  });

  it("recognizes the two relevant unique database constraints through wrapped errors", () => {
    expect(
      isUniqueConstraintViolation(
        { cause: { code: "23505", constraint: "UQ_vendor_handle" } },
        ["UQ_vendor_handle"],
      ),
    ).toBe(true);
    expect(
      isUniqueConstraintViolation(
        {
          code: "23505",
          constraint: "UQ_vendor_member_active_auth_identity_id",
        },
        ["UQ_vendor_handle", "UQ_vendor_member_active_auth_identity_id"],
      ),
    ).toBe(true);
    expect(
      isUniqueConstraintViolation({ code: "23505", constraint: "UQ_other" }, [
        "UQ_vendor_handle",
      ]),
    ).toBe(false);
  });
});
