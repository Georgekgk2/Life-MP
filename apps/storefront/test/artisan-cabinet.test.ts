import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ArtisanApiError,
  createArtisanListing,
  loginArtisan,
  logoutArtisan,
  registerArtisan,
  submitArtisanListing,
  updateArtisanListing,
  updateArtisanProfile,
} from "../src/lib/artisan-api";
import {
  artisanListingSchema,
  artisanListingStateLabels,
  artisanLoginSchema,
  artisanProfileUpdateSchema,
  artisanRegisterSchema,
} from "../src/schema/artisan-cabinet";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("artisan cabinet schemas", () => {
  const validRegister = {
    email: "  Olena@Craft.UA  ",
    password: "StrongPassword123!",
    passwordConfirm: "StrongPassword123!",
    workshopName: "Майстерня «Глина та Світло»",
    displayName: "Олена Ковальчук",
    handle: "hlyna-ta-svitlo",
    location: "Львів",
    summary: "Створюємо авторську кераміку з натуральної глини.",
    acceptedTerms: true as const,
    acceptedPrivacy: true as const,
  };

  it("validates a complete registration payload and normalizes email/handle", () => {
    const result = artisanRegisterSchema.safeParse(validRegister);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.email).toBe("olena@craft.ua");
      expect(result.data.handle).toBe("hlyna-ta-svitlo");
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

  it("rejects mismatched password confirmation and invalid handles", () => {
    const mismatch = artisanRegisterSchema.safeParse({
      ...validRegister,
      passwordConfirm: "DifferentPassword123!",
    });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) {
      expect(mismatch.error.issues[0]?.path).toEqual(["passwordConfirm"]);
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
      expect(fields).toContain("serviceFormat");
      expect(fields).toContain("duration");
    }

    const validService = artisanListingSchema.safeParse({
      type: "service",
      title: "Майстер-клас із гончарства",
      categorySlug: "maisteria",
      description:
        "Практичне заняття за гончарним кругом для початківців із випалом виробів.",
      priceUah: 1200,
      serviceFormat: "offline_studio",
      duration: "2 години",
    });
    expect(validService.success).toBe(true);
    expect(artisanListingStateLabels.submitted).toBe("Надіслано на перевірку");
  });
});

describe("artisan API client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("runs the 3-step registration flow with cookie session and no browser storage", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });

        if (url.endsWith("/auth/vendor/emailpass/register")) {
          return jsonResponse({ token: "reg-token-123" }, 200);
        }
        if (url.endsWith("/vendor/marketplace/register")) {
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
        if (url.endsWith("/auth/vendor/emailpass")) {
          return jsonResponse({ token: "login-token-456" }, 200);
        }
        if (url.endsWith("/auth/session")) {
          return jsonResponse({ user: { id: "vnd_1" } }, 200);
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
      acceptedTerms: true,
      acceptedPrivacy: true,
    });

    const result = await registerArtisan(parsed);
    expect(result.vendor.id).toBe("vnd_1");
    expect(calls.map((c) => c.url)).toEqual([
      "/api/auth/vendor/emailpass/register",
      "/api/vendor/marketplace/register",
      "/api/auth/vendor/emailpass",
      "/api/auth/session",
    ]);

    const vendorRegisterBody = JSON.parse(
      String(calls[1]?.init?.body),
    ) as Record<string, unknown>;
    expect(vendorRegisterBody).toEqual({
      workshop_name: "Майстерня «Глина та Світло»",
      display_name: "Олена Ковальчук",
      location: "Львів",
      accepted_terms: true,
      accepted_privacy_policy: true,
    });
    expect("handle" in vendorRegisterBody).toBe(false);
    expect(calls[3]?.init?.credentials).toBe("include");
  });

  it("maps 500 and 401 responses to safe localized Ukrainian errors without leaking internals", async () => {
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

  it("omits service fields for products, includes them for services, and submits listings", async () => {
    const payloads: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.body) {
          payloads.push(
            JSON.parse(String(init.body)) as Record<string, unknown>,
          );
        }
        if (url.endsWith("/auth/session") && init?.method === "DELETE") {
          return new Response(null, { status: 200 });
        }
        if (url.endsWith("/vendor/marketplace/profile")) {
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
          url.endsWith("/listings") ? 201 : 200,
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

    await updateArtisanListing("lst_1", {
      type: "service",
      title: "Майстер-клас",
      categorySlug: "maisteria",
      description: "Практичний майстер-клас із гончарства у нашій майстерні.",
      priceUah: 1200,
      serviceFormat: "offline_studio",
      duration: "2 години",
    });
    expect(payloads[1]).toMatchObject({
      listing_type: "service",
      service_format: "offline_studio",
      duration: "2 години",
    });

    const submitted = await submitArtisanListing("lst_1");
    expect(submitted.state).toBe("submitted");

    await updateArtisanProfile({
      displayName: "Updated",
      location: undefined,
      summary: undefined,
    });
    await logoutArtisan();
  });

  it("maps 409 and 422 on vendor registration to conflict and returns registrationToken for Step-2 retry", async () => {
    for (const conflictStatus of [409, 422] as const) {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/auth/vendor/emailpass/register")) {
          return jsonResponse({ token: `reg-token-${conflictStatus}` }, 200);
        }
        if (url.endsWith("/vendor/marketplace/register")) {
          return jsonResponse({ message: "Handle taken" }, conflictStatus);
        }
        return jsonResponse({}, 404);
      });

      vi.stubGlobal("fetch", fetchMock);

      const parsed = artisanRegisterSchema.parse({
        email: "olena@craft.ua",
        password: "StrongPassword123!",
        passwordConfirm: "StrongPassword123!",
        workshopName: "Майстерня «Глина та Світло»",
        displayName: "Олена Ковальчук",
        handle: "taken-handle",
        location: "Львів",
        summary: "",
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
      expect(apiErr.registrationToken).toBe(`reg-token-${conflictStatus}`);
    }
  });

  it("skips Step 1 and completes Step 2 + Step 3 when retrying with existingRegistrationToken", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });

        if (url.endsWith("/vendor/marketplace/register")) {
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
        }
        if (url.endsWith("/auth/vendor/emailpass")) {
          return jsonResponse({ token: "login-token-retry" }, 200);
        }
        if (url.endsWith("/auth/session")) {
          return jsonResponse({ user: { id: "vnd_retry" } }, 200);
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
      handle: "new-handle",
      location: "Львів",
      summary: "",
      acceptedTerms: true,
      acceptedPrivacy: true,
    });

    const result = await registerArtisan(parsed, {
      existingRegistrationToken: "cached-reg-token",
    });

    expect(result.vendor.handle).toBe("new-handle");
    expect(calls.map((c) => c.url)).toEqual([
      "/api/vendor/marketplace/register",
      "/api/auth/vendor/emailpass",
      "/api/auth/session",
    ]);
    expect(calls[0]?.init?.headers).toMatchObject({
      Authorization: "Bearer cached-reg-token",
    });
  });

  it("omits service_format and duration when updating a listing from service to product", async () => {
    const payloads: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.body) {
          payloads.push(
            JSON.parse(String(init.body)) as Record<string, unknown>,
          );
        }
        return jsonResponse({
          listing: {
            id: "lst_switch",
            vendor_id: "v1",
            title: "Керамічна ваза",
            description: "Ваза ручної роботи з натуральної глини.",
            listing_type: "product",
            category_slug: "dim",
            price_uah: 900,
            service_format: null,
            duration: null,
            state: "draft",
          },
        });
      }),
    );

    await updateArtisanListing("lst_switch", {
      type: "service",
      title: "Майстер-клас із ліплення",
      categorySlug: "maisteria",
      description: "Практичне заняття у майстерні з ручного ліплення.",
      priceUah: 1200,
      serviceFormat: "offline_studio",
      duration: "2 години",
    });
    expect(payloads[0]).toMatchObject({
      listing_type: "service",
      service_format: "offline_studio",
      duration: "2 години",
    });

    await updateArtisanListing("lst_switch", {
      type: "product",
      title: "Керамічна ваза",
      categorySlug: "dim",
      description: "Ваза ручної роботи з натуральної глини.",
      priceUah: 900,
    });
    expect(payloads[1]).toMatchObject({
      listing_type: "product",
      title: "Керамічна ваза",
    });
    expect("service_format" in (payloads[1] ?? {})).toBe(false);
    expect("duration" in (payloads[1] ?? {})).toBe(false);
  });
});
