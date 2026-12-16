import { describe, expect, it } from "vitest";
import { Modules } from "@medusajs/framework/utils";
import providerEntry from "../src/modules/liqpay-payment/provider";
import { liqpayPaymentModules } from "../src/modules/liqpay-payment/config";
import { LiqpayPaymentProvider } from "../src/services/liqpay-payment-provider";

/**
 * Regression guard for the LiqPay sandbox module-provider registration.
 *
 * WHY this test exists: the module `config.ts` used to point the nested
 * `providers[].resolve` at the plain service class
 * (`./src/services/liqpay-payment-provider`). That compiles, typechecks and
 * passes every adapter/unit test, but Medusa's module loader
 * (`loadInternalProvider`) expects a provider entry exporting
 * `ModuleProvider(Modules.PAYMENT, { services: [...] })`, reads its
 * `services`, and — when `services` is absent — falls back to iterating the
 * export itself. A class is not iterable, so commerce crashes at boot with
 * `TypeError: moduleProviderServices is not iterable`. That only surfaces
 * when the sandbox env gate is open, so nothing in the existing suite caught
 * it. These tests pin both halves at the contract level: the entry's exported
 * shape, and that the module config actually points at that entry. They
 * deliberately do not build a full Medusa boot harness.
 */
describe("liqpay-payment module provider entry (ADR 0015)", () => {
  it("exports a PAYMENT ModuleProvider whose services include LiqpayPaymentProvider", () => {
    // `ModuleProvider(Modules.PAYMENT, ...)` produces
    // `{ module, services, loaders }` (see @medusajs/utils).
    expect(providerEntry).toBeTypeOf("object");
    expect(providerEntry.module).toBe(Modules.PAYMENT);
    expect(Array.isArray(providerEntry.services)).toBe(true);
    expect(providerEntry.services).toContain(LiqpayPaymentProvider);
  });

  it("registers the module-provider entry (not the plain service class) as the sandbox provider", () => {
    const modules = liqpayPaymentModules({
      LIQPAY_SANDBOX_PUBLIC_KEY: "sandbox_i1234567890public",
      LIQPAY_SANDBOX_PRIVATE_KEY: "sandbox_s1234567890private",
      DATABASE_URL: "postgresql://user:pass@127.0.0.1:54329/life_medusa_dev",
    });
    const provider = (
      modules[0] as {
        options: { providers: Array<{ resolve: string }> };
      }
    ).options.providers[0];
    // Must resolve to the module-provider entry, never the bare service
    // class (`.../services/liqpay-payment-provider`), which crashes boot.
    expect(provider.resolve).toBe("./src/modules/liqpay-payment/provider");
  });
});
