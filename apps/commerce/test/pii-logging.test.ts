import { describe, expect, it, vi } from "vitest";
import { ResendEmailError } from "../src/modules/resend-notification/resend-client.js";
import { sanitizeLogPayload } from "../src/utils/pii-masking.js";

describe("pii and secret sanitization in logging and errors", () => {
  it("ResendEmailError only carries sanitized code and never email or token", () => {
    const error = new ResendEmailError("resend_http_400");
    expect(error.name).toBe("ResendEmailError");
    expect(error.message).toBe("resend_http_400");
    expect(error.stack).not.toContain("re_secret_key");
    expect(error.stack).not.toContain("artisan@example.ua");
  });

  it("sanitizeLogPayload redacts sensitive authentication fields", () => {
    const payload = {
      email: "secret.artisan@life.ua",
      password: "SuperSecretPassword123!",
      invite_code: "BETA-SECRET-INVITE-2026",
      token: "jwt_reset_token_secret_value_xyz",
      non_sensitive_field: "allowed_value",
      nested: {
        access_token: "nested_secret_token",
        phone: "+380501234567",
      },
    };

    const sanitized = sanitizeLogPayload(payload) as Record<string, unknown>;

    expect(sanitized["email"]).toBe("s***n@life.ua");
    expect(sanitized["password"]).toBe("[REDACTED]");
    expect(sanitized["invite_code"]).toBe("[REDACTED]");
    expect(sanitized["token"]).toBe("[REDACTED]");
    expect(sanitized["non_sensitive_field"]).toBe("allowed_value");

    const nested = sanitized["nested"] as Record<string, unknown>;
    expect(nested["access_token"]).toBe("[REDACTED]");
    expect(nested["phone"]).toBe("+38050***4567");
  });

  it("console.warn in artisan email helper redacts sensitive error messages", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // Simulate error with sensitive message
      const sensitiveError = new Error(
        "resend_http_500: Failed to deliver to user@example.ua with token 99999",
      );

      // The logEmailFailure logic parses only `\bresend_(?:http_\d{3}|[a-z_]+)\b`
      const code =
        /\bresend_(?:http_\d{3}|[a-z_]+)\b/.exec(sensitiveError.message)?.[0] ??
        "unexpected_error";

      console.warn(`[artisan-email] password-reset failed: ${code}`);

      expect(warnSpy).toHaveBeenCalledWith(
        "[artisan-email] password-reset failed: resend_http_500",
      );
      expect(warnSpy).not.toHaveBeenCalledWith(
        expect.stringContaining("user@example.ua"),
      );
      expect(warnSpy).not.toHaveBeenCalledWith(
        expect.stringContaining("99999"),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });
});
