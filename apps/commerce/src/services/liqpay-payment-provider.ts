import { Pool } from "pg";
import {
  AbstractPaymentProvider,
  BigNumber,
  MedusaError,
} from "@medusajs/framework/utils";
import type {
  AuthorizePaymentInput,
  AuthorizePaymentOutput,
  CancelPaymentInput,
  CancelPaymentOutput,
  CapturePaymentInput,
  CapturePaymentOutput,
  DeletePaymentInput,
  DeletePaymentOutput,
  GetPaymentStatusInput,
  GetPaymentStatusOutput,
  InitiatePaymentInput,
  InitiatePaymentOutput,
  PaymentActions,
  PaymentSessionStatus,
  ProviderWebhookPayload,
  RefundPaymentInput,
  RefundPaymentOutput,
  RetrievePaymentInput,
  RetrievePaymentOutput,
  UpdatePaymentInput,
  UpdatePaymentOutput,
  WebhookActionResult,
} from "@medusajs/framework/types";
import {
  LiqpayHttpTransport,
  LiqpaySandboxPaymentAdapter,
  assertSandboxKeys,
  type LiqpayTransport,
} from "./liqpay-payment-adapter.js";
import {
  PostgresWebhookEventLedger,
  type PostgresPoolLike,
} from "./postgres-webhook-ledger.js";
import type {
  MedusaPaymentStatus,
  WebhookEventLedger,
} from "./monobank-payment-adapter.js";

/**
 * ============================================================================
 * LiqPay Sandbox Payment Provider for Medusa v2.18 (ADR 0015)
 * ============================================================================
 * Thin wrapper over `LiqpaySandboxPaymentAdapter`. SANDBOX ONLY:
 * `validateOptions` hard-rejects any non-`sandbox_`-prefixed key, and the
 * module is registered only when sandbox env vars are present (see
 * `src/modules/liqpay-payment/config.ts`). Live keys are never accepted.
 */

export type LiqpayProviderOptions = {
  publicKey: string;
  privateKey: string;
  serverUrl?: string;
  resultUrl?: string;
  /** Injected by config in production; tests pass an in-memory fake. */
  ledger?: WebhookEventLedger;
  pool?: PostgresPoolLike;
  databaseUrl?: string;
  /** Test seam; production defaults to `LiqpayHttpTransport`. */
  transport?: LiqpayTransport;
  /**
   * Secret-free observability: invoked with the signature algorithm that
   * matched a webhook (`"sha1"` | `"sha3-256"`). Wire to structured logs.
   */
  onSignatureAlgorithm?: (algorithm: "sha1" | "sha3-256") => void;
};

/**
 * Converts any Medusa `BigNumberInput` shape to major UAH units.
 *
 * Probed against installed `@medusajs/utils@2.18.0` `BigNumber`
 * (dist/totals/big-number.js): the class exposes NO `toNumber()`; it has
 * `numeric_`/`raw_`/`bignumber_` own fields, `numeric`/`raw`/`bigNumber`
 * getters, `toJSON()`/`valueOf()`. Its raw form `{value, precision}`
 * stores `value` ALREADY in major units as a decimal string
 * (e.g. `new BigNumber(680).raw === {value:"680.00000000000000000",
 * precision:20}`) — precision is a significant-digit count, NOT a
 * scaling exponent, so major = Number(value) (the class's own
 * constructor does exactly `new BigNumberJS(rawValue.value)`).
 * Supported shapes, in order: number, numeric string, bignumber.js
 * `{toNumber()}`, Medusa BigNumber instance (`numeric` getter /
 * `numeric_` / `bigNumber.toNumber()`), raw `{value, precision}`
 * (plain object deserialized from stored JSON).
 */
function amountToMajor(amount: unknown): number {
  if (typeof amount === "number") {
    return amount;
  }
  if (typeof amount === "string") {
    return Number(amount);
  }
  if (amount !== null && typeof amount === "object") {
    const obj = amount as Record<string, unknown>;
    if (typeof obj["toNumber"] === "function") {
      return (obj["toNumber"] as () => number)();
    }
    if (typeof obj["numeric"] === "number") {
      return obj["numeric"];
    }
    if (typeof obj["numeric_"] === "number") {
      return obj["numeric_"];
    }
    const inner = obj["bigNumber"] as { toNumber?: unknown } | undefined;
    if (inner && typeof inner.toNumber === "function") {
      return (inner.toNumber as () => number)();
    }
    const innerUnderscore = obj["bignumber_"] as
      { toNumber?: unknown } | undefined;
    if (innerUnderscore && typeof innerUnderscore.toNumber === "function") {
      return (innerUnderscore.toNumber as () => number)();
    }
    if (typeof obj["value"] === "string" || typeof obj["value"] === "number") {
      // Raw {value, precision}: value is already major units (see above).
      return Number(obj["value"]);
    }
    if (typeof obj["raw"] === "object" && obj["raw"] !== null) {
      const rawValue = (obj["raw"] as Record<string, unknown>)["value"];
      if (typeof rawValue === "string" || typeof rawValue === "number") {
        return Number(rawValue);
      }
    }
    if (typeof obj["valueOf"] === "function") {
      const primitive = (obj["valueOf"] as () => unknown)();
      if (typeof primitive === "number" || typeof primitive === "string") {
        return Number(primitive);
      }
    }
  }
  throw new MedusaError(
    MedusaError.Types.INVALID_DATA,
    "LiqPay provider requires a numeric amount",
  );
}

function amountToKopecks(amount: unknown): number {
  const major = amountToMajor(amount);
  const kopecks = Math.round(major * 100);
  if (!Number.isSafeInteger(kopecks) || kopecks <= 0) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "LiqPay amount must be a positive amount in UAH",
    );
  }
  return kopecks;
}

function orderIdFromData(
  data: Record<string, unknown> | undefined,
): string | null {
  if (!data) {
    return null;
  }
  const candidate = data["order_id"] ?? data["id"];
  return typeof candidate === "string" && candidate.trim().length > 0
    ? candidate
    : null;
}

function assertUah(currencyCode: string): void {
  if (currencyCode.toUpperCase() !== "UAH") {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `LiqPay sandbox provider supports UAH only, got ${currencyCode}`,
    );
  }
}

export class LiqpayPaymentProvider extends AbstractPaymentProvider<LiqpayProviderOptions> {
  static identifier = "liqpay";

  protected readonly adapter_: LiqpaySandboxPaymentAdapter;
  protected readonly ledger_: WebhookEventLedger;

  static validateOptions(options: Record<string, unknown>): void {
    const publicKey = options["publicKey"];
    const privateKey = options["privateKey"];
    if (typeof publicKey !== "string" || publicKey.trim().length === 0) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay provider requires a publicKey option",
      );
    }
    if (typeof privateKey !== "string" || privateKey.trim().length === 0) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay provider requires a privateKey option",
      );
    }
    // Fail-closed sandbox arm: live keys are rejected outright.
    assertSandboxKeys(publicKey, privateKey);
  }

  constructor(cradle: Record<string, unknown>, options: LiqpayProviderOptions) {
    super(cradle, options);
    LiqpayPaymentProvider.validateOptions(
      options as unknown as Record<string, unknown>,
    );

    const ledger =
      options.ledger ??
      (options.pool
        ? new PostgresWebhookEventLedger(options.pool, "liqpay")
        : options.databaseUrl
          ? new PostgresWebhookEventLedger(
              new Pool({ connectionString: options.databaseUrl }),
              "liqpay",
            )
          : null);
    if (!ledger) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay provider requires a ledger, pool, or databaseUrl option",
      );
    }
    this.ledger_ = ledger;

    const transport =
      options.transport ??
      new LiqpayHttpTransport({
        publicKey: options.publicKey,
        privateKey: options.privateKey,
      });

    this.adapter_ = new LiqpaySandboxPaymentAdapter({
      transport,
      ledger,
      publicKey: options.publicKey,
      privateKey: options.privateKey,
      serverUrl: options.serverUrl,
      resultUrl: options.resultUrl,
      onSignatureAlgorithm: options.onSignatureAlgorithm,
    });
  }

  /** Exposed for tests / reconciliation tooling. */
  get adapter(): LiqpaySandboxPaymentAdapter {
    return this.adapter_;
  }

  async initiatePayment(
    data: InitiatePaymentInput,
  ): Promise<InitiatePaymentOutput> {
    assertUah(data.currency_code);
    const amountKopecks = amountToKopecks(data.amount);
    // Medusa's internal payment session id is written to data.session_id
    // after caller-provided data is spread. context.idempotency_key is
    // optional and caller-overridable, so it is not a safe session mapping.
    const sessionId = data.data?.["session_id"];
    if (
      typeof sessionId !== "string" ||
      sessionId.trim().length === 0 ||
      sessionId !== sessionId.trim()
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay initiatePayment requires a valid Medusa session_id",
      );
    }
    const orderId = sessionId;
    const description =
      typeof data.data?.["description"] === "string" &&
      (data.data["description"] as string).trim().length > 0
        ? (data.data["description"] as string)
        : `Оплата замовлення ${orderId}`;

    const created = await this.adapter_.createPayment({
      orderId,
      amountKopecks,
      description,
    });

    return {
      id: orderId,
      status: "pending",
      data: {
        id: orderId,
        order_id: orderId,
        session_id: sessionId,
        checkout_url: created.checkoutUrl,
        // `data` + `signature` are public-safe: the signature is computed
        // over the public payload and reveals nothing about the key.
        data: created.data,
        signature: created.signature,
      },
    };
  }

  async updatePayment(data: UpdatePaymentInput): Promise<UpdatePaymentOutput> {
    assertUah(data.currency_code);
    const amountKopecks = amountToKopecks(data.amount);
    // v1 semantics (ADR 0015): the order_id must already exist in payment
    // data — never invent one. Only `pending` invoices are updateable, and
    // the amount is immutable after initiation: the Postgres ledger's
    // saveInvoice ON CONFLICT updates only status/updated_at, so silently
    // "changing" the amount here would desync checkout from the ledger
    // and fail every later callback with 422. Same-amount regeneration is
    // the only supported update.
    const orderId = orderIdFromData(data.data);
    if (!orderId) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay updatePayment requires order_id in payment data",
      );
    }
    const existing = await this.adapter_.getInvoice(orderId);
    if (!existing) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `LiqPay updatePayment: invoice ${orderId} not found in ledger`,
      );
    }
    if (existing.status !== "pending") {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `LiqPay updatePayment: invoice ${orderId} is ${existing.status}; only pending invoices can be updated`,
      );
    }
    if (existing.amountKopecks !== amountKopecks) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `LiqPay updatePayment: amount change after initiation is not supported in sandbox v1 (ledger ${existing.amountKopecks}, requested ${amountKopecks} kopecks)`,
      );
    }

    const description =
      typeof data.data?.["description"] === "string" &&
      (data.data["description"] as string).trim().length > 0
        ? (data.data["description"] as string)
        : `Оплата замовлення ${orderId}`;
    const checkout = this.adapter_.buildCheckoutPayload({
      orderId,
      amountKopecks,
      description,
    });

    return {
      status: "pending",
      data: {
        id: orderId,
        order_id: orderId,
        checkout_url: checkout.checkoutUrl,
        data: checkout.data,
        signature: checkout.signature,
      },
    };
  }

  async deletePayment(data: DeletePaymentInput): Promise<DeletePaymentOutput> {
    // No server-side payment exists before checkout; deletion is a no-op.
    return { data: data.data ?? {} };
  }

  /**
   * Maps the adapter's FSM-validated Medusa status to a Medusa payment
   * session status. Deliberately keyed off the SYNCED ledger status, never
   * the raw provider status: authorize/retrieve/getPaymentStatus must go
   * through `syncStatus` invariants (amount/currency/public-key/FSM), and
   * any adapter error surfaces as `error` — never as a raw-provider-status
   * success (ADR 0015, review B2).
   */
  private sessionStatusFromMedusa(
    status: MedusaPaymentStatus,
  ): PaymentSessionStatus {
    switch (status) {
      case "authorized":
        return "authorized";
      case "captured":
        return "captured";
      case "failed":
        return "error";
      case "canceled":
      case "refunded":
        return "canceled";
      default:
        return "pending_authorization";
    }
  }

  async authorizePayment(
    data: AuthorizePaymentInput,
  ): Promise<AuthorizePaymentOutput> {
    const orderId = orderIdFromData(data.data);
    if (!orderId) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay authorizePayment requires order_id in payment data",
      );
    }
    try {
      const synced = await this.adapter_.syncStatus(orderId);
      return {
        status: this.sessionStatusFromMedusa(synced.status),
        data: { id: orderId, order_id: orderId },
      };
    } catch {
      // No raw-status fallback: invariant/FSM failures (e.g. provider
      // `success` while still pending, amount mismatch) must never
      // authorize. Surface the contract error status instead.
      return {
        status: "error",
        data: { id: orderId, order_id: orderId },
      };
    }
  }

  async capturePayment(
    data: CapturePaymentInput,
  ): Promise<CapturePaymentOutput> {
    // PROVIDER-LAYER LIMITATION (Medusa 2.18): `CapturePaymentInput`
    // carries NO amount, so a partial capture request is undetectable at
    // this layer. This provider therefore always captures the FULL
    // authorized (hold) amount via the core adapter, whose full-only
    // rule is the enforcement point (ADR 0015 M2). Callers needing
    // partial capture must use the core adapter directly (unsupported in
    // sandbox v1).
    const orderId = orderIdFromData(data.data);
    if (!orderId) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay capturePayment requires order_id in payment data",
      );
    }
    await this.adapter_.captureHold(orderId);
    return { data: { id: orderId, order_id: orderId } };
  }

  async cancelPayment(data: CancelPaymentInput): Promise<CancelPaymentOutput> {
    const orderId = orderIdFromData(data.data);
    if (!orderId) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay cancelPayment requires order_id in payment data",
      );
    }
    const invoice = await this.adapter_.getInvoice(orderId);
    if (
      !invoice ||
      invoice.status === "pending" ||
      invoice.status === "canceled"
    ) {
      // Pending (unpaid) holds have no server-side hold to void: no-op.
      return { data: { id: orderId, order_id: orderId } };
    }
    await this.adapter_.cancelHold(orderId);
    return { data: { id: orderId, order_id: orderId } };
  }

  async refundPayment(data: RefundPaymentInput): Promise<RefundPaymentOutput> {
    const orderId = orderIdFromData(data.data);
    if (!orderId) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay refundPayment requires order_id in payment data",
      );
    }
    const amountKopecks = amountToKopecks(data.amount);
    await this.adapter_.refundPayment(orderId, amountKopecks);
    return { data: { id: orderId, order_id: orderId } };
  }

  async retrievePayment(
    data: RetrievePaymentInput,
  ): Promise<RetrievePaymentOutput> {
    const orderId = orderIdFromData(data.data);
    if (!orderId) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay retrievePayment requires order_id in payment data",
      );
    }
    let status: PaymentSessionStatus;
    let amountKopecks: number | null;
    try {
      const synced = await this.adapter_.syncStatus(orderId);
      status = this.sessionStatusFromMedusa(synced.status);
      amountKopecks =
        (await this.adapter_.getInvoice(orderId))?.amountKopecks ?? null;
    } catch (err) {
      // No raw-status fallback (B2): surface the invariant/FSM failure.
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        `LiqPay retrievePayment failed for ${orderId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return {
      data: {
        id: orderId,
        order_id: orderId,
        status,
        amount:
          amountKopecks !== null
            ? new BigNumber(amountKopecks / 100)
            : undefined,
      },
    };
  }

  async getPaymentStatus(
    data: GetPaymentStatusInput,
  ): Promise<GetPaymentStatusOutput> {
    const orderId = orderIdFromData(data.data);
    if (!orderId) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "LiqPay getPaymentStatus requires order_id in payment data",
      );
    }
    try {
      const synced = await this.adapter_.syncStatus(orderId);
      return { status: this.sessionStatusFromMedusa(synced.status) };
    } catch {
      // No raw-status fallback (B2): invariant/FSM failures surface as
      // the contract `error` status, never a raw provider success.
      return { status: "error" };
    }
  }

  async getWebhookActionAndData(
    payload: ProviderWebhookPayload["payload"],
  ): Promise<WebhookActionResult> {
    // LiqPay echoes only the merchant `order_id` (no Medusa session id).
    // Session mapping therefore relies on the idempotency_key-as-order_id
    // convention used by initiatePayment when Medusa supplies one;
    // otherwise the webhook may miss the Medusa session and
    // reconciliation (authorizePayment / getPaymentStatus + ledger) is
    // the source of truth. No fake mapping is invented here.
    let dataB64: string | undefined;
    let signature: string | undefined;

    const parsedData = payload.data;
    if (parsedData && typeof parsedData === "object") {
      if (typeof parsedData["data"] === "string") {
        dataB64 = parsedData["data"];
      }
      if (typeof parsedData["signature"] === "string") {
        signature = parsedData["signature"];
      }
    }

    if (!dataB64 || !signature) {
      const raw =
        typeof payload.rawData === "string"
          ? payload.rawData
          : payload.rawData
            ? Buffer.from(payload.rawData).toString("utf8")
            : "";
      if (raw) {
        const params = new URLSearchParams(raw);
        dataB64 = params.get("data") ?? undefined;
        signature = params.get("signature") ?? undefined;
      }
    }

    const result = await this.adapter_.processCallback({
      dataB64: dataB64 ?? "",
      signature,
    });

    if (!result.valid) {
      if (result.statusCode === 503) {
        // Infrastructure failure: surface it so the caller retries the
        // webhook delivery; never mask it as a processed event.
        throw new MedusaError(
          MedusaError.Types.UNEXPECTED_STATE,
          "LiqPay webhook processing temporarily unavailable",
        );
      }
      // Fail-closed: bad signature / malformed / invariant failures cause
      // no state change.
      const pendingAction: PaymentActions = "pending";
      return { action: pendingAction };
    }

    let action: PaymentActions;
    switch (result.medusaStatus) {
      case "authorized":
        action = "authorized";
        break;
      case "captured":
        action = "captured";
        break;
      case "failed":
        action = "failed";
        break;
      case "canceled":
        // Hold voided (authorized -> reversed): a real session action.
        action = "canceled";
        break;
      case "refunded":
        // Post-capture reversal: Medusa `PaymentActions` has NO refunded
        // action. The refund is tracked in the ledger (+ refundPayment
        // flows); the session stays `captured` pending admin/refund
        // handling. Map to `pending` ONLY here, with this comment — never
        // for `canceled` (see above).
        action = "pending";
        break;
      default:
        action = "pending";
        break;
    }

    const invoice = await this.adapter_.getInvoice(result.invoiceId);
    const amountMajor = invoice !== null ? invoice.amountKopecks / 100 : 0;

    return {
      action,
      data: {
        session_id: result.invoiceId,
        amount: new BigNumber(amountMajor),
      },
    };
  }
}

export default LiqpayPaymentProvider;
