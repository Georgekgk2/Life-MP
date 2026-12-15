import crypto from "node:crypto";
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
  mapLiqpayStatusToMedusa,
  type LiqpayTransport,
} from "./liqpay-payment-adapter.js";
import {
  PostgresWebhookEventLedger,
  type PostgresPoolLike,
} from "./postgres-webhook-ledger.js";
import type { WebhookEventLedger } from "./monobank-payment-adapter.js";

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
};

function amountToKopecks(amount: unknown): number {
  let major: number;
  if (typeof amount === "number") {
    major = amount;
  } else if (typeof amount === "string") {
    major = Number(amount);
  } else if (
    amount !== null &&
    typeof amount === "object" &&
    "toNumber" in amount &&
    typeof (amount as { toNumber?: unknown }).toNumber === "function"
  ) {
    major = (amount as { toNumber: () => number }).toNumber();
  } else {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "LiqPay provider requires a numeric amount",
    );
  }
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
    const idempotencyKey = data.context?.idempotency_key;
    const orderId =
      typeof idempotencyKey === "string" && idempotencyKey.trim().length > 0
        ? idempotencyKey
        : `lp_${crypto.randomUUID()}`;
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
    const orderId =
      orderIdFromData(data.data) ??
      (typeof data.context?.idempotency_key === "string" &&
      data.context.idempotency_key.trim().length > 0
        ? data.context.idempotency_key
        : `lp_${crypto.randomUUID()}`);

    const existing = await this.adapter_.getInvoice(orderId);
    if (existing && existing.amountKopecks !== amountKopecks) {
      // Preserve ledger status; only the amount changes on regeneration.
      await this.ledger_.saveInvoice({
        ...existing,
        amountKopecks,
        updatedAt: new Date(),
      });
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

  private sessionStatusFromProviderStatus(
    providerStatus: string,
    currentStatus: Parameters<typeof mapLiqpayStatusToMedusa>[1],
  ): PaymentSessionStatus {
    if (providerStatus === "hold_wait") {
      return "authorized";
    }
    if (providerStatus === "success") {
      return "captured";
    }
    if (providerStatus === "failure" || providerStatus === "error") {
      return "error";
    }
    const mapped = mapLiqpayStatusToMedusa(providerStatus, currentStatus);
    switch (mapped) {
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
        status: this.sessionStatusFromProviderStatus(
          synced.providerStatus,
          null,
        ),
        data: { id: orderId, order_id: orderId },
      };
    } catch {
      // Reconciliation fallback: the ledger FSM can reject a direct
      // pending -> captured sync (missed hold webhook). The raw provider
      // status is still authoritative for authorization decisions.
      const remote = await this.adapter_.getProviderStatus(orderId);
      return {
        status: this.sessionStatusFromProviderStatus(
          remote.providerStatus,
          null,
        ),
        data: { id: orderId, order_id: orderId },
      };
    }
  }

  async capturePayment(
    data: CapturePaymentInput,
  ): Promise<CapturePaymentOutput> {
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
      status = this.sessionStatusFromProviderStatus(
        synced.providerStatus,
        null,
      );
      amountKopecks =
        (await this.adapter_.getInvoice(orderId))?.amountKopecks ?? null;
    } catch {
      const remote = await this.adapter_.getProviderStatus(orderId);
      status = this.sessionStatusFromProviderStatus(
        remote.providerStatus,
        null,
      );
      amountKopecks = remote.amountKopecks;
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
      return {
        status: this.sessionStatusFromProviderStatus(
          synced.providerStatus,
          null,
        ),
      };
    } catch {
      const remote = await this.adapter_.getProviderStatus(orderId);
      return {
        status: this.sessionStatusFromProviderStatus(
          remote.providerStatus,
          null,
        ),
      };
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
