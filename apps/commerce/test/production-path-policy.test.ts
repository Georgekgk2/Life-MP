import { describe, expect, it } from "vitest";
import {
  canonicalPath,
  isProductionAdminPathAllowed,
  isProductionAuthRequestAllowed,
} from "../src/modules/marketplace/production-path-policy.js";

describe("production path policy", () => {
  describe("canonicalPath", () => {
    it("accepts single and multi-segment clean paths", () => {
      expect(canonicalPath("/admin")).toBe("/admin");
      expect(canonicalPath("/admin/marketplace/me")).toBe(
        "/admin/marketplace/me",
      );
      expect(
        canonicalPath("/admin/marketplace/artisan-applications/app_123/review"),
      ).toBe("/admin/marketplace/artisan-applications/app_123/review");
      expect(canonicalPath("/auth/vendor/emailpass/reset-password")).toBe(
        "/auth/vendor/emailpass/reset-password",
      );
    });

    it("strips query parameters", () => {
      expect(canonicalPath("/admin/marketplace/listings?state=submitted")).toBe(
        "/admin/marketplace/listings",
      );
      expect(canonicalPath("/admin/marketplace/me?foo=bar&baz=1")).toBe(
        "/admin/marketplace/me",
      );
    });

    it("rejects non-canonical paths", () => {
      expect(canonicalPath(undefined)).toBeNull();
      expect(canonicalPath("")).toBeNull();
      expect(canonicalPath("/")).toBeNull();
      expect(canonicalPath("admin/marketplace/me")).toBeNull();
      expect(canonicalPath("/admin/marketplace/me/")).toBeNull(); // trailing slash
      expect(canonicalPath("/admin//marketplace/me")).toBeNull(); // double slash
      expect(canonicalPath("//admin/marketplace/me")).toBeNull();
      expect(canonicalPath("/admin/../auth")).toBeNull(); // dot segment
      expect(canonicalPath("/admin/%2e%2e/auth")).toBeNull(); // encoded dot segment
      expect(canonicalPath("/admin/%20me")).toBeNull(); // percent encoded
      expect(
        canonicalPath("https://life-mp.pp.ua/admin/marketplace/me"),
      ).toBeNull(); // absolute url
    });
  });

  describe("isProductionAdminPathAllowed", () => {
    it("allows staff closed-beta endpoints when closedBeta is true", () => {
      expect(isProductionAdminPathAllowed("/admin/marketplace/me", true)).toBe(
        true,
      );
      expect(
        isProductionAdminPathAllowed(
          "/admin/marketplace/artisan-applications",
          true,
        ),
      ).toBe(true);
      expect(
        isProductionAdminPathAllowed(
          "/admin/marketplace/artisan-applications?status=pending",
          true,
        ),
      ).toBe(true);
      expect(
        isProductionAdminPathAllowed(
          "/admin/marketplace/artisan-applications/app_123/review",
          true,
        ),
      ).toBe(true);
      expect(
        isProductionAdminPathAllowed("/admin/marketplace/listings", true),
      ).toBe(true);
      expect(
        isProductionAdminPathAllowed(
          "/admin/marketplace/listings?state=submitted",
          true,
        ),
      ).toBe(true);
      expect(
        isProductionAdminPathAllowed(
          "/admin/marketplace/listings/lst_123/moderation",
          true,
        ),
      ).toBe(true);
    });

    it("denies all admin paths when closedBeta is false", () => {
      expect(isProductionAdminPathAllowed("/admin/marketplace/me", false)).toBe(
        false,
      );
      expect(
        isProductionAdminPathAllowed(
          "/admin/marketplace/artisan-applications",
          false,
        ),
      ).toBe(false);
      expect(
        isProductionAdminPathAllowed("/admin/marketplace/listings", false),
      ).toBe(false);
    });

    it("denies unwhitelisted admin marketplace routes even in closed-beta", () => {
      expect(
        isProductionAdminPathAllowed("/admin/marketplace/vendors", true),
      ).toBe(false);
      expect(
        isProductionAdminPathAllowed(
          "/admin/marketplace/verifications/123/review",
          true,
        ),
      ).toBe(false);
      expect(
        isProductionAdminPathAllowed("/admin/marketplace/reviews/123", true),
      ).toBe(false);
      expect(isProductionAdminPathAllowed("/admin/marketplace", true)).toBe(
        false,
      );
    });

    it("denies core Medusa admin endpoints", () => {
      expect(isProductionAdminPathAllowed("/admin/users", true)).toBe(false);
      expect(isProductionAdminPathAllowed("/admin/orders", true)).toBe(false);
      expect(isProductionAdminPathAllowed("/admin/products", true)).toBe(false);
      expect(isProductionAdminPathAllowed("/admin/auth", true)).toBe(false);
    });
  });

  describe("isProductionAuthRequestAllowed", () => {
    it("allows POST to vendor and staff auth paths in closed-beta", () => {
      expect(
        isProductionAuthRequestAllowed("POST", "/auth/user/emailpass", true),
      ).toBe(true);
      expect(
        isProductionAuthRequestAllowed("POST", "/auth/vendor/emailpass", true),
      ).toBe(true);
      expect(
        isProductionAuthRequestAllowed(
          "POST",
          "/auth/vendor/emailpass/register",
          true,
        ),
      ).toBe(true);
      expect(
        isProductionAuthRequestAllowed(
          "POST",
          "/auth/vendor/emailpass/reset-password",
          true,
        ),
      ).toBe(true);
      expect(
        isProductionAuthRequestAllowed(
          "POST",
          "/auth/vendor/emailpass/update",
          true,
        ),
      ).toBe(true);
    });

    it("denies non-POST methods to auth routes", () => {
      expect(
        isProductionAuthRequestAllowed("GET", "/auth/user/emailpass", true),
      ).toBe(false);
      expect(
        isProductionAuthRequestAllowed("GET", "/auth/vendor/emailpass", true),
      ).toBe(false);
    });

    it("denies user registration and password reset in production", () => {
      expect(
        isProductionAuthRequestAllowed(
          "POST",
          "/auth/user/emailpass/register",
          true,
        ),
      ).toBe(false);
      expect(
        isProductionAuthRequestAllowed(
          "POST",
          "/auth/user/emailpass/reset-password",
          true,
        ),
      ).toBe(false);
      expect(
        isProductionAuthRequestAllowed(
          "POST",
          "/auth/user/emailpass/update",
          true,
        ),
      ).toBe(false);
    });

    it("allows only the four customer emailpass routes in closed-beta", () => {
      for (const path of [
        "/auth/customer/emailpass",
        "/auth/customer/emailpass/register",
        "/auth/customer/emailpass/reset-password",
        "/auth/customer/emailpass/update",
      ]) {
        expect(isProductionAuthRequestAllowed("POST", path, true), path).toBe(
          true,
        );
      }
    });

    it("denies session, refresh, verification and other customer auth routes", () => {
      for (const path of [
        "/auth/session",
        "/auth/token/refresh",
        "/auth/customer/emailpass/verify",
        "/auth/customer/emailpass/register/extra",
        "/auth/customer/oauth",
        "/auth/customer/emailpass/",
      ]) {
        expect(isProductionAuthRequestAllowed("POST", path, true), path).toBe(
          false,
        );
      }
      // Customer login stays POST-only, like vendor and staff login.
      expect(
        isProductionAuthRequestAllowed("GET", "/auth/customer/emailpass", true),
      ).toBe(false);
      // The whole customer actor stays closed when closedBeta is false.
      expect(
        isProductionAuthRequestAllowed(
          "POST",
          "/auth/customer/emailpass",
          false,
        ),
      ).toBe(false);
    });

    it("denies everything when closedBeta is false", () => {
      expect(
        isProductionAuthRequestAllowed("POST", "/auth/user/emailpass", false),
      ).toBe(false);
      expect(
        isProductionAuthRequestAllowed("POST", "/auth/vendor/emailpass", false),
      ).toBe(false);
    });
  });
});
