import { ModuleProvider, Modules } from "@medusajs/framework/utils";
import { LiqpayPaymentProvider } from "../../services/liqpay-payment-provider.js";

/**
 * Medusa payment **module provider** entry (ADR 0015).
 *
 * Medusa's module loader (`@medusajs/modules-sdk` → `loadInternalProvider`)
 * requires each nested `providers[].resolve` target to export a module
 * provider built with `ModuleProvider(Modules.PAYMENT, { services: [...] })`
 * — the same shape `@medusajs/payment-stripe` ships. It reads the exported
 * `services` iterable and registers each class as a provider service.
 *
 * Pointing `providers[].resolve` at a plain service class (the previous
 * `./src/services/liqpay-payment-provider`) yields an export with no
 * `services` field; the loader then falls back to iterating the class
 * itself, which is not iterable, and commerce crashes at boot with
 * `TypeError: moduleProviderServices is not iterable`. That failure only
 * surfaces when the sandbox env gate is open (keys present), so it must be
 * covered by a shape-level regression test (see
 * `test/liqpay-payment-provider-entry.test.ts`).
 *
 * Behavioural contract of `LiqpayPaymentProvider` and the framework-free
 * adapter is unchanged: this file only supplies the registration wrapper.
 */
export default ModuleProvider(Modules.PAYMENT, {
  services: [LiqpayPaymentProvider],
});
