import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isDeliverableEmail,
  readArtisanEmailConfig,
  readStorefrontPublicUrl,
  resendNotificationModules,
} from "../src/modules/resend-notification/config.js";
import {
  ResendEmailError,
  sendResendEmail,
} from "../src/modules/resend-notification/resend-client.js";
import { ResendNotificationProviderService } from "../src/modules/resend-notification/service.js";

describe("resend client and notification provider", () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  describe("config helpers", () => {
    it("validates storefront public URL protocol and loopback", () => {
      expect(
        readStorefrontPublicUrl({
          STOREFRONT_PUBLIC_URL: "https://life-mp.pp.ua",
        }),
      ).toBe("https://life-mp.pp.ua");
      expect(
        readStorefrontPublicUrl({
          STOREFRONT_PUBLIC_URL: "http://localhost:3000",
        }),
      ).toBe("http://localhost:3000");
      expect(
        readStorefrontPublicUrl({
          STOREFRONT_PUBLIC_URL: "http://127.0.0.1:3100",
        }),
      ).toBe("http://127.0.0.1:3100");
      expect(
        readStorefrontPublicUrl({
          STOREFRONT_PUBLIC_URL: "http://insecure-domain.ua",
        }),
      ).toBeNull();
      expect(
        readStorefrontPublicUrl({
          STOREFRONT_PUBLIC_URL: "not-a-valid-url",
        }),
      ).toBeNull();
    });

    it("returns null when any required email env is missing", () => {
      expect(readArtisanEmailConfig({})).toBeNull();
      expect(
        readArtisanEmailConfig({
          RESEND_API_KEY: "re_123",
          ARTISAN_EMAIL_FROM: "noreply@life.ua",
          // missing STOREFRONT_PUBLIC_URL
        }),
      ).toBeNull();
    });

    it("returns config when all required variables are set", () => {
      const config = readArtisanEmailConfig({
        RESEND_API_KEY: "re_123",
        ARTISAN_EMAIL_FROM: "ЛАЙФ <noreply@life.ua>",
        STOREFRONT_PUBLIC_URL: "https://life-mp.pp.ua",
      });
      expect(config).toEqual({
        apiKey: "re_123",
        from: "ЛАЙФ <noreply@life.ua>",
        storefrontUrl: "https://life-mp.pp.ua",
      });
    });

    it("registers notification modules only when Resend env is configured", () => {
      expect(resendNotificationModules({})).toEqual([]);
      const modules = resendNotificationModules({
        RESEND_API_KEY: "re_test",
        ARTISAN_EMAIL_FROM: "noreply@life.ua",
      });
      expect(modules.length).toBe(1);
      expect(modules[0]?.resolve).toBe("@medusajs/medusa/notification");
    });

    it("validates email addresses", () => {
      expect(isDeliverableEmail("artisan@example.ua")).toBe(true);
      expect(isDeliverableEmail("invalid-email")).toBe(false);
      expect(isDeliverableEmail(null)).toBe(false);
    });
  });

  describe("sendResendEmail", () => {
    it("successfully sends an email via Resend API", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ id: "msg_resend_123" }),
      });
      globalThis.fetch = mockFetch;

      const result = await sendResendEmail({
        apiKey: "re_test_key",
        from: "noreply@life.ua",
        to: "artisan@example.ua",
        subject: "Тестовий лист",
        html: "<p>Привіт</p>",
        text: "Привіт",
        idempotencyKey: "idem_key_1",
      });

      expect(result).toEqual({ id: "msg_resend_123" });
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.resend.com/emails");
      expect(options.method).toBe("POST");
      expect(options.headers).toMatchObject({
        Authorization: "Bearer re_test_key",
        "Content-Type": "application/json",
        "Idempotency-Key": "idem_key_1",
      });
      const parsedBody = JSON.parse(options.body as string);
      expect(parsedBody).toEqual({
        from: "noreply@life.ua",
        to: ["artisan@example.ua"],
        subject: "Тестовий лист",
        html: "<p>Привіт</p>",
        text: "Привіт",
      });
    });

    it("throws sanitized ResendEmailError on non-ok HTTP response", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        body: { cancel: async () => undefined },
      });

      await expect(
        sendResendEmail({
          apiKey: "re_test_key",
          from: "noreply@life.ua",
          to: "artisan@example.ua",
          subject: "Тест",
          html: "<p>Тест</p>",
          text: "Тест",
        }),
      ).rejects.toThrow(new ResendEmailError("resend_http_429"));
    });

    it("throws resend_timeout when request is aborted by timeout", async () => {
      const abortError = new Error("The operation was aborted");
      abortError.name = "TimeoutError";
      globalThis.fetch = vi.fn().mockRejectedValue(abortError);

      await expect(
        sendResendEmail({
          apiKey: "re_test_key",
          from: "noreply@life.ua",
          to: "artisan@example.ua",
          subject: "Тест",
          html: "<p>Тест</p>",
          text: "Тест",
        }),
      ).rejects.toThrow(new ResendEmailError("resend_timeout"));
    });

    it("throws resend_network_error on network failure", async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));

      await expect(
        sendResendEmail({
          apiKey: "re_test_key",
          from: "noreply@life.ua",
          to: "artisan@example.ua",
          subject: "Тест",
          html: "<p>Тест</p>",
          text: "Тест",
        }),
      ).rejects.toThrow(new ResendEmailError("resend_network_error"));
    });
  });

  describe("ResendNotificationProviderService", () => {
    it("throws unexpected state if Resend is not configured", async () => {
      delete process.env["RESEND_API_KEY"];
      const provider = new ResendNotificationProviderService();

      await expect(
        provider.send({
          to: "artisan@example.ua",
          channel: "email",
          template: "artisan-listing-approved",
          data: {},
        }),
      ).rejects.toThrow("resend_not_configured");
    });

    it("throws invalid data if template is unknown", async () => {
      process.env["RESEND_API_KEY"] = "re_test";
      process.env["ARTISAN_EMAIL_FROM"] = "noreply@life.ua";
      process.env["STOREFRONT_PUBLIC_URL"] = "https://life-mp.pp.ua";
      const provider = new ResendNotificationProviderService();

      await expect(
        provider.send({
          to: "artisan@example.ua",
          channel: "email",
          template: "unknown-template" as never,
          data: {},
        }),
      ).rejects.toThrow("resend_unknown_template");
    });

    it("delegates to sendResendEmail with rendered template", async () => {
      process.env["RESEND_API_KEY"] = "re_test";
      process.env["ARTISAN_EMAIL_FROM"] = "noreply@life.ua";
      process.env["STOREFRONT_PUBLIC_URL"] = "https://life-mp.pp.ua";

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ id: "msg_app_approved_1" }),
      });
      globalThis.fetch = mockFetch;

      const provider = new ResendNotificationProviderService();
      const result = await provider.send({
        to: "artisan@example.ua",
        channel: "email",
        template: "artisan-application-approved",
        data: {},
      });

      expect(result).toEqual({ id: "msg_app_approved_1" });
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const parsedBody = JSON.parse(
        (mockFetch.mock.calls[0] as [string, RequestInit])[1].body as string,
      );
      expect(parsedBody.html).toContain("Зареєструвати кабінет");
      expect(parsedBody.html).not.toContain("Код запрошення");
    });
  });
});
