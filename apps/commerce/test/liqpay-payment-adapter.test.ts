import { describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import { BigNumber } from "@medusajs/framework/utils";
import {
  FakeLiqpayTransport,
  LiqpayActionResponseSchema,
  LiqpayHttpTransport,
  LiqpayProviderStatusError,
  LiqpayReconciliationError,
  LiqpaySandboxPaymentAdapter,
  detectLiqpaySignatureAlgorithm,
  encodeLiqpayData,
  signLiqpayData,
  signLiqpayDataSha3,
  verifyLiqpaySignature,
} from "../src/services/liqpay-payment-adapter";
import { LiqpayPaymentProvider } from "../src/services/liqpay-payment-provider";
import { liqpayPaymentModules } from "../src/modules/liqpay-payment/config";
import {
  isValidStatusTransition,
  type LedgerEventRecord,
  type LedgerInvoiceRecord,
  type MedusaPaymentStatus,
  type WebhookEventLedger,
} from "../src/services/monobank-payment-adapter";

const PUBLIC_KEY = "sandbox_i1234567890public";
const PRIVATE_KEY = "sandbox_s1234567890private";

/** In-memory ledger replicating the Monobank test-ledger pattern. */
class TestLiqpayLedger implements WebhookEventLedger {
  private invoices = new Map<string, LedgerInvoiceRecord>();
  private events = new Map<string, LedgerEventRecord>();
  private locks = new Map<string, Promise<void>>();

  async acquireLock(invoiceId: string): Promise<() => void> {
    while (this.locks.has(invoiceId)) {
      await this.locks.get(invoiceId);
    }
    let release!: () => void;
    const lockPromise = new Promise<void>((res) => {
      release = res;
    });
    this.locks.set(invoiceId, lockPromise);
    return () => {
      this.locks.delete(invoiceId);
      release();
    };
  }

  async getInvoice(invoiceId: string): Promise<LedgerInvoiceRecord | null> {
    return this.invoices.get(invoiceId) ?? null;
  }

  async saveInvoice(record: LedgerInvoiceRecord): Promise<void> {
    this.invoices.set(record.invoiceId, record);
  }

  async updateInvoiceStatus(
    invoiceId: string,
    newStatus: MedusaPaymentStatus,
  ): Promise<void> {
    const inv = this.invoices.get(invoiceId);
    if (inv) {
      this.invoices.set(invoiceId, {
        ...inv,
        status: newStatus,
        updatedAt: new Date(),
      });
    }
  }

  getEvents(): LedgerEventRecord[] {
    return [...this.events.values()];
  }

  async atomicApplyWebhook(
    event: LedgerEventRecord,
    nextStatus: MedusaPaymentStatus,
  ): Promise<{
    applied: boolean;
    isDuplicate: boolean;
    isHashConflict?: boolean;
    currentStatus: MedusaPaymentStatus;
    error?: string;
  }> {
    const release = await this.acquireLock(event.invoiceId);
    try {
      const eventKey = `${event.invoiceId}:${event.status}:${event.modifiedDate}`;
      const existing = this.events.get(eventKey);
      if (existing) {
        if (existing.payloadHash !== event.payloadHash) {
          const inv = this.invoices.get(event.invoiceId);
          return {
            applied: false,
            isDuplicate: false,
            isHashConflict: true,
            currentStatus: inv?.status ?? nextStatus,
            error: `Payload hash conflict detected for event key ${eventKey}`,
          };
        }
        const inv = this.invoices.get(event.invoiceId);
        return {
          applied: false,
          isDuplicate: true,
          currentStatus: inv?.status ?? nextStatus,
        };
      }
      const inv = this.invoices.get(event.invoiceId);
      if (!inv) {
        return {
          applied: false,
          isDuplicate: false,
          currentStatus: nextStatus,
          error: `Invoice ${event.invoiceId} not found in ledger`,
        };
      }
      if (!isValidStatusTransition(inv.status, nextStatus)) {
        return {
          applied: false,
          isDuplicate: false,
          currentStatus: inv.status,
          error: `Invalid status transition from ${inv.status} to ${nextStatus}`,
        };
      }
      this.events.set(eventKey, event);
      this.invoices.set(event.invoiceId, {
        ...inv,
        status: nextStatus,
        updatedAt: new Date(),
      });
      return { applied: true, isDuplicate: false, currentStatus: nextStatus };
    } finally {
      release();
    }
  }
}

function independentSha1(dataB64: string, privateKey: string): string {
  return crypto
    .createHash("sha1")
    .update(`${privateKey}${dataB64}${privateKey}`, "utf8")
    .digest("base64");
}

function independentSha3(dataB64: string, privateKey: string): string {
  return crypto
    .createHash("sha3-256")
    .update(`${privateKey}${dataB64}${privateKey}`, "utf8")
    .digest("base64");
}

const CREATE_MS = 1760000000000;
const END_MS = CREATE_MS + 60_000;

function callbackPayload(
  orderId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    version: 7,
    action: "hold",
    payment_id: "987654321",
    status: "hold_wait",
    public_key: PUBLIC_KEY,
    order_id: orderId,
    amount: "680.00",
    currency: "UAH",
    description: `Оплата ${orderId}`,
    create_date: String(CREATE_MS),
    end_date: String(END_MS),
    ...overrides,
  };
}

function signedCallback(
  orderId: string,
  overrides: Record<string, unknown> = {},
  algorithm: "sha1" | "sha3-256" = "sha1",
): { dataB64: string; signature: string; payload: Record<string, unknown> } {
  const payload = callbackPayload(orderId, overrides);
  const dataB64 = encodeLiqpayData(payload);
  const signature =
    algorithm === "sha1"
      ? independentSha1(dataB64, PRIVATE_KEY)
      : independentSha3(dataB64, PRIVATE_KEY);
  return { dataB64, signature, payload };
}

function makeAdapter() {
  const transport = new FakeLiqpayTransport();
  const ledger = new TestLiqpayLedger();
  const matchedAlgorithms: string[] = [];
  const adapter = new LiqpaySandboxPaymentAdapter({
    transport,
    ledger,
    publicKey: PUBLIC_KEY,
    privateKey: PRIVATE_KEY,
    onSignatureAlgorithm: (a) => matchedAlgorithms.push(a),
  });
  return { transport, ledger, adapter, matchedAlgorithms };
}

/**
 * The server-side `hold` registration was removed by the 2026-12-16 spike
 * fix (LiqPay rejects it with `err_missing`/`card`). In the real flow the
 * hold is created by the browser checkout POST, OUTSIDE the adapter. Tests
 * that then drive `hold_completion` / `refund` / `status` seed the fake
 * transport explicitly to simulate that browser-created hold.
 */
async function simulateBrowserHold(
  transport: FakeLiqpayTransport,
  orderId: string,
  amountMajor = 100,
): Promise<void> {
  await transport.requestAction("hold", {
    order_id: orderId,
    public_key: PUBLIC_KEY,
    amount: amountMajor,
    currency: "UAH",
    action: "hold",
  });
}

describe("LiqPay signature vectors (SHA3-256 signer, dual verifier)", () => {
  it("signs with SHA1 matching an independently computed expected value", () => {
    const dataB64 = encodeLiqpayData({
      version: 7,
      public_key: PUBLIC_KEY,
      action: "hold",
      order_id: "lp_vec_1",
      amount: 10,
      currency: "UAH",
    });
    expect(signLiqpayData(dataB64, PRIVATE_KEY)).toBe(
      independentSha1(dataB64, PRIVATE_KEY),
    );
    expect(signLiqpayDataSha3(dataB64, PRIVATE_KEY)).toBe(
      independentSha3(dataB64, PRIVATE_KEY),
    );
  });

  it("matches fixed known-answer vectors for SHA1 and SHA3-256", () => {
    const dataB64 = encodeLiqpayData({
      version: 7,
      public_key: PUBLIC_KEY,
      action: "hold",
      order_id: "lp_vec_1",
      amount: 10,
      currency: "UAH",
    });
    // Fixed vectors (SHA1 retained for reference; SHA3-256 is the
    // provider-confirmed outbound algorithm — spike 2026-12-16). SHA3-256
    // signatures are 44-char base64.
    expect(signLiqpayData(dataB64, PRIVATE_KEY)).toBe(
      "3LZD5tEjQtGm8gBTKfHXOViKVpk=",
    );
    const sha3 = signLiqpayDataSha3(dataB64, PRIVATE_KEY);
    expect(sha3).toBe("pKtJxcH+oaOV8b/L7SgHvwp4svfUat9dDhI4S/b+p3Q=");
    expect(sha3).toHaveLength(44);
  });

  it("verifier accepts both SHA1 and SHA3-256, rejects garbage and wrong key", () => {
    const dataB64 = encodeLiqpayData({ order_id: "lp_vec_2" });
    expect(
      verifyLiqpaySignature(
        dataB64,
        independentSha1(dataB64, PRIVATE_KEY),
        PRIVATE_KEY,
      ),
    ).toBe(true);
    expect(
      verifyLiqpaySignature(
        dataB64,
        independentSha3(dataB64, PRIVATE_KEY),
        PRIVATE_KEY,
      ),
    ).toBe(true);
    expect(
      detectLiqpaySignatureAlgorithm(
        dataB64,
        independentSha1(dataB64, PRIVATE_KEY),
        PRIVATE_KEY,
      ),
    ).toBe("sha1");
    expect(
      detectLiqpaySignatureAlgorithm(
        dataB64,
        independentSha3(dataB64, PRIVATE_KEY),
        PRIVATE_KEY,
      ),
    ).toBe("sha3-256");
    expect(
      verifyLiqpaySignature(dataB64, "garbage-signature", PRIVATE_KEY),
    ).toBe(false);
    expect(
      verifyLiqpaySignature(
        dataB64,
        independentSha1(dataB64, PRIVATE_KEY),
        "sandbox_wrong",
      ),
    ).toBe(false);
    expect(verifyLiqpaySignature(dataB64, "", PRIVATE_KEY)).toBe(false);
  });

  it("hard-rejects non-sandbox keys in adapter and HTTP transport constructors", () => {
    const ledger = new TestLiqpayLedger();
    expect(
      () =>
        new LiqpaySandboxPaymentAdapter({
          transport: new FakeLiqpayTransport(),
          ledger,
          publicKey: "live_public",
          privateKey: PRIVATE_KEY,
        }),
    ).toThrow("sandbox_-prefixed");
    expect(
      () =>
        new LiqpaySandboxPaymentAdapter({
          transport: new FakeLiqpayTransport(),
          ledger,
          publicKey: PUBLIC_KEY,
          privateKey: "live_private",
        }),
    ).toThrow("sandbox_-prefixed");
    expect(
      () =>
        new LiqpayHttpTransport({
          publicKey: "live_public",
          privateKey: "live_private",
        }),
    ).toThrow("sandbox_-prefixed");
  });
});

describe("LiqpaySandboxPaymentAdapter (ADR 0015 contract core)", () => {
  it("createPayment saves a pending hold invoice and returns a checkout payload", async () => {
    const { ledger, adapter } = makeAdapter();
    const result = await adapter.createPayment({
      orderId: "lp_order_1",
      amountKopecks: 68000,
      description: "Оплата замовлення lp_order_1",
    });
    expect(result.orderId).toBe("lp_order_1");
    expect(result.checkoutUrl).toBe("https://www.liqpay.ua/api/3/checkout");
    expect(result.action).toBe("hold");
    const decoded = JSON.parse(
      Buffer.from(result.data, "base64").toString("utf8"),
    ) as Record<string, unknown>;
    expect(decoded["version"]).toBe(7);
    expect(decoded["action"]).toBe("hold");
    expect(decoded["order_id"]).toBe("lp_order_1");
    expect(decoded["amount"]).toBe(680);
    expect(decoded["currency"]).toBe("UAH");
    expect(decoded["private_key"]).toBeUndefined();
    expect(
      verifyLiqpaySignature(result.data, result.signature, PRIVATE_KEY),
    ).toBe(true);

    const record = await ledger.getInvoice("lp_order_1");
    expect(record?.status).toBe("pending");
    expect(record?.paymentType).toBe("hold");
    expect(record?.currency).toBe(980);
    expect(record?.amountKopecks).toBe(68000);

    await expect(
      adapter.createPayment({
        orderId: "lp_bad",
        amountKopecks: -5,
        description: "bad",
      }),
    ).rejects.toThrow("positive safe integer");
  });

  it("validates split rules (<=5, sums to amount) and passes them through verbatim", async () => {
    const { adapter } = makeAdapter();
    const rules = [
      { public_key: "sandbox_split_a", amount: 400 },
      { public_key: "sandbox_split_b", amount: 280 },
    ];
    const result = await adapter.createPayment({
      orderId: "lp_split_1",
      amountKopecks: 68000,
      description: "split",
      splitRules: rules,
    });
    const decoded = JSON.parse(
      Buffer.from(result.data, "base64").toString("utf8"),
    ) as Record<string, unknown>;
    expect(decoded["split_rules"]).toEqual(rules);

    await expect(
      adapter.createPayment({
        orderId: "lp_split_bad",
        amountKopecks: 68000,
        description: "split",
        splitRules: [{ public_key: "sandbox_x", amount: 100 }],
      }),
    ).rejects.toThrow("must sum to the payment amount");

    await expect(
      adapter.createPayment({
        orderId: "lp_split_many",
        amountKopecks: 68000,
        description: "split",
        splitRules: Array.from({ length: 6 }, () => ({
          public_key: "sandbox_x",
          amount: 1,
        })),
      }),
    ).rejects.toThrow("at most 5 rules");
  });

  it("hold_wait callback authorizes; duplicate callback isDuplicate; SHA3 also accepted", async () => {
    const { ledger, adapter, matchedAlgorithms } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_cb_1",
      amountKopecks: 68000,
      description: "cb",
    });

    const cb = signedCallback("lp_cb_1");
    const first = await adapter.processCallback(cb);
    expect(first.valid).toBe(true);
    if (first.valid) {
      expect(first.isDuplicate).toBe(false);
      expect(first.medusaStatus).toBe("authorized");
      expect(first.providerStatus).toBe("hold_wait");
    }
    expect((await ledger.getInvoice("lp_cb_1"))?.status).toBe("authorized");
    expect(matchedAlgorithms).toContain("sha1");

    const dup = await adapter.processCallback(cb);
    expect(dup.valid).toBe(true);
    if (dup.valid) {
      expect(dup.isDuplicate).toBe(true);
    }

    // Same payload signed with SHA3-256 (docs prose algorithm) verifies too.
    await adapter.createPayment({
      orderId: "lp_cb_sha3",
      amountKopecks: 68000,
      description: "cb sha3",
    });
    const sha3Cb = signedCallback("lp_cb_sha3", {}, "sha3-256");
    const sha3Res = await adapter.processCallback(sha3Cb);
    expect(sha3Res.valid).toBe(true);
    expect(matchedAlgorithms).toContain("sha3-256");
  });

  it("captureHold from authorized -> captured, idempotent; from pending rejected", async () => {
    const { transport, ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_cap_1",
      amountKopecks: 10000,
      description: "capture",
    });
    await expect(adapter.captureHold("lp_cap_1")).rejects.toThrow(
      "must be in authorized (hold) status before capture",
    );

    const cb = signedCallback("lp_cap_1", { amount: "100.00" });
    expect((await adapter.processCallback(cb)).valid).toBe(true);
    await simulateBrowserHold(transport, "lp_cap_1");

    const captured = await adapter.captureHold("lp_cap_1");
    expect(captured.success).toBe(true);
    expect((await ledger.getInvoice("lp_cap_1"))?.status).toBe("captured");
    expect(transport.getRecord("lp_cap_1")?.status).toBe("success");

    const again = await adapter.captureHold("lp_cap_1");
    expect(again.success).toBe(true);
  });

  it("cancelHold from authorized via refund -> canceled; from pending rejected", async () => {
    const { transport, ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_cancel_1",
      amountKopecks: 10000,
      description: "cancel",
    });
    await expect(adapter.cancelHold("lp_cancel_1")).rejects.toThrow(
      "Cannot cancel hold for pending invoice",
    );

    const cb = signedCallback("lp_cancel_1", { amount: "100.00" });
    expect((await adapter.processCallback(cb)).valid).toBe(true);
    await simulateBrowserHold(transport, "lp_cancel_1");

    const res = await adapter.cancelHold("lp_cancel_1");
    expect(res.success).toBe(true);
    expect((await ledger.getInvoice("lp_cancel_1"))?.status).toBe("canceled");
    expect(transport.getRecord("lp_cancel_1")?.status).toBe("reversed");
  });

  it("partial refund keeps captured; full refund -> refunded; refund from authorized rejected", async () => {
    const { transport, ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_ref_1",
      amountKopecks: 10000,
      description: "refund",
    });
    const cb = signedCallback("lp_ref_1", { amount: "100.00" });
    expect((await adapter.processCallback(cb)).valid).toBe(true);

    await expect(adapter.refundPayment("lp_ref_1", 1000)).rejects.toThrow(
      "Only captured payments can be refunded",
    );

    await simulateBrowserHold(transport, "lp_ref_1");
    await adapter.captureHold("lp_ref_1");
    const partial = await adapter.refundPayment("lp_ref_1", 4000);
    expect(partial.success).toBe(true);
    expect((await ledger.getInvoice("lp_ref_1"))?.status).toBe("captured");

    await adapter.refundPayment("lp_ref_1", 10000);
    expect((await ledger.getInvoice("lp_ref_1"))?.status).toBe("refunded");

    await expect(adapter.refundPayment("lp_ref_1", 999999)).rejects.toThrow();
  });

  it("throws LiqpayReconciliationError when provider succeeds but ledger update fails", async () => {
    const { transport, ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_recon_1",
      amountKopecks: 10000,
      description: "recon",
    });
    const cb = signedCallback("lp_recon_1", { amount: "100.00" });
    expect((await adapter.processCallback(cb)).valid).toBe(true);
    await simulateBrowserHold(transport, "lp_recon_1");

    ledger.updateInvoiceStatus = async () => {
      throw new Error("DB write failed");
    };
    await expect(adapter.captureHold("lp_recon_1")).rejects.toThrowError(
      LiqpayReconciliationError,
    );
  });

  it("same event key with different payload hash -> 409", async () => {
    const { adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_conflict_1",
      amountKopecks: 68000,
      description: "conflict",
    });
    const first = signedCallback("lp_conflict_1");
    expect((await adapter.processCallback(first)).valid).toBe(true);

    // Same order/status/modifiedDate, different description -> different hash.
    const conflict = signedCallback("lp_conflict_1", {
      description: "different description alters hash",
    });
    const res = await adapter.processCallback(conflict);
    expect(res.valid).toBe(false);
    if (!res.valid) {
      expect(res.statusCode).toBe(409);
      expect(res.error).toContain("Payload hash conflict");
    }
  });

  it("concurrent duplicate callbacks: exactly one original, rest duplicates", async () => {
    const { adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_conc_1",
      amountKopecks: 68000,
      description: "concurrent",
    });
    const cb = signedCallback("lp_conc_1");
    const results = await Promise.all(
      Array.from({ length: 5 }).map(() => adapter.processCallback(cb)),
    );
    expect(results.every((r) => r.valid)).toBe(true);
    const valids = results.filter((r) => r.valid);
    expect(valids.filter((r) => !r.isDuplicate).length).toBe(1);
    expect(valids.filter((r) => r.isDuplicate).length).toBe(4);
  });

  it("unknown order -> 422; amount/public_key mismatch -> 422; non-UAH -> 400 (schema literal)", async () => {
    const { adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_inv_1",
      amountKopecks: 68000,
      description: "invariants",
    });

    const unknown = signedCallback("lp_unknown");
    const unknownRes = await adapter.processCallback(unknown);
    expect(unknownRes.valid).toBe(false);
    if (!unknownRes.valid) {
      expect(unknownRes.statusCode).toBe(422);
    }

    const amountMismatch = signedCallback("lp_inv_1", { amount: "999.99" });
    const amtRes = await adapter.processCallback(amountMismatch);
    expect(amtRes.valid).toBe(false);
    if (!amtRes.valid) {
      expect(amtRes.statusCode).toBe(422);
      expect(amtRes.error).toContain("Amount mismatch");
    }

    const pubkeyMismatch = signedCallback("lp_inv_1", {
      public_key: "sandbox_someone_else",
    });
    const pubRes = await adapter.processCallback(pubkeyMismatch);
    expect(pubRes.valid).toBe(false);
    if (!pubRes.valid) {
      expect(pubRes.statusCode).toBe(422);
      expect(pubRes.error).toContain("Public key mismatch");
    }

    const usd = signedCallback("lp_inv_1", { currency: "USD" });
    const usdRes = await adapter.processCallback(usd);
    expect(usdRes.valid).toBe(false);
    if (!usdRes.valid) {
      expect(usdRes.statusCode).toBe(400);
    }
  });

  it("missing/bad signature -> 401 with no state change; malformed base64 -> 400", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_sig_1",
      amountKopecks: 68000,
      description: "sig",
    });
    const cb = signedCallback("lp_sig_1");

    const missing = await adapter.processCallback({
      dataB64: cb.dataB64,
      signature: undefined,
    });
    expect(missing.valid).toBe(false);
    if (!missing.valid) {
      expect(missing.statusCode).toBe(401);
    }

    const bad = await adapter.processCallback({
      dataB64: cb.dataB64,
      signature: "AAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    });
    expect(bad.valid).toBe(false);
    if (!bad.valid) {
      expect(bad.statusCode).toBe(401);
    }
    expect((await ledger.getInvoice("lp_sig_1"))?.status).toBe("pending");

    // Validly-signed garbage: signature passes, base64/JSON parse fails.
    const garbage = "!!!not-really-base64!!!";
    const garbageRes = await adapter.processCallback({
      dataB64: garbage,
      signature: independentSha1(garbage, PRIVATE_KEY),
    });
    expect(garbageRes.valid).toBe(false);
    if (!garbageRes.valid) {
      expect(garbageRes.statusCode).toBe(400);
    }
    expect((await ledger.getInvoice("lp_sig_1"))?.status).toBe("pending");
  });

  it("backward FSM rejected (captured -> authorized) and pending -> captured rejected", async () => {
    const { adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_fsm_1",
      amountKopecks: 68000,
      description: "fsm",
    });

    const directSuccess = signedCallback("lp_fsm_1", {
      status: "success",
      action: "pay",
    });
    const directRes = await adapter.processCallback(directSuccess);
    expect(directRes.valid).toBe(false);
    if (!directRes.valid) {
      expect(directRes.statusCode).toBe(422);
      expect(directRes.error).toContain(
        "Invalid status transition from pending to captured",
      );
    }

    const hold = signedCallback("lp_fsm_1");
    expect((await adapter.processCallback(hold)).valid).toBe(true);
    const success = signedCallback("lp_fsm_1", {
      status: "success",
      action: "pay",
      end_date: String(END_MS + 60_000),
    });
    const successRes = await adapter.processCallback(success);
    expect(successRes.valid).toBe(true);
    if (successRes.valid) {
      expect(successRes.medusaStatus).toBe("captured");
    }

    const backward = signedCallback("lp_fsm_1", {
      end_date: String(END_MS + 120_000),
    });
    const backwardRes = await adapter.processCallback(backward);
    expect(backwardRes.valid).toBe(false);
    if (!backwardRes.valid) {
      expect(backwardRes.statusCode).toBe(422);
      expect(backwardRes.error).toContain(
        "Invalid status transition from captured to authorized",
      );
    }
  });

  it("redacts sender_* and card_token from the persisted raw payload", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_pii_1",
      amountKopecks: 68000,
      description: "pii",
    });
    const cb = signedCallback("lp_pii_1", {
      sender_email: "buyer-secret@example.com",
      sender_phone: "+380671234567",
      sender_card_mask2: "4444****9999",
      card_token: "token-secret-value",
    });
    const res = await adapter.processCallback(cb);
    expect(res.valid).toBe(true);
    const events = ledger.getEvents();
    expect(events.length).toBe(1);
    expect(events[0].rawPayload).not.toContain("buyer-secret@example.com");
    expect(events[0].rawPayload).not.toContain("+380671234567");
    expect(events[0].rawPayload).not.toContain("token-secret-value");
    expect(events[0].rawPayload).not.toContain("sender_email");
    expect(events[0].rawPayload).not.toContain("card_token");
  });

  it("ledger infrastructure failure -> sanitized 503", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_503_1",
      amountKopecks: 68000,
      description: "503",
    });
    ledger.getInvoice = async () => {
      throw new Error("FATAL: PostgreSQL pool exhausted on port 5432");
    };
    const cb = signedCallback("lp_503_1");
    const res = await adapter.processCallback(cb);
    expect(res.valid).toBe(false);
    if (!res.valid) {
      expect(res.statusCode).toBe(503);
      expect(res.error).not.toContain("PostgreSQL");
    }
  });

  it("syncStatus reconciles via status action with invariants and FSM ban", async () => {
    const { transport, ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_sync_1",
      amountKopecks: 10000,
      description: "sync",
    });
    await simulateBrowserHold(transport, "lp_sync_1");

    const synced = await adapter.syncStatus("lp_sync_1");
    expect(synced.providerStatus).toBe("hold_wait");
    expect(synced.status).toBe("authorized");
    expect((await ledger.getInvoice("lp_sync_1"))?.status).toBe("authorized");

    await adapter.createPayment({
      orderId: "lp_sync_2",
      amountKopecks: 10000,
      description: "sync ban",
    });
    await simulateBrowserHold(transport, "lp_sync_2");
    transport.setStatus("lp_sync_2", "success");
    await expect(adapter.syncStatus("lp_sync_2")).rejects.toThrow(
      "pending to captured",
    );

    transport.requestAction = async (action: string) => {
      if (action === "status") {
        return {
          status: "hold_wait",
          order_id: "lp_sync_2",
          amount: 999,
          currency: "UAH",
          public_key: PUBLIC_KEY,
        };
      }
      throw new Error("unexpected action");
    };
    await expect(adapter.syncStatus("lp_sync_2")).rejects.toThrow(
      "Amount mismatch",
    );
  });

  it("reversed callback: authorized -> canceled, captured -> refunded (contextual)", async () => {
    const { adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_rev_1",
      amountKopecks: 68000,
      description: "reversed authorized",
    });
    expect(
      (await adapter.processCallback(signedCallback("lp_rev_1"))).valid,
    ).toBe(true);
    const rev1 = signedCallback("lp_rev_1", {
      status: "reversed",
      action: "refund",
      end_date: String(END_MS + 60_000),
    });
    const rev1Res = await adapter.processCallback(rev1);
    expect(rev1Res.valid).toBe(true);
    if (rev1Res.valid) {
      expect(rev1Res.medusaStatus).toBe("canceled");
    }

    await adapter.createPayment({
      orderId: "lp_rev_2",
      amountKopecks: 68000,
      description: "reversed captured",
    });
    expect(
      (await adapter.processCallback(signedCallback("lp_rev_2"))).valid,
    ).toBe(true);
    expect(
      (
        await adapter.processCallback(
          signedCallback("lp_rev_2", {
            status: "success",
            action: "pay",
            end_date: String(END_MS + 60_000),
          }),
        )
      ).valid,
    ).toBe(true);
    const rev2Res = await adapter.processCallback(
      signedCallback("lp_rev_2", {
        status: "reversed",
        action: "refund",
        end_date: String(END_MS + 120_000),
      }),
    );
    expect(rev2Res.valid).toBe(true);
    if (rev2Res.valid) {
      expect(rev2Res.medusaStatus).toBe("refunded");
    }
  });
});

describe("LiqpayHttpTransport (stubbed fetch, no real network)", () => {
  it("posts urlencoded data+signature, version 7, no private_key in JSON, no retry on refund", async () => {
    const originalFetch = global.fetch;
    const calls: Array<{ url: string; body: string }> = [];
    global.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? "") });
      return new Response(JSON.stringify({ status: "success" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const transport = new LiqpayHttpTransport({
        publicKey: PUBLIC_KEY,
        privateKey: PRIVATE_KEY,
        baseUrl: "https://sandbox.liqpay.local/api/",
      });
      await expect(
        transport.requestAction("refund", {
          order_id: "lp_http_1",
          amount: 10,
          private_key: "should-be-stripped",
        }),
      ).rejects.toThrow("LiqPay API error (500)");

      expect(calls.length).toBe(1);
      expect(calls[0].url).toBe("https://sandbox.liqpay.local/api/request");
      const params = new URLSearchParams(calls[0].body);
      const dataB64 = params.get("data");
      const signature = params.get("signature");
      expect(dataB64).toBeTruthy();
      expect(signature).toBeTruthy();
      const decoded = JSON.parse(
        Buffer.from(dataB64 as string, "base64").toString("utf8"),
      ) as Record<string, unknown>;
      expect(decoded["version"]).toBe(7);
      expect(decoded["action"]).toBe("refund");
      expect(decoded["public_key"]).toBe(PUBLIC_KEY);
      expect(decoded["private_key"]).toBeUndefined();
      expect(
        verifyLiqpaySignature(
          dataB64 as string,
          signature as string,
          PRIVATE_KEY,
        ),
      ).toBe(true);
      // Logs must not leak the private key.
      expect(JSON.stringify(transport.logs)).not.toContain(PRIVATE_KEY);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("no retry on hold_completion; retries (<=2) only for status; base64 response decoded defensively", async () => {
    const originalFetch = global.fetch;
    try {
      let holdCompletionCalls = 0;
      global.fetch = vi.fn(async () => {
        holdCompletionCalls++;
        throw new Error("network down");
      }) as typeof fetch;
      const t1 = new LiqpayHttpTransport({
        publicKey: PUBLIC_KEY,
        privateKey: PRIVATE_KEY,
        baseUrl: "https://sandbox.liqpay.local/api/",
      });
      await expect(
        t1.requestAction("hold_completion", { order_id: "lp_http_2" }),
      ).rejects.toThrow("network down");
      expect(holdCompletionCalls).toBe(1);

      let statusCalls = 0;
      const successBody = Buffer.from(
        JSON.stringify({
          status: "hold_wait",
          order_id: "lp_http_3",
          amount: 680,
          currency: "UAH",
          public_key: PUBLIC_KEY,
        }),
        "utf8",
      ).toString("base64");
      global.fetch = vi.fn(async () => {
        statusCalls++;
        if (statusCalls < 3) {
          throw new Error("flaky network");
        }
        return new Response(successBody, {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        });
      }) as typeof fetch;
      const t2 = new LiqpayHttpTransport({
        publicKey: PUBLIC_KEY,
        privateKey: PRIVATE_KEY,
        baseUrl: "https://sandbox.liqpay.local/api/",
      });
      const res = (await t2.requestAction("status", {
        order_id: "lp_http_3",
      })) as Record<string, unknown>;
      expect(statusCalls).toBe(3);
      expect(res["status"]).toBe("hold_wait");
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe("LiqpayPaymentProvider (Medusa wrapper)", () => {
  function makeProvider() {
    const transport = new FakeLiqpayTransport();
    const ledger = new TestLiqpayLedger();
    const provider = new LiqpayPaymentProvider(
      {},
      {
        publicKey: PUBLIC_KEY,
        privateKey: PRIVATE_KEY,
        ledger,
        transport,
      },
    );
    return { transport, ledger, provider };
  }

  it("validateOptions rejects live keys and missing keys, accepts sandbox pair", () => {
    expect(() =>
      LiqpayPaymentProvider.validateOptions({
        publicKey: PUBLIC_KEY,
        privateKey: PRIVATE_KEY,
      }),
    ).not.toThrow();
    expect(() =>
      LiqpayPaymentProvider.validateOptions({
        publicKey: "live_public_key",
        privateKey: PRIVATE_KEY,
      }),
    ).toThrow();
    expect(() =>
      LiqpayPaymentProvider.validateOptions({
        publicKey: PUBLIC_KEY,
        privateKey: "live_private_key",
      }),
    ).toThrow();
    expect(() =>
      LiqpayPaymentProvider.validateOptions({ publicKey: PUBLIC_KEY }),
    ).toThrow();
    expect(() => LiqpayPaymentProvider.validateOptions({})).toThrow();
  });

  it("initiatePayment maps the Medusa session_id to order_id and ignores an overridden idempotency key", async () => {
    const { ledger, provider } = makeProvider();

    await expect(
      provider.initiatePayment({
        amount: 100,
        currency_code: "USD",
        data: { session_id: "lp_usd" },
        context: { idempotency_key: "lp_usd" },
      }),
    ).rejects.toThrow();

    const initiated = await provider.initiatePayment({
      amount: 680,
      currency_code: "UAH",
      data: { session_id: "payses_internal_1" },
      context: { idempotency_key: "caller_override_1" },
    });
    expect(initiated.id).toBe("payses_internal_1");
    expect(initiated.status).toBe("pending");
    expect(initiated.data?.["order_id"]).toBe("payses_internal_1");
    expect(initiated.data?.["session_id"]).toBe("payses_internal_1");
    expect(initiated.data?.["checkout_url"]).toBe(
      "https://www.liqpay.ua/api/3/checkout",
    );
    expect(typeof initiated.data?.["data"]).toBe("string");
    expect(typeof initiated.data?.["signature"]).toBe("string");
    expect((await ledger.getInvoice("payses_internal_1"))?.status).toBe(
      "pending",
    );
    expect(await ledger.getInvoice("caller_override_1")).toBeNull();
  });

  it("initiatePayment fails closed without a valid Medusa session_id before side effects", async () => {
    const { transport, ledger, provider } = makeProvider();
    const requestAction = vi.spyOn(transport, "requestAction");
    const saveInvoice = vi.spyOn(ledger, "saveInvoice");

    for (const sessionId of [undefined, "", "   ", " payses_1"]) {
      await expect(
        provider.initiatePayment({
          amount: 50,
          currency_code: "UAH",
          data: sessionId === undefined ? {} : { session_id: sessionId },
          context: { idempotency_key: "caller_override_1" },
        }),
      ).rejects.toThrow("requires a valid Medusa session_id");
    }

    expect(requestAction).not.toHaveBeenCalled();
    expect(saveInvoice).not.toHaveBeenCalled();
    expect(await ledger.getInvoice("caller_override_1")).toBeNull();
  });

  it("authorizePayment maps hold_wait -> authorized via fake status", async () => {
    const { transport, provider } = makeProvider();
    const initiated = await provider.initiatePayment({
      amount: 680,
      currency_code: "UAH",
      data: { session_id: "lp_prov_auth" },
      context: { idempotency_key: "lp_prov_auth" },
    });
    await simulateBrowserHold(transport, "lp_prov_auth", 680);
    const authorized = await provider.authorizePayment({
      data: initiated.data,
    });
    expect(authorized.status).toBe("authorized");

    const status = await provider.getPaymentStatus({
      data: initiated.data,
    });
    expect(status.status).toBe("authorized");
  });

  it("capture + refund flow through the provider", async () => {
    const { transport, ledger, provider } = makeProvider();
    const initiated = await provider.initiatePayment({
      amount: 100,
      currency_code: "UAH",
      data: { session_id: "lp_prov_cap" },
      context: { idempotency_key: "lp_prov_cap" },
    });
    await simulateBrowserHold(transport, "lp_prov_cap");
    await provider.authorizePayment({ data: initiated.data });
    await provider.capturePayment({ data: initiated.data });
    expect((await ledger.getInvoice("lp_prov_cap"))?.status).toBe("captured");

    await provider.refundPayment({
      amount: 40,
      data: initiated.data,
    });
    expect((await ledger.getInvoice("lp_prov_cap"))?.status).toBe("captured");

    await provider.refundPayment({
      amount: 100,
      data: initiated.data,
    });
    expect((await ledger.getInvoice("lp_prov_cap"))?.status).toBe("refunded");
  });

  it("cancelPayment on pending is a no-op; deletePayment is a no-op", async () => {
    const { ledger, provider } = makeProvider();
    const initiated = await provider.initiatePayment({
      amount: 100,
      currency_code: "UAH",
      data: { session_id: "lp_prov_cancel" },
      context: { idempotency_key: "lp_prov_cancel" },
    });
    const cancelled = await provider.cancelPayment({ data: initiated.data });
    expect(cancelled.data?.["order_id"]).toBe("lp_prov_cancel");
    expect((await ledger.getInvoice("lp_prov_cancel"))?.status).toBe("pending");

    const deleted = await provider.deletePayment({ data: initiated.data });
    expect(deleted.data?.["order_id"]).toBe("lp_prov_cancel");
  });

  it("getWebhookActionAndData parses payload.data and falls back to rawData urlencoded", async () => {
    const { ledger, provider } = makeProvider();
    await provider.initiatePayment({
      amount: 680,
      currency_code: "UAH",
      data: { session_id: "lp_prov_hook" },
      context: { idempotency_key: "caller_override_hook" },
    });

    const cb = signedCallback("lp_prov_hook");
    const viaData = await provider.getWebhookActionAndData({
      data: { data: cb.dataB64, signature: cb.signature },
      rawData: "",
      headers: {},
    });
    expect(viaData.action).toBe("authorized");
    expect(viaData.data?.session_id).toBe("lp_prov_hook");
    expect((await ledger.getInvoice("lp_prov_hook"))?.status).toBe(
      "authorized",
    );

    // rawData fallback on a second order.
    await provider.initiatePayment({
      amount: 680,
      currency_code: "UAH",
      data: { session_id: "lp_prov_hook2" },
      context: { idempotency_key: "lp_prov_hook2" },
    });
    const cb2 = signedCallback("lp_prov_hook2");
    const rawBody = new URLSearchParams({
      data: cb2.dataB64,
      signature: cb2.signature,
    }).toString();
    const viaRaw = await provider.getWebhookActionAndData({
      data: {},
      rawData: rawBody,
      headers: {},
    });
    expect(viaRaw.action).toBe("authorized");
    expect(viaRaw.data?.session_id).toBe("lp_prov_hook2");
  });

  it("getWebhookActionAndData with a bad signature causes no state change", async () => {
    const { ledger, provider } = makeProvider();
    await provider.initiatePayment({
      amount: 680,
      currency_code: "UAH",
      data: { session_id: "lp_prov_badhook" },
      context: { idempotency_key: "lp_prov_badhook" },
    });
    const cb = signedCallback("lp_prov_badhook");
    const res = await provider.getWebhookActionAndData({
      data: { data: cb.dataB64, signature: "bogus" },
      rawData: "",
      headers: {},
    });
    expect(res.action).toBe("pending");
    expect((await ledger.getInvoice("lp_prov_badhook"))?.status).toBe(
      "pending",
    );
  });
});

describe("liqpayPaymentModules env gating (ADR 0015)", () => {
  it("returns [] without sandbox env vars and with live (non-sandbox_) keys", () => {
    expect(liqpayPaymentModules({})).toEqual([]);
    expect(
      liqpayPaymentModules({
        LIQPAY_SANDBOX_PUBLIC_KEY: "live_public",
        LIQPAY_SANDBOX_PRIVATE_KEY: "live_private",
      }),
    ).toEqual([]);
    expect(
      liqpayPaymentModules({ LIQPAY_SANDBOX_PUBLIC_KEY: PUBLIC_KEY }),
    ).toEqual([]);
  });

  it("registers the payment module only with both sandbox_-prefixed keys", () => {
    const modules = liqpayPaymentModules({
      LIQPAY_SANDBOX_PUBLIC_KEY: PUBLIC_KEY,
      LIQPAY_SANDBOX_PRIVATE_KEY: PRIVATE_KEY,
      DATABASE_URL: "postgresql://user:pass@127.0.0.1:54329/life_medusa_dev",
    });
    expect(modules.length).toBe(1);
    const top = modules[0] as {
      resolve: string;
      options: {
        providers: Array<{ id: string; options: Record<string, unknown> }>;
      };
    };
    expect(top.resolve).toBe("@medusajs/medusa/payment");
    expect(top.options.providers[0].id).toBe("sandbox");
    expect(top.options.providers[0].options["publicKey"]).toBe(PUBLIC_KEY);
    expect(top.options.providers[0].options["privateKey"]).toBe(PRIVATE_KEY);
  });

  it("fails closed without DATABASE_URL when sandbox keys are present (M3)", () => {
    expect(() =>
      liqpayPaymentModules({
        LIQPAY_SANDBOX_PUBLIC_KEY: PUBLIC_KEY,
        LIQPAY_SANDBOX_PRIVATE_KEY: PRIVATE_KEY,
      }),
    ).toThrow("DATABASE_URL is missing");
    expect(() => liqpayPaymentModules({ DATABASE_URL: "" })).not.toThrow();
    expect(liqpayPaymentModules({})).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Independent-review regressions: B1–B5, M1–M4, cheap nits            */
/* ------------------------------------------------------------------ */

/** Ledger double mimicking Postgres ON CONFLICT amount-immutability. */
class PostgresMimicLedger extends TestLiqpayLedger {
  override async saveInvoice(record: LedgerInvoiceRecord): Promise<void> {
    const existing = await this.getInvoice(record.invoiceId);
    if (existing) {
      await super.saveInvoice({
        ...existing,
        status: record.status,
        updatedAt: record.updatedAt,
      });
      return;
    }
    await super.saveInvoice(record);
  }
}

function makeProviderWith(
  transport: FakeLiqpayTransport,
  ledger: TestLiqpayLedger,
  extra: { onSignatureAlgorithm?: (a: "sha1" | "sha3-256") => void } = {},
) {
  return new LiqpayPaymentProvider(
    {},
    {
      publicKey: PUBLIC_KEY,
      privateKey: PRIVATE_KEY,
      ledger,
      transport,
      onSignatureAlgorithm: extra.onSignatureAlgorithm,
    },
  );
}

describe("Review regressions B1: real Medusa BigNumber amounts", () => {
  it("initiatePayment accepts REAL BigNumber instances (number and string constructed)", async () => {
    const transport = new FakeLiqpayTransport();
    const ledger = new TestLiqpayLedger();
    const provider = makeProviderWith(transport, ledger);

    const byNumber = await provider.initiatePayment({
      amount: new BigNumber(680),
      currency_code: "UAH",
      data: { session_id: "lp_bn_1" },
      context: { idempotency_key: "lp_bn_1" },
    });
    expect(byNumber.status).toBe("pending");
    expect((await ledger.getInvoice("lp_bn_1"))?.amountKopecks).toBe(68000);

    const byString = await provider.initiatePayment({
      amount: new BigNumber("680.00"),
      currency_code: "UAH",
      data: { session_id: "lp_bn_2" },
      context: { idempotency_key: "lp_bn_2" },
    });
    expect(byString.status).toBe("pending");
    expect((await ledger.getInvoice("lp_bn_2"))?.amountKopecks).toBe(68000);
  });

  it("refundPayment accepts raw {value,precision}, bignumber.js instances, and real BigNumber", async () => {
    const transport = new FakeLiqpayTransport();
    const ledger = new TestLiqpayLedger();
    const provider = makeProviderWith(transport, ledger);
    const initiated = await provider.initiatePayment({
      amount: new BigNumber(100),
      currency_code: "UAH",
      data: { session_id: "lp_bn_ref" },
      context: { idempotency_key: "lp_bn_ref" },
    });
    await simulateBrowserHold(transport, "lp_bn_ref");
    await provider.authorizePayment({ data: initiated.data });
    await provider.capturePayment({ data: initiated.data });

    // Raw deserialized shape {value, precision} (value already major).
    const rawAmount = { ...new BigNumber(40).raw } as {
      value: string;
      precision: number;
    };
    expect(rawAmount.value).toBeDefined();
    await provider.refundPayment({
      amount: rawAmount as never,
      data: initiated.data,
    });
    expect((await ledger.getInvoice("lp_bn_ref"))?.status).toBe("captured");

    // bignumber.js instance (has toNumber) via BigNumber.bigNumber.
    // Full-amount single refund (v1 partials do not accumulate).
    const jsAmount = new BigNumber(100).bigNumber as never;
    await provider.refundPayment({
      amount: jsAmount,
      data: initiated.data,
    });
    expect((await ledger.getInvoice("lp_bn_ref"))?.status).toBe("refunded");
  });
});

describe("Review regressions B2: no raw-status fallback bypassing FSM/invariants", () => {
  it("pending invoice + provider success is NOT captured via authorize/getPaymentStatus", async () => {
    const transport = new FakeLiqpayTransport();
    const ledger = new TestLiqpayLedger();
    const provider = makeProviderWith(transport, ledger);
    const initiated = await provider.initiatePayment({
      amount: 100,
      currency_code: "UAH",
      data: { session_id: "lp_b2_1" },
      context: { idempotency_key: "lp_b2_1" },
    });
    await simulateBrowserHold(transport, "lp_b2_1");
    transport.setStatus("lp_b2_1", "success");

    const authorized = await provider.authorizePayment({
      data: initiated.data,
    });
    expect(authorized.status).toBe("error");
    expect(authorized.status).not.toBe("captured");
    expect((await ledger.getInvoice("lp_b2_1"))?.status).toBe("pending");

    const status = await provider.getPaymentStatus({ data: initiated.data });
    expect(status.status).toBe("error");
    expect((await ledger.getInvoice("lp_b2_1"))?.status).toBe("pending");
  });

  it("provider amount mismatch is NOT authorized; retrievePayment throws", async () => {
    const transport = new FakeLiqpayTransport();
    const ledger = new TestLiqpayLedger();
    const provider = makeProviderWith(transport, ledger);
    const initiated = await provider.initiatePayment({
      amount: 100,
      currency_code: "UAH",
      data: { session_id: "lp_b2_2" },
      context: { idempotency_key: "lp_b2_2" },
    });
    transport.requestAction = async (action: string) => {
      if (action === "status") {
        return {
          status: "hold_wait",
          order_id: "lp_b2_2",
          amount: 999,
          currency: "UAH",
          public_key: PUBLIC_KEY,
        };
      }
      if (action === "hold") {
        return { status: "hold_wait", order_id: "lp_b2_2" };
      }
      throw new Error(`unexpected ${action}`);
    };

    const authorized = await provider.authorizePayment({
      data: initiated.data,
    });
    expect(authorized.status).toBe("error");
    expect(authorized.status).not.toBe("authorized");
    expect((await ledger.getInvoice("lp_b2_2"))?.status).toBe("pending");

    await expect(
      provider.retrievePayment({ data: initiated.data }),
    ).rejects.toThrow();
  });
});

describe("Review regressions B3/B4/M1/M4 + nits (adapter)", () => {
  it("createPayment performs NO transport action, persists a pending invoice and returns a SHA3-signed payload (B3; spike 2026-12-16)", async () => {
    const { ledger, adapter, transport } = makeAdapter();
    let calls = 0;
    const original = transport.requestAction.bind(transport);
    transport.requestAction = async (action, params) => {
      calls++;
      return original(action, params);
    };
    const result = await adapter.createPayment({
      orderId: "lp_b3_1",
      amountKopecks: 10000,
      description: "browser checkout only",
    });
    // The server-side hold registration was removed: hold creation is
    // browser-checkout-only (LiqPay rejects server `hold` with err_missing).
    expect(calls).toBe(0);

    expect(result.action).toBe("hold");
    expect(result.checkoutUrl).toBe("https://www.liqpay.ua/api/3/checkout");
    // Signature verifies with SHA3-256 (provider-confirmed) and NOT SHA1.
    expect(
      detectLiqpaySignatureAlgorithm(
        result.data,
        result.signature,
        PRIVATE_KEY,
      ),
    ).toBe("sha3-256");
    expect(result.signature).toBe(independentSha3(result.data, PRIVATE_KEY));
    expect(signLiqpayData(result.data, PRIVATE_KEY)).not.toBe(result.signature);

    // The invoice MUST still be persisted: the callback path returns 422
    // for an unknown invoice.
    const record = await ledger.getInvoice("lp_b3_1");
    expect(record?.status).toBe("pending");
    expect(record?.paymentType).toBe("hold");
    expect(record?.amountKopecks).toBe(10000);
  });

  it("createPayment is idempotent for the same orderId and rejects an amount change (spike fix)", async () => {
    const { ledger, adapter } = makeAdapter();
    const first = await adapter.createPayment({
      orderId: "lp_idem_1",
      amountKopecks: 10000,
      description: "idempotent",
    });
    const repeat = await adapter.createPayment({
      orderId: "lp_idem_1",
      amountKopecks: 10000,
      description: "idempotent",
    });
    expect(repeat.signature).toBe(first.signature);
    expect((await ledger.getInvoice("lp_idem_1"))?.amountKopecks).toBe(10000);

    await expect(
      adapter.createPayment({
        orderId: "lp_idem_1",
        amountKopecks: 20000,
        description: "idempotent",
      }),
    ).rejects.toThrow("amount change after initiation");
    expect((await ledger.getInvoice("lp_idem_1"))?.amountKopecks).toBe(10000);
  });

  it("createPayment refuses to re-initiate an invoice that already left pending (review F2)", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_reinit_1",
      amountKopecks: 10000,
      description: "re-init guard",
    });
    // A hold callback moves the invoice pending -> authorized.
    expect(
      (
        await adapter.processCallback(
          signedCallback("lp_reinit_1", { amount: "100.00" }),
        )
      ).valid,
    ).toBe(true);
    expect((await ledger.getInvoice("lp_reinit_1"))?.status).toBe("authorized");

    // Same amount, but a non-pending invoice must not yield a fresh
    // checkout payload: the callback path could no longer reconcile it.
    await expect(
      adapter.createPayment({
        orderId: "lp_reinit_1",
        amountKopecks: 10000,
        description: "re-init guard",
      }),
    ).rejects.toThrow("only pending invoices can be initiated again");
    expect((await ledger.getInvoice("lp_reinit_1"))?.status).toBe("authorized");
  });

  it("provider failure statuses throw LiqpayProviderStatusError with action and err_code (change E)", async () => {
    // captureHold failure.
    {
      const { transport, ledger, adapter } = makeAdapter();
      await adapter.createPayment({
        orderId: "lp_perr_cap",
        amountKopecks: 10000,
        description: "capture error",
      });
      expect(
        (
          await adapter.processCallback(
            signedCallback("lp_perr_cap", { amount: "100.00" }),
          )
        ).valid,
      ).toBe(true);
      await simulateBrowserHold(transport, "lp_perr_cap");
      transport.requestAction = async () => ({
        status: "failure",
        err_code: "err_hold_cap",
      });
      const err = await adapter.captureHold("lp_perr_cap").then(
        () => null,
        (e: unknown) => e as LiqpayProviderStatusError,
      );
      expect(err).toBeInstanceOf(LiqpayProviderStatusError);
      expect(err?.action).toBe("hold_completion");
      expect(err?.providerStatus).toBe("failure");
      expect(err?.errCode).toBe("err_hold_cap");
      // No ledger change on provider failure.
      expect((await ledger.getInvoice("lp_perr_cap"))?.status).toBe(
        "authorized",
      );
    }

    // refundPayment failure.
    {
      const { transport, ledger, adapter } = makeAdapter();
      await adapter.createPayment({
        orderId: "lp_perr_ref",
        amountKopecks: 10000,
        description: "refund error",
      });
      expect(
        (
          await adapter.processCallback(
            signedCallback("lp_perr_ref", { amount: "100.00" }),
          )
        ).valid,
      ).toBe(true);
      await simulateBrowserHold(transport, "lp_perr_ref");
      await adapter.captureHold("lp_perr_ref");
      expect((await ledger.getInvoice("lp_perr_ref"))?.status).toBe("captured");

      transport.requestAction = async () => ({
        status: "failure",
        err_code: "err_ref",
      });
      const err = await adapter.refundPayment("lp_perr_ref", 5000).then(
        () => null,
        (e: unknown) => e as LiqpayProviderStatusError,
      );
      expect(err).toBeInstanceOf(LiqpayProviderStatusError);
      expect(err?.action).toBe("refund");
      expect(err?.errCode).toBe("err_ref");
      expect((await ledger.getInvoice("lp_perr_ref"))?.status).toBe("captured");
    }

    // cancelHold failure (review F5).
    {
      const { transport, ledger, adapter } = makeAdapter();
      await adapter.createPayment({
        orderId: "lp_perr_can",
        amountKopecks: 10000,
        description: "cancel error",
      });
      expect(
        (
          await adapter.processCallback(
            signedCallback("lp_perr_can", { amount: "100.00" }),
          )
        ).valid,
      ).toBe(true);
      await simulateBrowserHold(transport, "lp_perr_can");
      expect((await ledger.getInvoice("lp_perr_can"))?.status).toBe(
        "authorized",
      );

      transport.requestAction = async () => ({
        status: "failure",
        err_code: "err_cancel",
      });
      const err = await adapter.cancelHold("lp_perr_can").then(
        () => null,
        (e: unknown) => e as LiqpayProviderStatusError,
      );
      expect(err).toBeInstanceOf(LiqpayProviderStatusError);
      expect(err?.action).toBe("refund");
      expect(err?.providerStatus).toBe("failure");
      expect(err?.errCode).toBe("err_cancel");
      // No ledger change on provider failure.
      expect((await ledger.getInvoice("lp_perr_can"))?.status).toBe(
        "authorized",
      );
    }
  });

  it("real sandbox refund response shape parses and maps to reversed (spike 2026-12-16)", async () => {
    const { transport, ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_ref_shape",
      amountKopecks: 10000,
      description: "refund shape",
    });
    const cb = signedCallback("lp_ref_shape", { amount: "100.00" });
    expect((await adapter.processCallback(cb)).valid).toBe(true);
    await simulateBrowserHold(transport, "lp_ref_shape");
    await adapter.captureHold("lp_ref_shape");

    // Exactly the 4 keys observed live; `wait_amount` is a BOOLEAN true,
    // and there is no action/order_id/amount in the response.
    transport.requestAction = async () => ({
      status: "reversed",
      wait_amount: true,
      payment_id: 1234567890,
      result: "ok",
    });
    const res = await adapter.refundPayment("lp_ref_shape", 5000);
    expect(res.success).toBe(true);
    expect(res.refundedKopecks).toBe(5000);
    // Partial refund keeps the captured status.
    expect((await ledger.getInvoice("lp_ref_shape"))?.status).toBe("captured");

    // Pin the SCHEMA change itself (review F1): the action-response schema
    // is non-strict, so "it parses" alone does NOT prove `wait_amount` /
    // `result` are typed — they would be silently stripped on the old
    // schema. Assert the parsed result actually RETAINS them.
    const parsed = LiqpayActionResponseSchema.parse({
      status: "reversed",
      wait_amount: true,
      payment_id: 1234567890,
      result: "ok",
    });
    expect(parsed.wait_amount).toBe(true);
    expect(parsed.result).toBe("ok");
    expect(JSON.stringify(parsed)).toContain("wait_amount");
  });

  it("the full real sandbox callback (37 fields) parses and persists the newly-typed fields", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_full_1",
      amountKopecks: 68000,
      description: "full callback",
    });
    // Synthetic values only — no real keys, PII or card data.
    const full: Record<string, unknown> = {
      version: 7,
      action: "hold",
      payment_id: 987654321,
      status: "hold_wait",
      public_key: PUBLIC_KEY,
      order_id: "lp_full_1",
      amount: 680,
      currency: "UAH",
      description: "Оплата lp_full_1",
      create_date: CREATE_MS,
      acq_id: 111222,
      agent_commission: 0,
      amount_bonus: 0,
      amount_credit: 680,
      amount_debit: 0,
      amount_debit_total: 0,
      commission_credit: 0,
      commission_debit: 0,
      currency_credit: "UAH",
      currency_debit: "UAH",
      ip: "203.0.113.7",
      is_3ds: false,
      language: "uk",
      liqpay_order_id: "syn-0001",
      mpi_eci: "05",
      paytype: "card",
      receiver_commission: 0,
      sender_bonus: 0,
      sender_card_bank: "syn-bank",
      sender_card_country: "804",
      sender_card_mask2: "4444****1111",
      sender_card_type: "visa",
      sender_commission: 0,
      sender_first_name: "Syn",
      sender_last_name: "Thetic",
      transaction_id: 987654321,
      type: "hold",
    };
    expect(Object.keys(full)).toHaveLength(37);
    const dataB64 = encodeLiqpayData(full);
    const res = await adapter.processCallback({
      dataB64,
      signature: independentSha3(dataB64, PRIVATE_KEY),
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.providerStatus).toBe("hold_wait");
      expect(res.medusaStatus).toBe("authorized");
    }
    const events = ledger.getEvents();
    expect(events.length).toBe(1);
    const stored = events[0].rawPayload;
    // Newly typed non-PII fields survive into the persisted payload.
    for (const field of [
      "language",
      "mpi_eci",
      "agent_commission",
      "receiver_commission",
      "amount_bonus",
      "amount_credit",
      "amount_debit",
      "amount_debit_total",
      "currency_credit",
      "currency_debit",
    ]) {
      expect(stored).toContain(`"${field}"`);
    }
  });

  it("maximal documented callback succeeds with unknown fields stripped (M1)", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_m1_1",
      amountKopecks: 68000,
      description: "maximal",
    });
    const cb = signedCallback("lp_m1_1", {
      acq_id: "acq-777",
      liqpay_order_id: 555000111,
      ip: "203.0.113.10",
      sender_card_type: "visa",
      amt: 680,
      sender_card_mask2: "4444****1111",
      sender_email: "max@example.com",
      sender_first_name: "Ivan",
      future_unknown_field: "strip-me",
      another_unknown: { nested: true },
    });
    const res = await adapter.processCallback(cb);
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.medusaStatus).toBe("authorized");
    }
    expect((await ledger.getInvoice("lp_m1_1"))?.status).toBe("authorized");
  });

  it("two different intermediate callbacks are both valid no-ops, no ledger events (M4)", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_m4_1",
      amountKopecks: 68000,
      description: "intermediates",
    });
    const first = signedCallback("lp_m4_1", { status: "processing" });
    const second = signedCallback("lp_m4_1", {
      status: "wait_secure",
      end_date: String(END_MS + 30_000),
    });
    const r1 = await adapter.processCallback(first);
    const r2 = await adapter.processCallback(second);
    expect(r1.valid).toBe(true);
    expect(r2.valid).toBe(true);
    if (r1.valid && r2.valid) {
      expect(r1.medusaStatus).toBe("pending");
      expect(r2.medusaStatus).toBe("pending");
    }
    expect(ledger.getEvents().length).toBe(0);
    expect((await ledger.getInvoice("lp_m4_1"))?.status).toBe("pending");
  });

  it("expired callback maps to failed (M4)", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_m4_exp",
      amountKopecks: 68000,
      description: "expired",
    });
    const cb = signedCallback("lp_m4_exp", { status: "expired" });
    const res = await adapter.processCallback(cb);
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.medusaStatus).toBe("failed");
    }
    expect((await ledger.getInvoice("lp_m4_exp"))?.status).toBe("failed");
  });

  it("bare sandbox_ prefix is rejected (nit)", () => {
    expect(() =>
      LiqpayPaymentProvider.validateOptions({
        publicKey: "sandbox_",
        privateKey: PRIVATE_KEY,
      }),
    ).toThrow();
    expect(() =>
      LiqpayPaymentProvider.validateOptions({
        publicKey: PUBLIC_KEY,
        privateKey: "sandbox_",
      }),
    ).toThrow();
  });

  it("split rule without public_key / non-positive amount is rejected (nit)", async () => {
    const { adapter } = makeAdapter();
    await expect(
      adapter.createPayment({
        orderId: "lp_split_nit",
        amountKopecks: 10000,
        description: "bad rule",
        splitRules: [{ amount: 100 } as never],
      }),
    ).rejects.toThrow("splitRules entries are invalid");
    await expect(
      adapter.createPayment({
        orderId: "lp_split_nit2",
        amountKopecks: 10000,
        description: "bad rule 2",
        splitRules: [{ public_key: "sandbox_x", amount: 0 }],
      }),
    ).rejects.toThrow("splitRules entries are invalid");
  });

  it("customer field is redacted from persisted payload (nit)", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_pii_cust",
      amountKopecks: 68000,
      description: "pii customer",
    });
    const cb = signedCallback("lp_pii_cust", {
      customer: "secret-customer-value",
    });
    expect((await adapter.processCallback(cb)).valid).toBe(true);
    const events = ledger.getEvents();
    expect(events.length).toBe(1);
    expect(events[0].rawPayload).not.toContain("secret-customer-value");
    expect(events[0].rawPayload).not.toContain('"customer"');
  });

  it("persisted payload contains no ip, sender_phone, or unknown fields (M1 residual)", async () => {
    const { ledger, adapter } = makeAdapter();
    await adapter.createPayment({
      orderId: "lp_pii_stored",
      amountKopecks: 68000,
      description: "stored payload redaction",
    });
    const cb = signedCallback("lp_pii_stored", {
      ip: "203.0.113.99",
      sender_phone: "+380679998877",
      unknown_future_field: "must-never-persist",
    });
    expect((await adapter.processCallback(cb)).valid).toBe(true);
    const events = ledger.getEvents();
    expect(events.length).toBe(1);
    const stored = events[0].rawPayload;
    expect(stored).not.toContain("203.0.113.99");
    expect(stored).not.toContain("+380679998877");
    expect(stored).not.toContain("must-never-persist");
    expect(stored).not.toContain('"ip"');
    expect(stored).not.toContain('"sender_phone"');
    expect(stored).not.toContain("unknown_future_field");
    // Sanity: typed non-PII fields DO persist.
    expect(stored).toContain('"order_id":"lp_pii_stored"');
  });

  it("oversized HTTP response body is an error, single attempt on refund (nit)", async () => {
    const originalFetch = global.fetch;
    let calls = 0;
    global.fetch = vi.fn(async () => {
      calls++;
      return new Response("x".repeat(5000), { status: 200 });
    }) as typeof fetch;
    try {
      const transport = new LiqpayHttpTransport({
        publicKey: PUBLIC_KEY,
        privateKey: PRIVATE_KEY,
        baseUrl: "https://sandbox.liqpay.local/api/",
        maxResponseBytes: 100,
      });
      await expect(
        transport.requestAction("refund", { order_id: "lp_big_1" }),
      ).rejects.toThrow("exceeds maximum size");
      expect(calls).toBe(1);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe("Review regressions B4: updatePayment v1 semantics", () => {
  it("Postgres-mimic ledger: same-amount regenerates, amount change throws and never desyncs", async () => {
    const transport = new FakeLiqpayTransport();
    const ledger = new PostgresMimicLedger();
    const provider = makeProviderWith(transport, ledger);
    const initiated = await provider.initiatePayment({
      amount: new BigNumber(680),
      currency_code: "UAH",
      data: { session_id: "lp_b4_1" },
      context: { idempotency_key: "lp_b4_1" },
    });

    const updated = await provider.updatePayment({
      amount: new BigNumber("680.00"),
      currency_code: "UAH",
      data: initiated.data,
    });
    expect(updated.status).toBe("pending");
    expect(updated.data?.["order_id"]).toBe("lp_b4_1");
    expect(typeof updated.data?.["signature"]).toBe("string");

    await expect(
      provider.updatePayment({
        amount: 700,
        currency_code: "UAH",
        data: initiated.data,
      }),
    ).rejects.toThrow("amount change after initiation");

    // Ledger amount must still be the original (Postgres would not have
    // updated it either) — no silent desync.
    expect((await ledger.getInvoice("lp_b4_1"))?.amountKopecks).toBe(68000);
  });

  it("missing order_id throws (never invents); non-pending throws (B4)", async () => {
    const transport = new FakeLiqpayTransport();
    const ledger = new PostgresMimicLedger();
    const provider = makeProviderWith(transport, ledger);

    await expect(
      provider.updatePayment({
        amount: 100,
        currency_code: "UAH",
        data: {},
      }),
    ).rejects.toThrow("requires order_id");

    const initiated = await provider.initiatePayment({
      amount: 100,
      currency_code: "UAH",
      data: { session_id: "lp_b4_2" },
      context: { idempotency_key: "lp_b4_2" },
    });
    await simulateBrowserHold(transport, "lp_b4_2");
    await provider.authorizePayment({ data: initiated.data });
    expect((await ledger.getInvoice("lp_b4_2"))?.status).toBe("authorized");

    await expect(
      provider.updatePayment({
        amount: 100,
        currency_code: "UAH",
        data: initiated.data,
      }),
    ).rejects.toThrow("only pending invoices can be updated");
  });
});

describe("Review regressions B5/M2/nit: webhook actions, capture amount, signature wiring", () => {
  it("authorized -> reversed webhook maps to provider action canceled (B5)", async () => {
    const transport = new FakeLiqpayTransport();
    const ledger = new TestLiqpayLedger();
    const provider = makeProviderWith(transport, ledger);
    await provider.initiatePayment({
      amount: 680,
      currency_code: "UAH",
      data: { session_id: "lp_b5_1" },
      context: { idempotency_key: "lp_b5_1" },
    });
    const hold = signedCallback("lp_b5_1");
    const holdRes = await provider.getWebhookActionAndData({
      data: { data: hold.dataB64, signature: hold.signature },
      rawData: "",
      headers: {},
    });
    expect(holdRes.action).toBe("authorized");

    const reversed = signedCallback("lp_b5_1", {
      status: "reversed",
      action: "refund",
      end_date: String(END_MS + 60_000),
    });
    const revRes = await provider.getWebhookActionAndData({
      data: { data: reversed.dataB64, signature: reversed.signature },
      rawData: "",
      headers: {},
    });
    expect(revRes.action).toBe("canceled");
    expect((await ledger.getInvoice("lp_b5_1"))?.status).toBe("canceled");
  });

  it("capturePayment always sends the FULL authorized amount (M2)", async () => {
    const transport = new FakeLiqpayTransport();
    const ledger = new TestLiqpayLedger();
    const provider = makeProviderWith(transport, ledger);
    const initiated = await provider.initiatePayment({
      amount: 250,
      currency_code: "UAH",
      data: { session_id: "lp_m2_1" },
      context: { idempotency_key: "lp_m2_1" },
    });
    await simulateBrowserHold(transport, "lp_m2_1", 250);
    await provider.authorizePayment({ data: initiated.data });

    const seen: Array<{ action: string; params: Record<string, unknown> }> = [];
    const original = transport.requestAction.bind(transport);
    transport.requestAction = async (action, params) => {
      seen.push({ action, params });
      return original(action, params);
    };
    await provider.capturePayment({ data: initiated.data });
    const completion = seen.find((s) => s.action === "hold_completion");
    expect(completion?.params["amount"]).toBe(250);
    expect(completion?.params["order_id"]).toBe("lp_m2_1");
  });

  it("provider wires onSignatureAlgorithm through to the verifier (nit)", async () => {
    const matched: string[] = [];
    const transport = new FakeLiqpayTransport();
    const ledger = new TestLiqpayLedger();
    const provider = makeProviderWith(transport, ledger, {
      onSignatureAlgorithm: (a) => matched.push(a),
    });
    await provider.initiatePayment({
      amount: 680,
      currency_code: "UAH",
      data: { session_id: "lp_sigwire" },
      context: { idempotency_key: "lp_sigwire" },
    });
    const cb = signedCallback("lp_sigwire");
    const res = await provider.getWebhookActionAndData({
      data: { data: cb.dataB64, signature: cb.signature },
      rawData: "",
      headers: {},
    });
    expect(res.action).toBe("authorized");
    expect(matched).toContain("sha1");
  });
});
