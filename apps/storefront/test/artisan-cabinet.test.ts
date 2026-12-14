import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DELETE as listingDeleteRoute } from "../app/artisan/api/listings/[id]/route";
import { POST as listingSubmitRoute } from "../app/artisan/api/listings/[id]/submit/route";
import { POST as listingWithdrawRoute } from "../app/artisan/api/listings/[id]/withdraw/route";
import { POST as listingRestoreRoute } from "../app/artisan/api/listings/[id]/restore-published/route";
import { POST as loginRoute } from "../app/artisan/api/login/route";
import { POST as logoutRoute } from "../app/artisan/api/logout/route";
import { GET as profileGetRoute } from "../app/artisan/api/profile/route";
import { POST as registerRoute } from "../app/artisan/api/register/route";
import {
  canDelete,
  canEdit,
  canEditOrSubmit,
  canRestorePublished,
  canSubmit,
  getModerationVariantMessage,
} from "../src/components/artisan-listing-card";
import {
  ArtisanApiError,
  createArtisanListing,
  deleteArtisanListing,
  getArtisanListings,
  loginArtisan,
  logoutArtisan,
  registerArtisan,
  restorePublishedArtisanListing,
  submitArtisanListing,
  updateArtisanListing,
  updateArtisanProfile,
  withdrawArtisanListing,
} from "../src/lib/artisan-api";
import {
  ARTISAN_REG_COOKIE,
  ARTISAN_SESSION_COOKIE,
  buildForwardedIpHeaders,
} from "../src/lib/artisan-bff";
import { formatHryvnia } from "../src/formatters";
import {
  formatListingVariantItems,
  formatListingPrice,
  formatListingVariants,
  getSavedListingPrice,
} from "../src/lib/artisan-listing-display";
import {
  artisanListingSchema,
  artisanListingStateLabels,
  artisanLoginSchema,
  artisanProfileUpdateSchema,
  artisanInsightMetricsSchema,
  artisanRegisterSchema,
  normalizeArtisanListingDetails,
} from "../src/schema/artisan-cabinet";
import {
  vendorCategoryOptions,
  vendorProductSchema,
} from "../src/schema/vendor-product";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("artisan cabinet schemas", () => {
  it("keeps the profile_photo_missing metric from the commerce insights snapshot", () => {
    const parsed = artisanInsightMetricsSchema.parse({
      window_days: 30,
      profile: {
        summary_missing: false,
        location_missing: false,
        public_contacts_missing: true,
        profile_photo_missing: true,
      },
      listings: { total: 0, approved_public: 0, approved_without_media: 0 },
      inquiries_30d: {
        new_threads: 0,
        unread_threads: 0,
        completed_threads: 0,
      },
      reviews: { average_rating: null, review_count: 0 },
    });
    expect(parsed.profile.profile_photo_missing).toBe(true);
  });

  const validRegister = {
    email: "  Olena@Craft.UA  ",
    password: "StrongPassword123!",
    workshopName: "Майстерня «Глина та Світло»",
    displayName: "Олена Ковальчук",
    handle: "hlyna-ta-svitlo",
    location: "Львів",
    summary: "Створюємо авторську кераміку з натуральної глини.",
    inviteCode: "  LIFE-BETA-2026  ",
    acceptedTerms: true as const,
    acceptedPrivacy: true as const,
  };

  it("uses the commerce variant-label normalization and rejects malformed lists whole", () => {
    expect(
      normalizeArtisanListingDetails({
        price_variants: [{ label: " 30 мл ", price_uah: 500 }],
      }).price_variants?.[0]?.label,
    ).toBe("30 мл");
    expect(
      normalizeArtisanListingDetails({
        price_variants: [
          { label: "30 мл", price_uah: 500 },
          { label: "bad", price_uah: 1.5 },
        ],
      }).price_variants,
    ).toBeNull();
  });

  it("validates a complete registration payload and normalizes email/handle/inviteCode", () => {
    const result = artisanRegisterSchema.safeParse(validRegister);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.email).toBe("olena@craft.ua");
      expect(result.data.handle).toBe("hlyna-ta-svitlo");
      expect(result.data.inviteCode).toBe("LIFE-BETA-2026");
    }
  });

  it("rejects missing, too short, or too long inviteCode", () => {
    for (const badCode of ["", "  ", "AB", "X".repeat(129)]) {
      const res = artisanRegisterSchema.safeParse({
        ...validRegister,
        inviteCode: badCode,
      });
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.issues[0]?.path).toEqual(["inviteCode"]);
      }
    }
  });

  it("omits optional fields when empty strings are submitted", () => {
    const result = artisanRegisterSchema.safeParse({
      ...validRegister,
      handle: "   ",
      location: "",
      summary: "",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.handle).toBeUndefined();
      expect(result.data.location).toBeUndefined();
      expect(result.data.summary).toBeUndefined();
    }
  });

  it("rejects passwords outside the length limits and invalid handles", () => {
    for (const password of ["a".repeat(7), "a".repeat(129)]) {
      const res = artisanRegisterSchema.safeParse({
        ...validRegister,
        password,
      });
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.issues[0]?.path).toEqual(["password"]);
      }
    }

    for (const badHandle of [
      "ab",
      "-bad",
      "bad-",
      "Bad_Handle",
      "a".repeat(61),
    ]) {
      const res = artisanRegisterSchema.safeParse({
        ...validRegister,
        handle: badHandle,
      });
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.issues[0]?.path).toEqual(["handle"]);
      }
    }
  });

  it("validates login and profile update schemas", () => {
    expect(
      artisanLoginSchema.safeParse({
        email: "artisan@life.ua",
        password: "secret",
      }).success,
    ).toBe(true);
    expect(
      artisanLoginSchema.safeParse({ email: "invalid", password: "" }).success,
    ).toBe(false);

    expect(
      artisanProfileUpdateSchema.safeParse({
        displayName: "Тарас Гончар",
        location: "Опішня",
        summary: "Традиційне гончарство.",
      }).success,
    ).toBe(true);
    expect(
      artisanProfileUpdateSchema.safeParse({ displayName: "Т" }).success,
    ).toBe(false);
  });

  it("validates product and service listings with conditional fields", () => {
    const validProduct = artisanListingSchema.safeParse({
      type: "product",
      title: "Керамічна чашка «Ранок»",
      categorySlug: "dim",
      description:
        "Ручна робота з натуральної карпатської глини, покрита безпечною харчовою поливою.",
      priceUah: 520,
    });
    expect(validProduct.success).toBe(true);

    const invalidService = artisanListingSchema.safeParse({
      type: "service",
      title: "Майстер-клас із гончарства",
      categorySlug: "maisteria",
      description:
        "Практичне заняття за гончарним кругом для початківців із випалом виробів.",
      priceUah: 1200,
    });
    expect(invalidService.success).toBe(false);
    if (!invalidService.success) {
      const fields = invalidService.error.issues.map((i) => i.path[0]);
      expect(fields).toContain("serviceFormats");
      expect(fields).toContain("duration");
    }

    const validService = artisanListingSchema.safeParse({
      type: "service",
      title: "Майстер-клас із гончарства",
      categorySlug: "maisteria",
      description:
        "Практичне заняття за гончарним кругом для початківців із випалом виробів.",
      priceUah: 1200,
      serviceFormats: ["offline_studio", "online"],
      duration: "2 години",
      serviceParticipation: ["individual", "group"],
      minParticipants: 2,
      maxParticipants: 6,
      priceUnit: "per_person",
    });
    expect(validService.success).toBe(true);
    expect(artisanListingStateLabels.submitted).toBe("Надіслано на перевірку");
  });

  const listing = {
    title: "Ароматична олія",
    description: "Олія ручної роботи з натуральними ефірними оліями.",
    categorySlug: "svichky-i-aromaty",
  };

  it("accepts all twelve category selections in both product schemas", () => {
    expect(vendorCategoryOptions).toHaveLength(12);
    for (const { value } of vendorCategoryOptions) {
      expect(
        vendorProductSchema.shape.categorySlug.safeParse(value).success,
      ).toBe(true);
      expect(
        artisanListingSchema.safeParse({
          ...listing,
          categorySlug: value,
          priceUah: 250,
        }).success,
      ).toBe(true);
    }
  });

  it("derives the cheapest variant price and checks variant bounds", () => {
    const first = { label: "30 мл", priceUah: 500 };
    const variants = [first, { label: " 10 мл ", priceUah: 250 }];

    expect(
      artisanListingSchema.parse({ ...listing, priceVariants: variants }),
    ).toMatchObject({
      priceUah: 250,
      priceVariants: [first, { label: "10 мл", priceUah: 250 }],
    });
    expect(
      artisanListingSchema.parse({
        ...listing,
        priceUah: 1000,
        priceVariants: variants,
      }).priceUah,
    ).toBe(250);
    expect(
      artisanListingSchema.safeParse({ ...listing, priceVariants: [] }).success,
    ).toBe(false);
    for (const invalid of [
      [{ ...first, label: " " }],
      [{ ...first, label: "а".repeat(61) }],
      [{ ...first, priceUah: 0 }],
      [{ ...first, priceUah: 1.5 }],
      [{ ...first, priceUah: 100_001 }],
      [{ ...first, description: "а".repeat(501) }],
      Array.from({ length: 11 }, () => first),
    ]) {
      expect(
        artisanListingSchema.safeParse({ ...listing, priceVariants: invalid })
          .success,
      ).toBe(false);
    }
    expect(
      artisanListingSchema.parse({
        ...listing,
        priceVariants: [{ ...first, description: "а".repeat(500) }],
      }).priceVariants,
    ).toEqual([{ ...first, free: false, description: "а".repeat(500) }]);
    expect(
      artisanListingSchema.parse({
        ...listing,
        priceVariants: [{ label: "Пробне заняття", priceUah: 0, free: true }],
      }),
    ).toMatchObject({ priceUah: 0, priceVariants: [{ free: true }] });
    expect(
      artisanListingSchema.safeParse({
        ...listing,
        priceVariants: [{ label: "Пробне заняття", priceUah: 0, free: false }],
      }).success,
    ).toBe(false);
  });

  it("requires a service price, formats and duration, with optional group settings", () => {
    const service = {
      ...listing,
      type: "service",
      priceUah: 1000,
      serviceFormats: ["offline_studio", "online", "on_site"],
      duration: "а".repeat(80),
    };
    expect(artisanListingSchema.safeParse(service).success).toBe(true);
    expect(
      artisanListingSchema.safeParse({ ...service, serviceFormats: [] }).error
        ?.issues,
    ).toContainEqual(
      expect.objectContaining({
        path: ["serviceFormats"],
        message: "Оберіть хоча б один формат проведення",
      }),
    );
    for (const invalid of [
      { serviceFormats: ["invalid"] },
      { duration: "а".repeat(81) },
      { duration: "а" },
      { priceUah: undefined },
      { minParticipants: 0 },
      { maxParticipants: 201 },
      { minParticipants: 1.5 },
      { minParticipants: 6, maxParticipants: 2 },
      { serviceParticipation: ["invalid"] },
      { priceUnit: "invalid" },
    ]) {
      expect(
        artisanListingSchema.safeParse({ ...service, ...invalid }).success,
      ).toBe(false);
    }
  });
});

describe("artisan API client (/artisan/api/* BFF)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("registers via POST /artisan/api/register with invite_code and credentials include", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });

        if (url === "/artisan/api/register") {
          return jsonResponse(
            {
              vendor: {
                id: "vnd_1",
                handle: "hlyna-ta-svitlo",
                name: "Майстерня «Глина та Світло»",
                status: "pending",
              },
              profile: {
                id: "vprof_1",
                display_name: "Олена Ковальчук",
                summary: null,
                location: "Львів",
              },
              membership: { id: "vmem_1", role: "owner", active: true },
            },
            201,
          );
        }
        return jsonResponse({}, 404);
      },
    );

    vi.stubGlobal("fetch", fetchMock);

    const parsed = artisanRegisterSchema.parse({
      email: "olena@craft.ua",
      password: "StrongPassword123!",
      passwordConfirm: "StrongPassword123!",
      workshopName: "Майстерня «Глина та Світло»",
      displayName: "Олена Ковальчук",
      handle: "",
      location: "Львів",
      summary: "",
      inviteCode: "LIFE-BETA-2026",
      acceptedTerms: true,
      acceptedPrivacy: true,
    });

    const result = await registerArtisan(parsed);
    expect(result.vendor.id).toBe("vnd_1");
    expect(calls.map((c) => c.url)).toEqual(["/artisan/api/register"]);
    expect(calls[0]?.init?.credentials).toBe("include");

    const registerBody = JSON.parse(String(calls[0]?.init?.body)) as Record<
      string,
      unknown
    >;
    expect(registerBody).toEqual({
      email: "olena@craft.ua",
      password: "StrongPassword123!",
      workshop_name: "Майстерня «Глина та Світло»",
      display_name: "Олена Ковальчук",
      location: "Львів",
      invite_code: "LIFE-BETA-2026",
      accepted_terms: true,
      accepted_privacy_policy: true,
    });
    expect("handle" in registerBody).toBe(false);
    expect("use_pending_registration" in registerBody).toBe(false);
  });

  it("maps 403 invalid_invite_code on register to localized Ukrainian error with zero token exposure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { code: "invalid_invite_code", message: "Invalid invite code." },
          403,
        ),
      ),
    );

    const parsed = artisanRegisterSchema.parse({
      email: "olena@craft.ua",
      password: "StrongPassword123!",
      passwordConfirm: "StrongPassword123!",
      workshopName: "Майстерня «Глина та Світло»",
      displayName: "Олена Ковальчук",
      inviteCode: "WRONG-CODE",
      acceptedTerms: true,
      acceptedPrivacy: true,
    });

    let caught: unknown;
    try {
      await registerArtisan(parsed);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ArtisanApiError);
    const apiErr = caught as ArtisanApiError;
    expect(apiErr.status).toBe(403);
    expect(apiErr.code).toBe("invalid_invite_code");
    expect(apiErr.message).toBe(
      "Неправильний код запрошення. Якщо у вас ще немає коду — подайте заявку на сторінці «Стати майстром».",
    );
    expect("registrationToken" in apiErr).toBe(false);
  });

  it("maps 409 and 422 on register to conflict without exposing any token, and sends use_pending_registration on retry", async () => {
    for (const conflictStatus of [409, 422] as const) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse(
            { code: "conflict", message: "Handle already taken" },
            conflictStatus,
          ),
        ),
      );

      const parsed = artisanRegisterSchema.parse({
        email: "olena@craft.ua",
        password: "StrongPassword123!",
        passwordConfirm: "StrongPassword123!",
        workshopName: "Майстерня «Глина та Світло»",
        displayName: "Олена Ковальчук",
        handle: "taken-handle",
        location: "Львів",
        summary: "",
        inviteCode: "LIFE-BETA-2026",
        acceptedTerms: true,
        acceptedPrivacy: true,
      });

      let caught: unknown;
      try {
        await registerArtisan(parsed);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(ArtisanApiError);
      const apiErr = caught as ArtisanApiError;
      expect(apiErr.status).toBe(conflictStatus);
      expect(apiErr.code).toBe("conflict");
      expect(apiErr.message).toBe(
        "Така коротка адреса майстерні або профіль уже зайняті. Оберіть іншу адресу та спробуйте ще раз.",
      );
      expect("registrationToken" in apiErr).toBe(false);
    }

    const calls: { url: string; init: RequestInit | undefined }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return jsonResponse(
          {
            vendor: {
              id: "vnd_retry",
              handle: "new-handle",
              name: "Майстерня «Глина та Світло»",
              status: "pending",
            },
            profile: {
              id: "vprof_retry",
              display_name: "Олена Ковальчук",
              summary: null,
              location: "Львів",
            },
            membership: { id: "vmem_retry", role: "owner", active: true },
          },
          201,
        );
      }),
    );

    const parsedRetry = artisanRegisterSchema.parse({
      email: "olena@craft.ua",
      password: "StrongPassword123!",
      passwordConfirm: "StrongPassword123!",
      workshopName: "Майстерня «Глина та Світло»",
      displayName: "Олена Ковальчук",
      handle: "new-handle",
      location: "Львів",
      summary: "",
      inviteCode: "LIFE-BETA-2026",
      acceptedTerms: true,
      acceptedPrivacy: true,
    });

    const result = await registerArtisan(parsedRetry, {
      usePendingRegistration: true,
    });

    expect(result.vendor.handle).toBe("new-handle");
    expect(calls.map((c) => c.url)).toEqual(["/artisan/api/register"]);
    const retryBody = JSON.parse(String(calls[0]?.init?.body)) as Record<
      string,
      unknown
    >;
    expect(retryBody["use_pending_registration"]).toBe(true);
    expect(calls[0]?.init?.credentials).toBe("include");
  });

  it("maps 500 responses on login to safe localized Ukrainian errors without leaking internals", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ message: "SQLSTATE 42P01 internal detail" }, 500),
      ),
    );

    await expect(
      loginArtisan({ email: "a@b.ua", password: "password123" }),
    ).rejects.toMatchObject({
      name: "ArtisanApiError",
      status: 500,
      code: "server",
    });

    try {
      await loginArtisan({ email: "a@b.ua", password: "password123" });
    } catch (err) {
      expect(err).toBeInstanceOf(ArtisanApiError);
      expect((err as Error).message).not.toContain("SQLSTATE");
    }
  });

  it("uses /artisan/api/* for listings, profile, and logout with credentials include", async () => {
    const urls: string[] = [];
    const payloads: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        urls.push(url);
        expect(init?.credentials).toBe("include");

        if (init?.body) {
          payloads.push(
            JSON.parse(String(init.body)) as Record<string, unknown>,
          );
        }
        if (url === "/artisan/api/logout" && init?.method === "POST") {
          return jsonResponse({ ok: true }, 200);
        }
        if (url === "/artisan/api/profile") {
          return jsonResponse({
            vendor: { id: "v1", handle: "h1", name: "W1", status: "active" },
            profile: {
              id: "p1",
              display_name: "Updated",
              summary: null,
              location: null,
            },
            membership: { id: "m1", role: "owner", active: true },
          });
        }
        return jsonResponse(
          {
            listing: {
              id: "lst_1",
              vendor_id: "v1",
              title: "Test",
              description: "Long enough description for test listing.",
              listing_type: "product",
              category_slug: "dim",
              price_uah: 500,
              service_format: null,
              duration: null,
              state: url.endsWith("/submit") ? "submitted" : "draft",
            },
          },
          url === "/artisan/api/listings" ? 201 : 200,
        );
      }),
    );

    await createArtisanListing({
      type: "product",
      title: "Чашка",
      categorySlug: "dim",
      description: "Керамічна чашка ручної роботи з натуральної глини.",
      priceUah: 450,
    });
    expect("service_format" in (payloads[0] ?? {})).toBe(false);
    expect("duration" in (payloads[0] ?? {})).toBe(false);
    expect(payloads[0]?.["price_variants"]).toBeNull();

    await updateArtisanListing("lst_1", {
      type: "service",
      title: "Майстер-клас",
      categorySlug: "maisteria",
      description: "Практичний майстер-клас із гончарства у нашій майстерні.",
      priceUah: 1200,
      serviceFormats: ["offline_studio", "online"],
      duration: "2 години",
      serviceParticipation: ["individual", "group"],
      minParticipants: 2,
      maxParticipants: 6,
      priceUnit: "per_person",
    });
    expect(payloads[1]).toMatchObject({
      listing_type: "service",
      service_format: "offline_studio",
      service_formats: ["offline_studio", "online"],
      duration: "2 години",
      service_participation: ["individual", "group"],
      min_participants: 2,
      max_participants: 6,
      price_unit: "per_person",
    });
    expect(payloads[1]?.["price_variants"]).toBeNull();

    const submitted = await submitArtisanListing("lst_1");
    expect(submitted.state).toBe("submitted");

    await updateArtisanProfile({
      displayName: "Updated",
      location: undefined,
      summary: undefined,
    });
    await logoutArtisan();

    expect(urls).toEqual([
      "/artisan/api/listings",
      "/artisan/api/listings/lst_1",
      "/artisan/api/listings/lst_1/submit",
      "/artisan/api/profile",
      "/artisan/api/logout",
    ]);
  });

  it("sends snake_case product variants with the derived base price", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) =>
        jsonResponse({
          listing: { id: "lst_variants", ...JSON.parse(String(init?.body)) },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const product = artisanListingSchema.parse({
      title: "Ароматична олія",
      categorySlug: "svichky-i-aromaty",
      description: "Олія ручної роботи з натуральними ефірними оліями.",
      priceVariants: [
        { label: "30 мл", priceUah: 500 },
        { label: "10 мл", priceUah: 250 },
      ],
    });
    const saved = await createArtisanListing(product);
    const variants = [
      { label: "30 мл", price_uah: 500, free: false, description: null },
      { label: "10 мл", price_uah: 250, free: false, description: null },
    ];
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)),
    ).toMatchObject({
      listing_type: "product",
      price_uah: 250,
      price_variants: variants,
    });
    expect(saved.price_variants).toEqual(variants);
  });

  it("sends a free price variant as explicit zero and displays it as free", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) =>
        jsonResponse({
          listing: { id: "lst_free", ...JSON.parse(String(init?.body)) },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const input = artisanListingSchema.parse({
      title: "Перше знайомство",
      categorySlug: "maisteria",
      description: "Коротке вступне заняття для знайомства з форматом роботи.",
      priceVariants: [
        { label: "Знайомство", priceUah: 0, free: true },
        { label: "Повне заняття", priceUah: 800, free: false },
      ],
    });
    const saved = await createArtisanListing(input);
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)),
    ).toMatchObject({
      price_uah: 0,
      price_variants: [
        { label: "Знайомство", price_uah: 0, free: true },
        { label: "Повне заняття", price_uah: 800, free: false },
      ],
    });
    expect(formatListingPrice(saved)).toBe("від 0 ₴");
    expect(getSavedListingPrice(saved)).toEqual({
      priceUah: 0,
      priceOnRequest: false,
      priceLabel: "від 0 ₴",
    });
    expect(
      formatListingPrice({
        ...saved,
        price_variants: [{ label: "Знайомство", price_uah: 0, free: true }],
      }),
    ).toBe("Безкоштовно");
    expect(formatListingVariantItems(saved)).toEqual([
      "Знайомство — Безкоштовно",
      `Повне заняття — ${formatHryvnia(800)}`,
    ]);
  });

  it("sends and displays service price variants", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) =>
        jsonResponse({
          listing: { id: "lst_training", ...JSON.parse(String(init?.body)) },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const input = {
      type: "service",
      title: "Онлайн-тренування",
      categorySlug: "maisteria",
      description: "Регулярні онлайн-тренування у невеликій групі.",
      serviceFormats: ["online"],
      duration: "1 година",
      priceUnit: "per_person",
    };
    expect(artisanListingSchema.safeParse(input).success).toBe(false);

    const saved = await createArtisanListing(
      artisanListingSchema.parse({
        ...input,
        priceVariants: [
          { label: "3 місяці", priceUah: 2700 },
          { label: "1 місяць", priceUah: 1000 },
        ],
      }),
    );
    expect(saved).toMatchObject({
      price_uah: 1000,
      price_variants: [
        { label: "3 місяці", price_uah: 2700 },
        { label: "1 місяць", price_uah: 1000 },
      ],
    });
    expect(formatListingPrice(saved)).toBe(
      `від ${formatHryvnia(1000)} / за 1 людину`,
    );
    expect(formatListingVariants(saved)).toContain("3 місяці — ");
    expect(formatListingVariantItems(saved)).toEqual([
      `3 місяці — ${formatHryvnia(2700)}`,
      `1 місяць — ${formatHryvnia(1000)}`,
    ]);
  });

  it("prefers service_formats arrays, including empty arrays, and falls back to the legacy format", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          listings: [
            {
              service_formats: ["online", "on_site"],
              service_format: "offline_studio",
            },
            { service_formats: [], service_format: "offline_studio" },
            { service_format: "online" },
            { service_format: null, service_formats: null },
          ],
        }),
      ),
    );
    const { listings } = await getArtisanListings();
    expect(listings.map((item) => item.service_formats)).toEqual([
      ["online", "on_site"],
      [],
      ["online"],
      [],
    ]);
  });
});

describe("artisan BFF route handlers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("forwards Cloudflare and X-Forwarded-For IP headers", () => {
    const req = new Request("http://localhost:3100/artisan/api/login", {
      headers: {
        "cf-connecting-ip": "203.0.113.10",
        "x-forwarded-for": "203.0.113.10, 10.0.0.1",
      },
    });
    expect(buildForwardedIpHeaders(req)).toEqual({
      "cf-connecting-ip": "203.0.113.10",
      "x-forwarded-for": "203.0.113.10, 10.0.0.1",
    });
  });

  it("sets HttpOnly reg cookie on 403/409 without leaking regToken in JSON, and reuses it on retry", async () => {
    const upstreamCalls: { url: string; auth: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        upstreamCalls.push({ url, auth: headers.get("authorization") });

        if (url.endsWith("/auth/vendor/emailpass/register")) {
          return jsonResponse({ token: "secret-reg-jwt-123" }, 200);
        }
        if (url.endsWith("/vendor/marketplace/register")) {
          const parsedBody = JSON.parse(String(init?.body)) as Record<
            string,
            unknown
          >;
          if (parsedBody["invite_code"] === "BAD-CODE") {
            return jsonResponse({ message: "Forbidden" }, 403);
          }
          return jsonResponse(
            {
              vendor: { id: "v1", handle: "h1", name: "W1", status: "pending" },
              profile: {
                id: "p1",
                display_name: "Олена",
                summary: null,
                location: null,
              },
              membership: { id: "m1", role: "owner", active: true },
            },
            201,
          );
        }
        if (url.endsWith("/auth/vendor/emailpass")) {
          return jsonResponse({ token: "secret-session-jwt-456" }, 200);
        }
        return jsonResponse({}, 404);
      }),
    );

    const firstReq = new NextRequest(
      "http://localhost:3100/artisan/api/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "olena@craft.ua",
          password: "StrongPassword123!",
          workshop_name: "Майстерня",
          display_name: "Олена",
          invite_code: "BAD-CODE",
          accepted_terms: true,
          accepted_privacy_policy: true,
        }),
      },
    );

    const firstRes = await registerRoute(firstReq);
    expect(firstRes.status).toBe(403);
    const firstBodyText = await firstRes.text();
    expect(firstBodyText).not.toContain("secret-reg-jwt-123");
    expect(JSON.parse(firstBodyText)).toMatchObject({
      code: "invalid_invite_code",
    });
    const regCookie = firstRes.cookies.get(ARTISAN_REG_COOKIE);
    expect(regCookie?.value).toBe("secret-reg-jwt-123");
    expect(regCookie?.httpOnly).toBe(true);
    expect(regCookie?.path).toBe("/artisan/api/register");

    const retryReq = new NextRequest(
      "http://localhost:3100/artisan/api/register",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${ARTISAN_REG_COOKIE}=secret-reg-jwt-123`,
        },
        body: JSON.stringify({
          email: "olena@craft.ua",
          password: "StrongPassword123!",
          workshop_name: "Майстерня",
          display_name: "Олена",
          invite_code: "LIFE-BETA-2026",
          accepted_terms: true,
          accepted_privacy_policy: true,
          use_pending_registration: true,
        }),
      },
    );

    const retryRes = await registerRoute(retryReq);
    expect(retryRes.status).toBe(201);
    const retryBodyText = await retryRes.text();
    expect(retryBodyText).not.toContain("secret-session-jwt-456");
    expect(retryBodyText).not.toContain("secret-reg-jwt-123");

    const sessionCookie = retryRes.cookies.get(ARTISAN_SESSION_COOKIE);
    expect(sessionCookie?.value).toBe("secret-session-jwt-456");
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.path).toBe("/artisan");

    const clearedRegCookie = retryRes.cookies.get(ARTISAN_REG_COOKIE);
    expect(clearedRegCookie?.maxAge).toBe(0);

    // Step 1 (/auth/vendor/emailpass/register) was only called once across both requests
    const step1Calls = upstreamCalls.filter((c) =>
      c.url.endsWith("/auth/vendor/emailpass/register"),
    );
    expect(step1Calls).toHaveLength(1);
  });

  it("sets session cookie on login, rejects missing cookie on profile, and clears cookies on logout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/auth/vendor/emailpass")) {
          return jsonResponse({ token: "login-jwt-789" }, 200);
        }
        if (url.endsWith("/vendor/marketplace/profile")) {
          return jsonResponse({
            vendor: { id: "v1", handle: "h1", name: "W1", status: "active" },
            profile: {
              id: "p1",
              display_name: "Олена",
              summary: null,
              location: null,
            },
            membership: { id: "m1", role: "owner", active: true },
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    const loginReq = new NextRequest(
      "http://localhost:3100/artisan/api/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "olena@craft.ua",
          password: "StrongPassword123!",
        }),
      },
    );
    const loginRes = await loginRoute(loginReq);
    expect(loginRes.status).toBe(200);
    expect(loginRes.cookies.get(ARTISAN_SESSION_COOKIE)?.value).toBe(
      "login-jwt-789",
    );

    const unauthProfileReq = new NextRequest(
      "http://localhost:3100/artisan/api/profile",
      { method: "GET" },
    );
    const unauthProfileRes = await profileGetRoute(unauthProfileReq);
    expect(unauthProfileRes.status).toBe(401);

    const logoutRes = await logoutRoute();
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.cookies.get(ARTISAN_SESSION_COOKIE)?.maxAge).toBe(0);
    expect(logoutRes.cookies.get(ARTISAN_REG_COOKIE)?.maxAge).toBe(0);
  });

  it("checks canEdit, canSubmit, and canDelete guards correctly across all states", () => {
    expect(canEdit("draft")).toBe(true);
    expect(canEdit("changes_requested")).toBe(true);
    expect(canEdit("approved")).toBe(true);
    expect(canEdit("submitted")).toBe(false);
    expect(canEdit("under_review")).toBe(false);
    expect(canEdit("rejected")).toBe(false);
    expect(canEdit("archived")).toBe(false);

    expect(canSubmit("draft")).toBe(true);
    expect(canSubmit("changes_requested")).toBe(true);
    expect(canSubmit("approved")).toBe(false);
    expect(canSubmit("submitted")).toBe(false);
    expect(canSubmit("under_review")).toBe(false);
    expect(canSubmit("rejected")).toBe(false);
    expect(canSubmit("archived")).toBe(false);

    expect(canDelete("draft")).toBe(true);
    expect(canDelete("changes_requested")).toBe(true);
    expect(canDelete("submitted")).toBe(true);
    expect(canDelete("approved")).toBe(true);
    expect(canDelete("rejected")).toBe(true);
    expect(canDelete("archived")).toBe(false);

    expect(canRestorePublished("draft", true)).toBe(true);
    expect(canRestorePublished("changes_requested", true)).toBe(true);
    expect(canRestorePublished("rejected", true)).toBe(false);
    expect(canRestorePublished("approved", true)).toBe(false);
    expect(canRestorePublished("draft", false)).toBe(false);

    expect(canEditOrSubmit("draft")).toBe(true);
    expect(canEditOrSubmit("approved")).toBe(true);
    expect(canEditOrSubmit("submitted")).toBe(false);
  });

  it("explains when a moderation note refers to a variant that was changed or removed", () => {
    const rationale = "Варіант №2 — Великий\nДодайте розміри.";
    expect(
      getModerationVariantMessage(rationale, [
        { label: "Великий" },
        { label: "Малий" },
      ]),
    ).toBe("Стосується варіанта: Великий");
    expect(getModerationVariantMessage(rationale, [{ label: "Малий" }])).toBe(
      "Варіант, до якого є зауваження, змінено або видалено.",
    );
    expect(getModerationVariantMessage("Загальне зауваження", [])).toBeNull();
  });

  it("calls deleteArtisanListing with DELETE method and handles errors", async () => {
    let calledMethod = "";
    let calledUrl = "";
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        calledUrl = String(input);
        calledMethod = init?.method ?? "GET";
        return jsonResponse({ deleted: true, id: "lst_del_1" });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    await deleteArtisanListing({
      id: "lst_del_1",
      updated_at: "2026-12-13T10:00:00.000Z",
    });
    expect(calledMethod).toBe("DELETE");
    expect(calledUrl).toBe("/artisan/api/listings/lst_del_1");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      expected_updated_at: "2026-12-13T10:00:00.000Z",
    });

    await expect(
      deleteArtisanListing({ id: "lst_missing_version" }),
    ).rejects.toMatchObject({
      status: 409,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "Not found" }, 404)),
    );
    await expect(
      deleteArtisanListing({
        id: "missing",
        updated_at: "2026-12-13T10:00:00.000Z",
      }),
    ).rejects.toThrow();
  });

  it("gives submission enough time for the bounded moderation deadline", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => jsonResponse({ listing: { state: "submitted" } })),
      );
      await submitArtisanListing("lst_1");
      expect(timeout).toHaveBeenCalledWith(125_000);
      const request = new NextRequest(
        "http://localhost:3100/artisan/api/listings/lst_1/submit",
        {
          method: "POST",
          headers: {
            cookie: `${ARTISAN_SESSION_COOKIE}=mock`,
            origin: "http://localhost:3100",
          },
        },
      );
      const result = await listingSubmitRoute(request, {
        params: Promise.resolve({ id: "lst_1" }),
      });
      expect(result.status).toBe(200);
      expect(timeout).toHaveBeenCalledWith(120_000);
    } finally {
      timeout.mockRestore();
    }
  });

  it("sends revision-guarded restore and withdrawal requests through the BFF", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), ...(init ? { init } : {}) });
        return jsonResponse({ listing: { id: "lst_1", state: "draft" } });
      }),
    );
    const listing = { id: "lst_1", updated_at: "2026-12-13T10:00:00.000Z" };
    await withdrawArtisanListing(listing);
    await restorePublishedArtisanListing(listing);
    expect(calls.map(({ url, init }) => [url, init?.method])).toEqual([
      ["/artisan/api/listings/lst_1/withdraw", "POST"],
      ["/artisan/api/listings/lst_1/restore-published", "POST"],
    ]);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      expected_updated_at: listing.updated_at,
    });
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({
      expected_updated_at: listing.updated_at,
    });
  });

  it("authorizes restore and withdrawal BFF routes and forwards the revision token", async () => {
    const previousBackend = process.env["MEDUSA_BACKEND_URL"];
    process.env["MEDUSA_BACKEND_URL"] = "http://mock-commerce:9000";
    try {
      const calls: { url: string; body: string; authorization: string }[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          calls.push({
            url: String(input),
            body: String(init?.body),
            authorization:
              (init?.headers as Record<string, string>)?.["Authorization"] ??
              "",
          });
          return jsonResponse({ listing: { id: "lst_1", state: "draft" } });
        }),
      );
      const body = JSON.stringify({
        expected_updated_at: "2026-12-13T10:00:00.000Z",
      });
      const routes = [
        {
          route: listingWithdrawRoute,
          path: "withdraw",
        },
        {
          route: listingRestoreRoute,
          path: "restore-published",
        },
      ];
      for (const { route, path } of routes) {
        const request = new NextRequest(
          `http://localhost:3100/artisan/api/listings/lst_1/${path}`,
          {
            method: "POST",
            headers: {
              cookie: `${ARTISAN_SESSION_COOKIE}=token-xyz`,
              origin: "http://localhost:3100",
              "content-type": "application/json",
            },
            body,
          },
        );
        const response = await route(request, {
          params: Promise.resolve({ id: "lst_1" }),
        });
        expect(response.status).toBe(200);
      }
      expect(calls).toEqual([
        {
          url: "http://mock-commerce:9000/vendor/marketplace/listings/lst_1/withdraw",
          body,
          authorization: "Bearer token-xyz",
        },
        {
          url: "http://mock-commerce:9000/vendor/marketplace/listings/lst_1/restore-published",
          body,
          authorization: "Bearer token-xyz",
        },
      ]);
    } finally {
      if (previousBackend === undefined)
        delete process.env["MEDUSA_BACKEND_URL"];
      else process.env["MEDUSA_BACKEND_URL"] = previousBackend;
    }
  });

  it("proxies DELETE listing requests through BFF route with authentication", async () => {
    const unauthReq = new NextRequest(
      "http://localhost:3100/artisan/api/listings/lst_1",
      { method: "DELETE" },
    );
    const unauthRes = await listingDeleteRoute(unauthReq, {
      params: Promise.resolve({ id: "lst_1" }),
    });
    expect(unauthRes.status).toBe(401);

    const prevCommerce = process.env["MEDUSA_BACKEND_URL"];
    process.env["MEDUSA_BACKEND_URL"] = "http://mock-commerce:9000";
    try {
      let forwardedUrl = "";
      let forwardedMethod = "";
      let authHeader = "";
      let forwardedBody = "";
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          forwardedUrl = String(input);
          forwardedMethod = init?.method ?? "";
          forwardedBody = String(init?.body ?? "");
          authHeader =
            (init?.headers as Record<string, string>)?.["Authorization"] ?? "";
          return jsonResponse({ deleted: true, id: "lst_1" });
        }),
      );

      const authReq = new NextRequest(
        "http://localhost:3100/artisan/api/listings/lst_1",
        {
          method: "DELETE",
          headers: {
            cookie: `${ARTISAN_SESSION_COOKIE}=token-xyz`,
            origin: "http://localhost:3100",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            expected_updated_at: "2026-12-13T10:00:00.000Z",
          }),
        },
      );
      const authRes = await listingDeleteRoute(authReq, {
        params: Promise.resolve({ id: "lst_1" }),
      });
      expect(authRes.status).toBe(200);
      expect(forwardedMethod).toBe("DELETE");
      expect(forwardedUrl).toBe(
        "http://mock-commerce:9000/vendor/marketplace/listings/lst_1",
      );
      expect(JSON.parse(forwardedBody)).toEqual({
        expected_updated_at: "2026-12-13T10:00:00.000Z",
      });
      expect(authHeader).toBe("Bearer token-xyz");
    } finally {
      process.env["MEDUSA_BACKEND_URL"] = prevCommerce;
    }
  });
});
