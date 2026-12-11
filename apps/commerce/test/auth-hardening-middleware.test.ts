import { describe, expect, it, vi } from "vitest";
import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  assertAdminMarketplaceAccess,
  enforceProductionAdminPathPolicy,
  enforceProductionAuthPathPolicy,
  validatePasswordResetRequest,
  validatePasswordUpdateBody,
} from "../src/modules/marketplace/auth-hardening-middleware.js";

function createMockReqRes(options: {
  method?: string;
  originalUrl?: string;
  url?: string;
  body?: unknown;
}): {
  req: MedusaRequest;
  res: MedusaResponse;
  statusMock: ReturnType<typeof vi.fn>;
  jsonMock: ReturnType<typeof vi.fn>;
  nextMock: ReturnType<typeof vi.fn>;
} {
  const jsonMock = vi.fn();
  const statusMock = vi.fn().mockReturnValue({ json: jsonMock });
  const nextMock = vi.fn();

  const req = {
    method: options.method ?? "POST",
    originalUrl: options.originalUrl,
    url: options.url,
    body: options.body,
  } as unknown as MedusaRequest;

  const res = {
    status: statusMock,
    json: jsonMock,
  } as unknown as MedusaResponse;

  return { req, res, statusMock, jsonMock, nextMock };
}

describe("auth hardening middleware", () => {
  describe("validatePasswordResetRequest", () => {
    it("lowercases and trims valid email and calls next()", () => {
      const { req, res, nextMock } = createMockReqRes({
        body: { identifier: "  Artisan.UA@Example.UA  " },
      });

      validatePasswordResetRequest(
        req,
        res,
        nextMock as unknown as MedusaNextFunction,
      );

      expect(nextMock).toHaveBeenCalledTimes(1);
      expect((req.body as { identifier: string }).identifier).toBe(
        "artisan.ua@example.ua",
      );
    });

    it("rejects invalid or missing email with 400", () => {
      const { req, res, statusMock, jsonMock, nextMock } = createMockReqRes({
        body: { identifier: "not-an-email" },
      });

      validatePasswordResetRequest(
        req,
        res,
        nextMock as unknown as MedusaNextFunction,
      );

      expect(nextMock).not.toHaveBeenCalled();
      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({ type: "invalid_data" }),
      );
    });

    it("rejects unknown extra properties in request body", () => {
      const { req, res, statusMock, nextMock } = createMockReqRes({
        body: { identifier: "valid@example.ua", extra: "forbidden" },
      });

      validatePasswordResetRequest(
        req,
        res,
        nextMock as unknown as MedusaNextFunction,
      );

      expect(nextMock).not.toHaveBeenCalled();
      expect(statusMock).toHaveBeenCalledWith(400);
    });
  });

  describe("validatePasswordUpdateBody", () => {
    it("accepts password between 8 and 128 characters and calls next()", () => {
      const { req, res, nextMock } = createMockReqRes({
        body: { password: "ValidPassword123!" },
      });

      validatePasswordUpdateBody(
        req,
        res,
        nextMock as unknown as MedusaNextFunction,
      );

      expect(nextMock).toHaveBeenCalledTimes(1);
      expect((req.body as { password: string }).password).toBe(
        "ValidPassword123!",
      );
    });

    it("rejects password shorter than 8 characters with 400", () => {
      const { req, res, statusMock, jsonMock, nextMock } = createMockReqRes({
        body: { password: "short" },
      });

      validatePasswordUpdateBody(
        req,
        res,
        nextMock as unknown as MedusaNextFunction,
      );

      expect(nextMock).not.toHaveBeenCalled();
      expect(statusMock).toHaveBeenCalledWith(400);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({ type: "invalid_data" }),
      );
    });

    it("rejects extra body keys to prevent forwarding unknown fields", () => {
      const { req, res, statusMock, nextMock } = createMockReqRes({
        body: {
          password: "ValidPassword123!",
          role: "admin",
          actor_type: "user",
        },
      });

      validatePasswordUpdateBody(
        req,
        res,
        nextMock as unknown as MedusaNextFunction,
      );

      expect(nextMock).not.toHaveBeenCalled();
      expect(statusMock).toHaveBeenCalledWith(400);
    });
  });

  describe("enforceProductionAdminPathPolicy", () => {
    it("calls next() in development or test environment", () => {
      const originalEnv = process.env["NODE_ENV"];
      try {
        process.env["NODE_ENV"] = "test";
        const { req, res, nextMock } = createMockReqRes({
          originalUrl: "/admin/users",
        });

        enforceProductionAdminPathPolicy(
          req,
          res,
          nextMock as unknown as MedusaNextFunction,
        );

        expect(nextMock).toHaveBeenCalledTimes(1);
      } finally {
        process.env["NODE_ENV"] = originalEnv;
      }
    });

    it("returns 404 in production for non-whitelisted admin routes", () => {
      const originalEnv = process.env["NODE_ENV"];
      const originalMode = process.env["ARTISAN_CABINET_MODE"];
      try {
        process.env["NODE_ENV"] = "production";
        process.env["ARTISAN_CABINET_MODE"] = "closed-beta";
        const { req, res, statusMock, jsonMock, nextMock } = createMockReqRes({
          originalUrl: "/admin/users",
        });

        enforceProductionAdminPathPolicy(
          req,
          res,
          nextMock as unknown as MedusaNextFunction,
        );

        expect(nextMock).not.toHaveBeenCalled();
        expect(statusMock).toHaveBeenCalledWith(404);
        expect(jsonMock).toHaveBeenCalledWith(
          expect.objectContaining({ type: "not_found" }),
        );
      } finally {
        process.env["NODE_ENV"] = originalEnv;
        process.env["ARTISAN_CABINET_MODE"] = originalMode;
      }
    });

    it("calls next() in production closed-beta for whitelisted staff routes", () => {
      const originalEnv = process.env["NODE_ENV"];
      const originalMode = process.env["ARTISAN_CABINET_MODE"];
      try {
        process.env["NODE_ENV"] = "production";
        process.env["ARTISAN_CABINET_MODE"] = "closed-beta";
        const { req, res, nextMock } = createMockReqRes({
          originalUrl: "/admin/marketplace/me",
        });

        enforceProductionAdminPathPolicy(
          req,
          res,
          nextMock as unknown as MedusaNextFunction,
        );

        expect(nextMock).toHaveBeenCalledTimes(1);
      } finally {
        process.env["NODE_ENV"] = originalEnv;
        process.env["ARTISAN_CABINET_MODE"] = originalMode;
      }
    });
  });

  describe("enforceProductionAuthPathPolicy", () => {
    it("returns 404 in production for unauthorized auth routes", () => {
      const originalEnv = process.env["NODE_ENV"];
      const originalMode = process.env["ARTISAN_CABINET_MODE"];
      try {
        process.env["NODE_ENV"] = "production";
        process.env["ARTISAN_CABINET_MODE"] = "closed-beta";
        const { req, res, statusMock, nextMock } = createMockReqRes({
          method: "POST",
          originalUrl: "/auth/user/emailpass/register",
        });

        enforceProductionAuthPathPolicy(
          req,
          res,
          nextMock as unknown as MedusaNextFunction,
        );

        expect(nextMock).not.toHaveBeenCalled();
        expect(statusMock).toHaveBeenCalledWith(404);
      } finally {
        process.env["NODE_ENV"] = originalEnv;
        process.env["ARTISAN_CABINET_MODE"] = originalMode;
      }
    });

    it("allows POST to /auth/user/emailpass in production closed-beta", () => {
      const originalEnv = process.env["NODE_ENV"];
      const originalMode = process.env["ARTISAN_CABINET_MODE"];
      try {
        process.env["NODE_ENV"] = "production";
        process.env["ARTISAN_CABINET_MODE"] = "closed-beta";
        const { req, res, nextMock } = createMockReqRes({
          method: "POST",
          originalUrl: "/auth/user/emailpass",
        });

        enforceProductionAuthPathPolicy(
          req,
          res,
          nextMock as unknown as MedusaNextFunction,
        );

        expect(nextMock).toHaveBeenCalledTimes(1);
      } finally {
        process.env["NODE_ENV"] = originalEnv;
        process.env["ARTISAN_CABINET_MODE"] = originalMode;
      }
    });
  });

  describe("assertAdminMarketplaceAccess", () => {
    it("allows access for whitelisted paths in production closed-beta", () => {
      const originalEnv = process.env["NODE_ENV"];
      const originalMode = process.env["ARTISAN_CABINET_MODE"];
      try {
        process.env["NODE_ENV"] = "production";
        process.env["ARTISAN_CABINET_MODE"] = "closed-beta";

        expect(() =>
          assertAdminMarketplaceAccess({
            originalUrl: "/admin/marketplace/listings",
          }),
        ).not.toThrow();
      } finally {
        process.env["NODE_ENV"] = originalEnv;
        process.env["ARTISAN_CABINET_MODE"] = originalMode;
      }
    });

    it("throws not_allowed for non-whitelisted paths in production", () => {
      const originalEnv = process.env["NODE_ENV"];
      const originalMode = process.env["ARTISAN_CABINET_MODE"];
      try {
        process.env["NODE_ENV"] = "production";
        process.env["ARTISAN_CABINET_MODE"] = "closed-beta";

        expect(() =>
          assertAdminMarketplaceAccess({
            originalUrl: "/admin/marketplace/vendors",
          }),
        ).toThrow();
      } finally {
        process.env["NODE_ENV"] = originalEnv;
        process.env["ARTISAN_CABINET_MODE"] = originalMode;
      }
    });
  });
});
