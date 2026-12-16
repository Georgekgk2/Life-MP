import crypto from "node:crypto";
import { z } from "zod";
import {
  isValidStatusTransition,
  type LedgerEventRecord,
  type LedgerInvoiceRecord,
  type MedusaPaymentStatus,
  type MonobankInvoiceStatus,
  type StructuredLogEntry,
  type WebhookEventLedger,
} from "./monobank-payment-adapter.js";

/**
 * ============================================================================
 * LiqPay Sandbox Payment Adapter (ADR 0014 / ADR 0015 contract core)
 * ============================================================================
 * SANDBOX ONLY. This adapter hard-rejects any public/private key that is not
 * `sandbox_`-prefixed (fail-closed arm, see ADR 0015). Live LiqPay keys must
 * never be accepted by this code path; live enablement requires the COM-1/2/3
 * gates plus a separate GO.
 *
 * Framework-free core mirroring `monobank-payment-adapter.ts`:
 * - transport DI (`LiqpayTransport`) + Fake transport + HTTP transport;
 * - no retry on mutating actions, retries only for the read-only `status`;
 * - strict Zod schemas, structured secret-free logs;
 * - durable webhook ledger (`WebhookEventLedger`, reused by import) with
 *   payloadHash conflict rejection (409) and duplicate detection;
 * - forward-only FSM (reused `isValidStatusTransition`);
 * - commands lock -> check -> transport -> ledger, with an explicit
 *   reconciliation error when the provider succeeded but the ledger failed;
 * - PII minimization: `sender_*` / `card_token` fields are stripped from the
 *   raw payload before it is persisted in the ledger.
 *
 * Signing: a LiqPay payload is `data = base64(JSON)`. The signature is
 * computed over `privateKey + data + privateKey`. The step-zero spike
 * against the real sandbox (2026-12-16) confirmed SHA3-256: SHA1-signed
 * requests are rejected (`status=error, err_code=invalid_signature`) by
 * BOTH the server API (`/api/request`) and the browser checkout POST
 * (`/api/3/checkout`). All outbound calls are therefore signed with
 * SHA3-256 (`signLiqpayDataSha3`); `signLiqpayData` (SHA1) is retained
 * only for test vectors and must never be used for an outbound call.
 * Verification deliberately accepts BOTH algorithms (constant-time
 * compare), logging which one matched, as a tolerant-verification
 * decision (ADR 0015 §2.3).
 * ============================================================================
 */

export const LIQPAY_SANDBOX_KEY_PREFIX = "sandbox_";
export const LIQPAY_CHECKOUT_URL = "https://www.liqpay.ua/api/3/checkout";
export const LIQPAY_DEFAULT_BASE_URL = "https://www.liqpay.ua/api/";
export const LIQPAY_UAH_CURRENCY_CODE = 980;
export const LIQPAY_VERSION = 7;

export function assertSandboxKeys(publicKey: string, privateKey: string): void {
  if (!publicKey || !publicKey.startsWith(LIQPAY_SANDBOX_KEY_PREFIX)) {
    throw new Error(
      "LiqPay sandbox adapter requires a sandbox_-prefixed public key (live keys are rejected)",
    );
  }
  if (!privateKey || !privateKey.startsWith(LIQPAY_SANDBOX_KEY_PREFIX)) {
    throw new Error(
      "LiqPay sandbox adapter requires a sandbox_-prefixed private key (live keys are rejected)",
    );
  }
  // A bare "sandbox_" prefix with an empty suffix is not a key.
  if (
    publicKey.length <= LIQPAY_SANDBOX_KEY_PREFIX.length ||
    privateKey.length <= LIQPAY_SANDBOX_KEY_PREFIX.length
  ) {
    throw new Error(
      "LiqPay sandbox keys must have a non-empty suffix after the sandbox_ prefix",
    );
  }
}

export class LiqpayProviderStatusError extends Error {
  constructor(
    public readonly action: string,
    public readonly providerStatus: string,
    public readonly errCode: string | number | undefined,
    message: string,
  ) {
    super(message);
    this.name = "LiqpayProviderStatusError";
  }
}

export class LiqpayReconciliationError extends Error {
  constructor(
    public readonly invoiceId: string,
    public readonly targetStatus: MedusaPaymentStatus,
    message: string,
  ) {
    super(message);
    this.name = "LiqpayReconciliationError";
  }
}

/* ------------------------------------------------------------------ *
 * Signing / verification
 * ------------------------------------------------------------------ */

export type LiqpaySignatureAlgorithm = "sha1" | "sha3-256";

function signWith(
  algorithm: LiqpaySignatureAlgorithm,
  dataB64: string,
  privateKey: string,
): string {
  return crypto
    .createHash(algorithm)
    .update(`${privateKey}${dataB64}${privateKey}`, "utf8")
    .digest("base64");
}

/**
 * Legacy SHA1 signer: `privateKey + data + privateKey`, base64.
 *
 * WARNING (spike 2026-12-16): LiqPay REJECTS SHA1 for outbound calls —
 * both the server API (`/api/request`) and the browser checkout POST
 * (`/api/3/checkout`) answer `status=error, err_code=invalid_signature`.
 * This function is retained ONLY for test vectors / historical reference;
 * never use it for an outbound call. Use `signLiqpayDataSha3` (the
 * provider-confirmed algorithm) instead.
 */
export function signLiqpayData(dataB64: string, privateKey: string): string {
  return signWith("sha1", dataB64, privateKey);
}

/**
 * SHA3-256 signer (`privateKey + data + privateKey`, base64). This is the
 * provider-confirmed algorithm for LiqPay: use it for ALL outbound calls
 * (server API and browser checkout form) — spike 2026-12-16 (ADR 0015 §2.3).
 */
export function signLiqpayDataSha3(
  dataB64: string,
  privateKey: string,
): string {
  return signWith("sha3-256", dataB64, privateKey);
}

/**
 * Verifies a LiqPay signature accepting either SHA1 or SHA3-256.
 * Returns the matched algorithm (for secret-free logging) or `null`.
 * Comparison is constant-time on equal-length buffers.
 *
 * SHA3-256 is tried FIRST: the spike (2026-12-16) confirmed it is the
 * provider's algorithm for callbacks and outbound calls. Accepting SHA1
 * as a fallback remains a deliberate tolerant-verification decision
 * (dual-accept), NOT a claim that SHA1 is still valid — LiqPay rejects
 * SHA1-signed outbound requests (`invalid_signature`).
 */
export function detectLiqpaySignatureAlgorithm(
  dataB64: string,
  signature: string,
  privateKey: string,
): LiqpaySignatureAlgorithm | null {
  if (!signature || typeof signature !== "string") {
    return null;
  }
  // Cheap structural gate: LiqPay signatures are canonical base64.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) {
    return null;
  }
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, "base64");
  } catch {
    return null;
  }
  for (const algorithm of ["sha3-256", "sha1"] as const) {
    const expectedB64 = signWith(algorithm, dataB64, privateKey);
    const expected = Buffer.from(expectedB64, "base64");
    if (
      expected.length === provided.length &&
      crypto.timingSafeEqual(expected, provided)
    ) {
      return algorithm;
    }
  }
  return null;
}

export function verifyLiqpaySignature(
  dataB64: string,
  signature: string,
  privateKey: string,
): boolean {
  return (
    detectLiqpaySignatureAlgorithm(dataB64, signature, privateKey) !== null
  );
}

export function encodeLiqpayData(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

/* ------------------------------------------------------------------ *
 * Callback / response schemas
 * ------------------------------------------------------------------ */

export const LiqpayActionEnum = z.enum([
  "hold",
  "pay",
  "paydonate",
  "subscribe",
  "payment",
  "refund",
  "status",
  "hold_completion",
]);

export const LiqpayCallbackSchema = z.object({
  version: z.coerce.number().int().positive().optional(),
  action: LiqpayActionEnum,
  payment_id: z.coerce.number().int().positive(),
  status: z.string().min(1),
  type: z.string().optional(),
  paytype: z.string().optional(),
  public_key: z.string().min(1),
  order_id: z.string().min(1),
  amount: z.coerce.number().positive(),
  currency: z.literal("UAH"),
  description: z.string().optional(),
  sender_card_mask2: z.string().optional(),
  sender_card_country: z.string().optional(),
  sender_card_bank: z.string().optional(),
  sender_phone: z.string().optional(),
  sender_first_name: z.string().optional(),
  sender_last_name: z.string().optional(),
  sender_email: z.string().optional(),
  card_token: z.string().optional(),
  create_date: z.coerce.number().int().positive(),
  end_date: z.coerce.number().int().positive().optional(),
  is_3ds: z.union([z.boolean(), z.number(), z.string()]).optional(),
  commission_debit: z.coerce.number().optional(),
  commission_credit: z.coerce.number().optional(),
  refund_amount: z.coerce.number().optional(),
  refund_currency: z.string().optional(),
  err_code: z.union([z.string(), z.number()]).optional(),
  message: z.string().optional(),
  customer: z.string().optional(),
  hold_duration: z.union([z.string(), z.number()]).optional(),
  // Documented callback fields that must not fail legitimate callbacks.
  acq_id: z.union([z.string(), z.number()]).optional(),
  liqpay_order_id: z.union([z.string(), z.number()]).optional(),
  ip: z.string().optional(),
  sender_card_type: z.string().optional(),
  amt: z.coerce.number().optional(),
  // Fields observed on the real sandbox callback (spike 2026-12-16) that
  // were previously stripped as unknown; typed loose/optional so the
  // parsed payload persists them instead of silently dropping them.
  language: z.string().optional(),
  mpi_eci: z.union([z.string(), z.number()]).optional(),
  agent_commission: z.coerce.number().optional(),
  receiver_commission: z.coerce.number().optional(),
  sender_bonus: z.coerce.number().optional(),
  sender_commission: z.coerce.number().optional(),
  amount_bonus: z.coerce.number().optional(),
  amount_credit: z.coerce.number().optional(),
  amount_debit: z.coerce.number().optional(),
  amount_debit_total: z.coerce.number().optional(),
  currency_credit: z.string().optional(),
  currency_debit: z.string().optional(),
  // `wait_amount` is absent from callbacks but present in action responses
  // (refund); accepted here defensively as a loose field.
  wait_amount: z.union([z.boolean(), z.number()]).optional(),
});
// NOTE (ADR 0015 M1): deliberately NOT .strict(). LiqPay adds documented
// and undocumented fields over time; unknown keys are stripped rather
// than rejecting legitimate callbacks (which the provider would then
// map to `pending`, silently dropping the event). Required-field and
// type validation above still covers every field the adapter depends on.
// NOTE: `sender_bonus`/`sender_commission` are monetary (non-PII) fields,
// but the `sender_`-prefix PII redaction in `redactLiqpayPii` still removes
// them before ledger persistence; every other field above is persisted.

export type LiqpayCallback = z.infer<typeof LiqpayCallbackSchema>;

export const LiqpayActionResponseSchema = z.object({
  status: z.string().min(1),
  action: z.string().optional(),
  payment_id: z.coerce.number().int().positive().optional(),
  order_id: z.string().optional(),
  public_key: z.string().optional(),
  amount: z.coerce.number().optional(),
  currency: z.string().optional(),
  description: z.string().optional(),
  type: z.string().optional(),
  paytype: z.string().optional(),
  err_code: z.union([z.string(), z.number()]).optional(),
  error_code: z.union([z.string(), z.number()]).optional(),
  message: z.string().optional(),
  create_date: z.coerce.number().int().positive().optional(),
  end_date: z.coerce.number().int().positive().optional(),
  // Real sandbox refund response (spike 2026-12-16) is exactly
  // `{status:"reversed", wait_amount:true, payment_id:<int>, result:"ok"}`:
  // `wait_amount` is a BOOLEAN (not a number) and `result` is a plain
  // string. Accepted loosely so that response parses.
  wait_amount: z.union([z.boolean(), z.number()]).optional(),
  result: z.string().optional(),
});

export type LiqpayActionResponse = z.infer<typeof LiqpayActionResponseSchema>;

/** `modifiedDate := end_date ?? create_date` (epoch ms -> ISO string). */
export function liqpayModifiedDateIso(
  payload: Pick<LiqpayCallback, "end_date" | "create_date">,
): string {
  const ms = payload.end_date ?? payload.create_date;
  return new Date(ms).toISOString();
}

/**
 * PII fields stripped from the persisted payload (ADR 0015). Applied to
 * the PARSED (post-Zod-strip) callback object, so unknown fields never
 * reach storage either — only typed, non-PII fields are persisted.
 */
export function redactLiqpayPii(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (
      key.startsWith("sender_") ||
      key === "card_token" ||
      key === "customer" ||
      key === "ip"
    ) {
      continue;
    }
    redacted[key] = value;
  }
  return redacted;
}

/* ------------------------------------------------------------------ *
 * Status mapping
 * ------------------------------------------------------------------ */

export const LIQPAY_TO_MEDUSA_STATUS: Readonly<
  Record<string, MedusaPaymentStatus>
> = Object.freeze({
  hold_wait: "authorized",
  success: "captured",
  failure: "failed",
  error: "failed",
  // `reversed` is contextual (handled by mapLiqpayStatusToMedusa):
  // authorized -> canceled (hold voided), captured -> refunded.
  reversed: "canceled",
  expired: "failed",
  processing: "pending",
  wait_secure: "pending",
  wait_card: "pending",
  wait_compensation: "pending",
  wait_lc: "pending",
  wait_3ds: "pending",
  wait_reserve: "pending",
  wait_qr: "pending",
  wait_receipt: "pending",
  wait_redirect: "pending",
  subscribe_wait: "pending",
  invoice_wait: "pending",
  auth_verify: "pending",
  auth_credit_card_verify: "pending",
  sender_verify: "pending",
  recipient_verify: "pending",
  sender_amount_hold: "pending",
  sender_amount_wait: "pending",
  freecomm_credit_verify: "pending",
});

export function mapLiqpayStatusToMedusa(
  providerStatus: string,
  currentStatus?: MedusaPaymentStatus | null,
): MedusaPaymentStatus {
  if (providerStatus === "reversed") {
    return currentStatus === "captured" ? "refunded" : "canceled";
  }
  const mapped = LIQPAY_TO_MEDUSA_STATUS[providerStatus];
  if (mapped) {
    return mapped;
  }
  // Any other intermediate (`wait_*`, `*_verify`, `processing`, ...) is pending.
  return "pending";
}

/**
 * Maps a LiqPay provider status onto the ledger event-status typing shared
 * with the Monobank/HMAC adapters (`hold_wait` is stored as `"hold"`, per
 * the existing HMAC-adapter precedent).
 */
export function toLedgerEventStatus(
  providerStatus: string,
): MonobankInvoiceStatus {
  switch (providerStatus) {
    case "hold_wait":
      return "hold";
    case "success":
      return "success";
    case "failure":
    case "error":
      return "failure";
    case "reversed":
      return "reversed";
    case "expired":
      return "expired";
    case "created":
      return "created";
    default:
      return "processing";
  }
}

/* ------------------------------------------------------------------ *
 * Transport
 * ------------------------------------------------------------------ */

export interface LiqpayTransport {
  requestAction(
    action: string,
    params: Record<string, unknown>,
  ): Promise<unknown>;
}

export type LiqpayRecord = {
  order_id: string;
  public_key: string;
  amount: number;
  currency: string;
  status: string;
  action: string;
  payment_id: number;
  create_date: number;
  end_date: number;
};

/**
 * Fake in-memory transport for unit tests and local offline drills.
 * `hold -> hold_wait`, `hold_completion -> success`, `refund -> reversed`,
 * `status -> current`.
 */
export class FakeLiqpayTransport implements LiqpayTransport {
  private records = new Map<string, LiqpayRecord>();
  public shouldFailRequests = false;
  public failureErrorMessage = "Simulated LiqPay network error";

  async requestAction(
    action: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    if (this.shouldFailRequests) {
      throw new Error(this.failureErrorMessage);
    }
    const orderId =
      typeof params["order_id"] === "string" ? params["order_id"] : undefined;

    switch (action) {
      case "checkout":
      case "hold":
      case "pay": {
        if (!orderId) {
          throw new Error("LiqPay: order_id is required for checkout/hold/pay");
        }
        const providerAction =
          typeof params["action"] === "string"
            ? params["action"]
            : action === "pay"
              ? "pay"
              : "hold";
        const now = Date.now();
        const record: LiqpayRecord = {
          order_id: orderId,
          public_key:
            typeof params["public_key"] === "string"
              ? params["public_key"]
              : "",
          amount: typeof params["amount"] === "number" ? params["amount"] : 0,
          currency:
            typeof params["currency"] === "string" ? params["currency"] : "UAH",
          status: providerAction === "hold" ? "hold_wait" : "success",
          action: providerAction,
          payment_id: 1000001,
          create_date: now,
          end_date: now,
        };
        this.records.set(orderId, record);
        return { ...record };
      }
      case "hold_completion": {
        const record = this.requireRecord(orderId, action);
        record.status = "success";
        record.end_date = Date.now();
        return { ...record };
      }
      case "refund": {
        const record = this.requireRecord(orderId, action);
        record.status = "reversed";
        record.end_date = Date.now();
        return { ...record };
      }
      case "status": {
        const record = this.requireRecord(orderId, action);
        return { ...record };
      }
      default:
        throw new Error(`LiqPay: unsupported action ${action}`);
    }
  }

  private requireRecord(
    orderId: string | undefined,
    action: string,
  ): LiqpayRecord {
    if (!orderId) {
      throw new Error(`LiqPay: order_id is required for ${action}`);
    }
    const record = this.records.get(orderId);
    if (!record) {
      throw new Error(`LiqPay: payment ${orderId} not found`);
    }
    return record;
  }

  /** Test knob: force a provider status (e.g. `success`, `failure`). */
  setStatus(orderId: string, status: string): void {
    const record = this.records.get(orderId);
    if (!record) {
      throw new Error(`LiqPay: payment ${orderId} not found`);
    }
    record.status = status;
    record.end_date = Date.now();
  }

  getRecord(orderId: string): LiqpayRecord | null {
    const record = this.records.get(orderId);
    return record ? { ...record } : null;
  }
}

const MUTATING_ACTIONS = new Set([
  "checkout",
  "hold",
  "pay",
  "hold_completion",
  "refund",
]);

/**
 * Real HTTP transport for the LiqPay server API:
 * - urlencoded POST of `data` + `signature` to `{baseUrl}request`;
 * - AbortController timeout; the private key is NEVER sent in the JSON;
 * - NO retry for mutating actions (checkout/hold/hold_completion/refund),
 *   retries (<= 2) only for the read-only `status` action;
 * - response is plain JSON (SDK behavior); defensively base64-decodes when
 *   JSON.parse fails; strict Zod response validation;
 * - structured logs without secrets or PII.
 */
export class LiqpayHttpTransport implements LiqpayTransport {
  private readonly publicKey: string;
  private readonly privateKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxResponseBytes: number;
  public logs: StructuredLogEntry[] = [];

  constructor(options: {
    publicKey: string;
    privateKey: string;
    baseUrl?: string;
    timeoutMs?: number;
    maxRetries?: number;
    maxResponseBytes?: number;
  }) {
    assertSandboxKeys(options.publicKey, options.privateKey);
    this.publicKey = options.publicKey;
    this.privateKey = options.privateKey;
    const base = options.baseUrl ?? LIQPAY_DEFAULT_BASE_URL;
    this.baseUrl = base.endsWith("/") ? base : `${base}/`;
    this.timeoutMs = options.timeoutMs ?? 15000;
    this.maxRetries = Math.min(options.maxRetries ?? 2, 2);
    this.maxResponseBytes = options.maxResponseBytes ?? 1_000_000;
  }

  /**
   * Reads a response body with a hard byte cap: an oversized body is an
   * error, never silently truncated into a parseable-looking payload.
   */
  private async readBodyCapped(response: Response): Promise<string> {
    const declared = Number(response.headers?.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > this.maxResponseBytes) {
      throw new Error(
        `LiqPay response exceeds maximum size (${declared} > ${this.maxResponseBytes} bytes)`,
      );
    }
    const body = response.body;
    if (!body || typeof body.getReader !== "function") {
      const text = await response.text();
      if (Buffer.byteLength(text, "utf8") > this.maxResponseBytes) {
        throw new Error(
          `LiqPay response exceeds maximum size (> ${this.maxResponseBytes} bytes)`,
        );
      }
      return text;
    }
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > this.maxResponseBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(
          `LiqPay response exceeds maximum size (> ${this.maxResponseBytes} bytes)`,
        );
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  async requestAction(
    action: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    const payload: Record<string, unknown> = {
      version: LIQPAY_VERSION,
      public_key: this.publicKey,
      action,
      ...params,
    };
    // Hard invariants: version/public_key/action are authoritative here and
    // the private key must never appear in the JSON payload.
    payload["version"] = LIQPAY_VERSION;
    payload["public_key"] = this.publicKey;
    payload["action"] = action;
    delete payload["private_key"];

    const data = encodeLiqpayData(payload);
    // SHA3-256 only: the spike (2026-12-16) showed the server API rejects
    // SHA1-signed requests with `invalid_signature` (ADR 0015 §2.3).
    const signature = signLiqpayDataSha3(data, this.privateKey);
    const body = new URLSearchParams({ data, signature }).toString();

    const isMutating = MUTATING_ACTIONS.has(action);
    const maxAttempts = isMutating ? 1 : this.maxRetries + 1;
    const correlationId = `req_${crypto.randomUUID().slice(0, 8)}`;
    let attempt = 0;

    while (attempt < maxAttempts) {
      attempt++;
      const startTime = Date.now();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await fetch(`${this.baseUrl}request`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "X-Correlation-Id": correlationId,
          },
          body,
          signal: controller.signal,
        });
        const durationMs = Date.now() - startTime;
        this.logs.push({
          timestamp: new Date().toISOString(),
          correlationId,
          method: "POST",
          path: `request:${action}`,
          durationMs,
          status: response.status,
        });

        if (!response.ok) {
          const errorText = await this.readBodyCapped(response).catch(() => "");
          if (!isMutating && response.status >= 500 && attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 100 * attempt));
            continue;
          }
          throw new Error(
            `LiqPay API error (${response.status}): ${errorText.slice(0, 200) || response.statusText}`,
          );
        }

        const text = await this.readBodyCapped(response);
        let rawJson: unknown;
        try {
          rawJson = JSON.parse(text);
        } catch {
          // Defensive: some endpoints answer base64-encoded JSON.
          rawJson = JSON.parse(
            Buffer.from(text.trim(), "base64").toString("utf8"),
          );
        }

        const parseResult = LiqpayActionResponseSchema.safeParse(rawJson);
        if (!parseResult.success) {
          throw new Error(
            `LiqPay response validation failed: ${parseResult.error.message}`,
          );
        }
        return parseResult.data;
      } catch (err) {
        const durationMs = Date.now() - startTime;
        const errorMessage = err instanceof Error ? err.message : String(err);
        this.logs.push({
          timestamp: new Date().toISOString(),
          correlationId,
          method: "POST",
          path: `request:${action}`,
          durationMs,
          error: errorMessage,
        });
        if (!isMutating && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 100 * attempt));
          continue;
        }
        throw err;
      } finally {
        clearTimeout(timeout);
      }
    }

    throw new Error(
      `LiqPay action ${action} failed after ${maxAttempts} attempts`,
    );
  }
}

/* ------------------------------------------------------------------ *
 * Adapter
 * ------------------------------------------------------------------ */

export type LiqpaySplitRule = Readonly<{
  public_key: string;
  amount: number;
  commission?: number;
}>;

export type CreateLiqpayPaymentInput = Readonly<{
  orderId: string;
  amountKopecks: number;
  description: string;
  serverUrl?: string;
  resultUrl?: string;
  splitRules?: readonly LiqpaySplitRule[];
}>;

export type CreateLiqpayPaymentResult = Readonly<{
  orderId: string;
  checkoutUrl: string;
  data: string;
  signature: string;
  action: "hold";
}>;

export type LiqpayCallbackProcessResult =
  | Readonly<{
      valid: true;
      isDuplicate: boolean;
      invoiceId: string;
      providerStatus: string;
      medusaStatus: MedusaPaymentStatus;
    }>
  | Readonly<{
      valid: false;
      statusCode: 400 | 401 | 409 | 422 | 500 | 503;
      error: string;
    }>;

function kopecksToMajor(amountKopecks: number): number {
  return Number((amountKopecks / 100).toFixed(2));
}

function majorToKopecks(amountMajor: number): number {
  return Math.round(amountMajor * 100);
}

function parseActionResponse(raw: unknown): LiqpayActionResponse {
  const parsed = LiqpayActionResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `LiqPay response validation failed: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

export class LiqpaySandboxPaymentAdapter {
  private readonly transport: LiqpayTransport;
  private readonly ledger: WebhookEventLedger;
  private readonly publicKey: string;
  private readonly privateKey: string;
  private readonly defaultServerUrl?: string;
  private readonly defaultResultUrl?: string;
  private readonly onSignatureAlgorithm?: (
    algorithm: LiqpaySignatureAlgorithm,
  ) => void;

  constructor(options: {
    transport: LiqpayTransport;
    ledger: WebhookEventLedger;
    publicKey: string;
    privateKey: string;
    serverUrl?: string;
    resultUrl?: string;
    onSignatureAlgorithm?: (algorithm: LiqpaySignatureAlgorithm) => void;
  }) {
    assertSandboxKeys(options.publicKey, options.privateKey);
    this.transport = options.transport;
    this.ledger = options.ledger;
    this.publicKey = options.publicKey;
    this.privateKey = options.privateKey;
    this.defaultServerUrl = options.serverUrl;
    this.defaultResultUrl = options.resultUrl;
    this.onSignatureAlgorithm = options.onSignatureAlgorithm;
  }

  async getInvoice(orderId: string): Promise<LedgerInvoiceRecord | null> {
    return this.ledger.getInvoice(orderId);
  }

  private buildParams(input: {
    orderId: string;
    amountKopecks: number;
    description: string;
    serverUrl?: string;
    resultUrl?: string;
    splitRules?: readonly LiqpaySplitRule[];
  }): Record<string, unknown> {
    if (
      !Number.isSafeInteger(input.amountKopecks) ||
      input.amountKopecks <= 0
    ) {
      throw new Error(
        "LiqPay amount must be a positive safe integer in kopecks",
      );
    }
    if (!input.orderId || input.orderId.trim().length === 0) {
      throw new Error("LiqPay orderId must not be empty");
    }
    const amountMajor = kopecksToMajor(input.amountKopecks);
    if (input.splitRules !== undefined) {
      if (!Array.isArray(input.splitRules) || input.splitRules.length > 5) {
        throw new Error(
          "LiqPay splitRules must be an array of at most 5 rules",
        );
      }
      let sum = 0;
      for (const rule of input.splitRules) {
        if (
          !rule ||
          typeof rule.public_key !== "string" ||
          rule.public_key.trim().length === 0 ||
          typeof rule.amount !== "number" ||
          !Number.isFinite(rule.amount) ||
          rule.amount <= 0
        ) {
          throw new Error("LiqPay splitRules entries are invalid");
        }
        sum += rule.amount;
      }
      if (Math.abs(sum - amountMajor) > 0.005) {
        throw new Error(
          "LiqPay splitRules amounts must sum to the payment amount",
        );
      }
    }

    const params: Record<string, unknown> = {
      version: LIQPAY_VERSION,
      public_key: this.publicKey,
      action: "hold",
      order_id: input.orderId,
      amount: amountMajor,
      currency: "UAH",
      description: input.description,
    };
    const serverUrl = input.serverUrl ?? this.defaultServerUrl;
    const resultUrl = input.resultUrl ?? this.defaultResultUrl;
    if (serverUrl) {
      params["server_url"] = serverUrl;
    }
    if (resultUrl) {
      params["result_url"] = resultUrl;
    }
    if (input.splitRules !== undefined) {
      params["split_rules"] = input.splitRules.map((rule) => ({ ...rule }));
    }
    return params;
  }

  /** Pure checkout-payload builder (no transport / ledger side effects). */
  buildCheckoutPayload(
    input: CreateLiqpayPaymentInput,
  ): CreateLiqpayPaymentResult {
    const params = this.buildParams(input);
    const data = encodeLiqpayData(params);
    return {
      orderId: input.orderId,
      checkoutUrl: LIQPAY_CHECKOUT_URL,
      data,
      // SHA3-256 only: the browser checkout POST rejects SHA1-signed forms
      // (`invalid_signature`) per the spike 2026-12-16 (ADR 0015 §2.3).
      signature: signLiqpayDataSha3(data, this.privateKey),
      action: "hold",
    };
  }

  /**
   * Creates a sandbox hold payment for the browser-checkout flow.
   *
   * SPIKE 2026-12-16: LiqPay does NOT support server-side hold
   * registration via `/api/request` — `action:"hold"` is rejected with
   * `status=failure, err_code=err_missing, key=card` ("Не переданий
   * параметр card"). Holds exist ONLY via the browser checkout POST to
   * `LIQPAY_CHECKOUT_URL`, so this method performs NO transport action:
   * it persists a `pending` ledger invoice (REQUIRED — the callback path
   * returns 422 for an unknown invoice) and returns the checkout payload
   * (`data` + SHA3-256 signature) for the browser form POST.
   *
   * Idempotent for a repeated same `orderId`: a repeat with the same
   * amount regenerates the payload without touching the ledger. A repeat
   * with a DIFFERENT amount is rejected (INVALID_DATA-style) rather than
   * silently desyncing checkout from the ledger and failing every later
   * callback with 422 — mirrors the reasoning in the provider's
   * `updatePayment`.
   *
   * Guarding is done under the per-order ledger lock so two concurrent
   * calls cannot both observe "no invoice" and then race the upsert (the
   * ledger upsert never changes `amount_kopecks`, so the loser would hand
   * out a checkout payload whose amount can never be confirmed). An
   * existing invoice that has already moved past `pending` is rejected
   * too: re-initiating a paid/authorized hold would issue a payload the
   * callback path can no longer reconcile.
   *
   * Error contract: this framework-free core throws plain `Error` (the
   * Medusa provider layer is responsible for translating to
   * `MedusaError`, as it does for `updatePayment`).
   */
  async createPayment(
    input: CreateLiqpayPaymentInput,
  ): Promise<CreateLiqpayPaymentResult> {
    const params = this.buildParams(input);

    const release = await this.ledger.acquireLock(input.orderId);
    try {
      const existing = await this.ledger.getInvoice(input.orderId);
      if (existing) {
        if (existing.amountKopecks !== input.amountKopecks) {
          throw new Error(
            `LiqPay createPayment: amount change after initiation is not supported in sandbox v1 (ledger ${existing.amountKopecks}, requested ${input.amountKopecks} kopecks)`,
          );
        }
        if (existing.status !== "pending") {
          throw new Error(
            `LiqPay createPayment: invoice ${input.orderId} is ${existing.status}; only pending invoices can be initiated again. Reconcile or refund instead of re-issuing a checkout payload.`,
          );
        }
      } else {
        await this.ledger.saveInvoice({
          invoiceId: input.orderId,
          orderId: input.orderId,
          amountKopecks: input.amountKopecks,
          currency: LIQPAY_UAH_CURRENCY_CODE,
          paymentType: "hold",
          status: "pending",
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }
    } finally {
      release();
    }

    const data = encodeLiqpayData(params);
    return {
      orderId: input.orderId,
      checkoutUrl: LIQPAY_CHECKOUT_URL,
      data,
      signature: signLiqpayDataSha3(data, this.privateKey),
      action: "hold",
    };
  }

  /**
   * Raw provider status via the `status` action (no ledger mutation, no
   * invariant checks). Diagnostics/reconciliation tooling only — the
   * Medusa provider must NOT use this to authorize/capture (that would
   * bypass FSM and amount/currency/public-key invariants; see ADR 0015).
   */
  async getProviderStatus(
    orderId: string,
  ): Promise<{ providerStatus: string; amountKopecks: number | null }> {
    const raw = await this.transport.requestAction("status", {
      order_id: orderId,
    });
    const remote = parseActionResponse(raw);
    return {
      providerStatus: remote.status,
      amountKopecks:
        typeof remote.amount === "number"
          ? majorToKopecks(remote.amount)
          : null,
    };
  }

  /**
   * Processes a LiqPay server callback (`data` + `signature` form fields):
   * 1. missing signature -> 401; signature verify (SHA1 or SHA3-256) -> 401;
   * 2. base64/JSON parse -> 400; strict Zod validation -> 400;
   * 3. PII fields (`sender_*`, `card_token`) stripped before ledger store;
   * 4. invariants (public_key, currency UAH, amount) -> 422;
   *    unknown invoice -> 422;
   * 5. `payloadHash = sha256(dataB64)`; atomic ledger apply with
   *    hash-conflict -> 409, duplicate -> valid duplicate;
   * 6. any infrastructure failure -> sanitized 503 (never masked as success).
   */
  async processCallback(options: {
    dataB64: string;
    signature?: string | undefined;
  }): Promise<LiqpayCallbackProcessResult> {
    const { dataB64, signature } = options;

    if (!signature) {
      return {
        valid: false,
        statusCode: 401,
        error: "Missing LiqPay signature",
      };
    }

    const matchedAlgorithm = detectLiqpaySignatureAlgorithm(
      dataB64,
      signature,
      this.privateKey,
    );
    if (!matchedAlgorithm) {
      return {
        valid: false,
        statusCode: 401,
        error: "Invalid LiqPay signature",
      };
    }
    // Secret-free observability: only the algorithm name is surfaced.
    this.onSignatureAlgorithm?.(matchedAlgorithm);

    let unvalidatedJson: unknown;
    try {
      const decoded = Buffer.from(dataB64, "base64").toString("utf8");
      unvalidatedJson = JSON.parse(decoded);
    } catch {
      return {
        valid: false,
        statusCode: 400,
        error: "Malformed base64/JSON payload in data",
      };
    }

    const parsed = LiqpayCallbackSchema.safeParse(unvalidatedJson);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return {
        valid: false,
        statusCode: 400,
        error: `Payload validation failed: ${issue.path.join(".") || "payload"} - ${issue.message}`,
      };
    }
    const payload = parsed.data;

    try {
      const invoiceRecord = await this.ledger.getInvoice(payload.order_id);
      if (!invoiceRecord) {
        return {
          valid: false,
          statusCode: 422,
          error: `Invoice ${payload.order_id} not found in ledger`,
        };
      }

      if (payload.public_key !== this.publicKey) {
        return {
          valid: false,
          statusCode: 422,
          error: "Public key mismatch with configured sandbox merchant",
        };
      }

      if (payload.currency !== "UAH") {
        return {
          valid: false,
          statusCode: 422,
          error: `Currency mismatch: expected UAH, got ${String(payload.currency)}`,
        };
      }

      const callbackKopecks = majorToKopecks(payload.amount);
      if (callbackKopecks !== invoiceRecord.amountKopecks) {
        return {
          valid: false,
          statusCode: 422,
          error: `Amount mismatch: expected ${invoiceRecord.amountKopecks}, got ${callbackKopecks}`,
        };
      }

      const mappedMedusaStatus = mapLiqpayStatusToMedusa(
        payload.status,
        invoiceRecord.status,
      );

      // Intermediate statuses (processing/wait_*/ *_verify) that map to
      // `pending` while the invoice is already `pending` cause no FSM
      // transition. Recording them in the ledger would collapse them all
      // onto the ("processing", modifiedDate) event key and produce
      // spurious 409s/duplicates (M4). Acknowledge without an event.
      if (
        mappedMedusaStatus === "pending" &&
        invoiceRecord.status === "pending"
      ) {
        return {
          valid: true,
          isDuplicate: false,
          invoiceId: payload.order_id,
          providerStatus: payload.status,
          medusaStatus: "pending",
        };
      }

      const payloadHash = crypto
        .createHash("sha256")
        .update(dataB64, "utf8")
        .digest("hex");

      // Persist the redacted PARSED payload (post-Zod-strip), not the
      // unvalidated JSON: unknown callback fields never reach storage.
      // payloadHash above stays over the raw dataB64, unchanged.
      const redactedRawPayload = JSON.stringify(
        redactLiqpayPii(payload as unknown as Record<string, unknown>),
      );

      const eventRecord: LedgerEventRecord = {
        invoiceId: payload.order_id,
        status: toLedgerEventStatus(payload.status),
        modifiedDate: liqpayModifiedDateIso(payload),
        payloadHash,
        rawPayload: redactedRawPayload,
        receivedAt: new Date(),
      };

      const applyResult = await this.ledger.atomicApplyWebhook(
        eventRecord,
        mappedMedusaStatus,
      );

      if (applyResult.isHashConflict) {
        return {
          valid: false,
          statusCode: 409,
          error:
            applyResult.error ?? "Payload hash conflict for existing event key",
        };
      }

      if (applyResult.isDuplicate) {
        return {
          valid: true,
          isDuplicate: true,
          invoiceId: payload.order_id,
          providerStatus: payload.status,
          medusaStatus: applyResult.currentStatus,
        };
      }

      if (!applyResult.applied) {
        return {
          valid: false,
          statusCode: 422,
          error: applyResult.error ?? "Failed to apply callback transition",
        };
      }

      return {
        valid: true,
        isDuplicate: false,
        invoiceId: payload.order_id,
        providerStatus: payload.status,
        medusaStatus: mappedMedusaStatus,
      };
    } catch {
      return {
        valid: false,
        statusCode: 503,
        error: "Temporary infrastructure failure. Please retry later.",
      };
    }
  }

  /**
   * Captures (finalizes) a held payment: `hold_completion` for the FULL
   * amount only (v1). Only from `authorized`; idempotent when captured.
   */
  async captureHold(
    orderId: string,
  ): Promise<{ success: boolean; orderId: string }> {
    const release = await this.ledger.acquireLock(orderId);
    try {
      const invoice = await this.ledger.getInvoice(orderId);
      if (!invoice) {
        throw new Error(`Invoice ${orderId} not found in ledger`);
      }
      if (invoice.status === "captured") {
        return { success: true, orderId };
      }
      if (invoice.status !== "authorized") {
        throw new Error(
          `Cannot capture invoice in status ${invoice.status}. Invoice must be in authorized (hold) status before capture.`,
        );
      }

      const raw = await this.transport.requestAction("hold_completion", {
        order_id: orderId,
        amount: kopecksToMajor(invoice.amountKopecks),
      });
      const remote = parseActionResponse(raw);
      if (remote.status !== "success") {
        throw new LiqpayProviderStatusError(
          "hold_completion",
          remote.status,
          remote.err_code ?? remote.error_code,
          `LiqPay hold_completion failed for invoice ${orderId} with status ${remote.status}${remote.err_code !== undefined ? ` (err_code ${String(remote.err_code)})` : ""}`,
        );
      }

      try {
        await this.ledger.updateInvoiceStatus(orderId, "captured");
      } catch (ledgerErr) {
        throw new LiqpayReconciliationError(
          orderId,
          "captured",
          `LiqPay captured invoice ${orderId} successfully, but local ledger update failed: ${ledgerErr instanceof Error ? ledgerErr.message : String(ledgerErr)}. Status must be reconciled from provider.`,
        );
      }
      return { success: true, orderId };
    } finally {
      release();
    }
  }

  /**
   * Cancels (voids) an authorized hold via the `refund` action.
   * Only from `authorized`; `pending` is an error at this layer (the
   * Medusa-provider layer maps pending to a no-op remove).
   */
  async cancelHold(
    orderId: string,
  ): Promise<{ success: boolean; orderId: string }> {
    const release = await this.ledger.acquireLock(orderId);
    try {
      const invoice = await this.ledger.getInvoice(orderId);
      if (!invoice) {
        throw new Error(`Invoice ${orderId} not found in ledger`);
      }
      if (invoice.status === "canceled") {
        return { success: true, orderId };
      }
      if (invoice.status === "pending") {
        throw new Error(
          `Cannot cancel hold for pending invoice. Use remove/no-op semantics for unpaid invoices.`,
        );
      }
      if (invoice.status !== "authorized") {
        throw new Error(
          `Cannot cancel invoice in status ${invoice.status}. Only authorized holds can be canceled.`,
        );
      }

      const raw = await this.transport.requestAction("refund", {
        order_id: orderId,
        amount: kopecksToMajor(invoice.amountKopecks),
      });
      const remote = parseActionResponse(raw);
      if (remote.status !== "reversed" && remote.status !== "success") {
        throw new LiqpayProviderStatusError(
          "refund",
          remote.status,
          remote.err_code ?? remote.error_code,
          `LiqPay cancel (refund) failed for invoice ${orderId} with status ${remote.status}. Status remains authorized.${remote.err_code !== undefined ? ` (err_code ${String(remote.err_code)})` : ""}`,
        );
      }

      try {
        await this.ledger.updateInvoiceStatus(orderId, "canceled");
      } catch (ledgerErr) {
        throw new LiqpayReconciliationError(
          orderId,
          "canceled",
          `LiqPay canceled invoice ${orderId} successfully, but local ledger update failed: ${ledgerErr instanceof Error ? ledgerErr.message : String(ledgerErr)}. Status must be reconciled from provider.`,
        );
      }
      return { success: true, orderId };
    } finally {
      release();
    }
  }

  /**
   * Refunds a captured payment (partial or full). Partial refunds keep the
   * `captured` ledger status; a full refund moves it to `refunded`.
   */
  async refundPayment(
    orderId: string,
    amountKopecks: number,
  ): Promise<{ success: boolean; orderId: string; refundedKopecks: number }> {
    if (!Number.isSafeInteger(amountKopecks) || amountKopecks <= 0) {
      throw new Error("Refund amount must be a positive safe integer");
    }
    const release = await this.ledger.acquireLock(orderId);
    try {
      const invoice = await this.ledger.getInvoice(orderId);
      if (!invoice) {
        throw new Error(`Invoice ${orderId} not found in ledger`);
      }
      if (invoice.status !== "captured") {
        throw new Error(
          `Cannot refund invoice in status ${invoice.status}. Only captured payments can be refunded.`,
        );
      }
      if (amountKopecks > invoice.amountKopecks) {
        throw new Error(
          `Refund amount ${amountKopecks} exceeds invoice amount ${invoice.amountKopecks}`,
        );
      }

      const raw = await this.transport.requestAction("refund", {
        order_id: orderId,
        amount: kopecksToMajor(amountKopecks),
      });
      const remote = parseActionResponse(raw);
      if (remote.status !== "reversed" && remote.status !== "success") {
        throw new LiqpayProviderStatusError(
          "refund",
          remote.status,
          remote.err_code ?? remote.error_code,
          `LiqPay refund failed for invoice ${orderId} with status ${remote.status}${remote.err_code !== undefined ? ` (err_code ${String(remote.err_code)})` : ""}`,
        );
      }

      // NOTE: the real sandbox `refund` response answers with exactly
      // `{status, wait_amount, payment_id, result}`; `wait_amount: true`
      // means "refund not settled yet" and carries no amount, so the
      // partial/full decision is derived from the REQUESTED amount only.
      // `wait_amount` is deliberately NOT consulted here: the spike showed
      // an immediate follow-up `status` still reporting `success`, i.e.
      // settlement lag has no local effect in sandbox v1. A live rollout
      // must revisit this (PROVIDER-LEVEL reconciliation).
      if (amountKopecks === invoice.amountKopecks) {
        try {
          await this.ledger.updateInvoiceStatus(orderId, "refunded");
        } catch (ledgerErr) {
          throw new LiqpayReconciliationError(
            orderId,
            "refunded",
            `LiqPay refunded invoice ${orderId} successfully, but local ledger update failed: ${ledgerErr instanceof Error ? ledgerErr.message : String(ledgerErr)}. Status must be reconciled from provider.`,
          );
        }
      }
      return { success: true, orderId, refundedKopecks: amountKopecks };
    } finally {
      release();
    }
  }

  /**
   * Reconciles local state from the provider `status` action with the same
   * invariants and FSM rules as callbacks (including the explicit
   * pending -> captured ban).
   */
  async syncStatus(
    orderId: string,
  ): Promise<{ status: MedusaPaymentStatus; providerStatus: string }> {
    const release = await this.ledger.acquireLock(orderId);
    try {
      const invoice = await this.ledger.getInvoice(orderId);
      if (!invoice) {
        throw new Error(`Invoice ${orderId} not found in ledger`);
      }

      const raw = await this.transport.requestAction("status", {
        order_id: orderId,
      });
      const remote = parseActionResponse(raw);

      if (
        remote.order_id !== undefined &&
        remote.order_id !== invoice.invoiceId
      ) {
        throw new Error(
          `Invoice ID mismatch: expected ${invoice.invoiceId}, got ${remote.order_id}`,
        );
      }
      if (
        remote.public_key !== undefined &&
        remote.public_key !== this.publicKey
      ) {
        throw new Error("Public key mismatch with configured sandbox merchant");
      }
      if (remote.currency !== undefined && remote.currency !== "UAH") {
        throw new Error(
          `Currency mismatch: expected UAH, got ${remote.currency}`,
        );
      }
      if (remote.amount !== undefined) {
        const remoteKopecks = majorToKopecks(remote.amount);
        if (remoteKopecks !== invoice.amountKopecks) {
          throw new Error(
            `Amount mismatch: expected ${invoice.amountKopecks}, got ${remoteKopecks}`,
          );
        }
      }

      const nextStatus = mapLiqpayStatusToMedusa(remote.status, invoice.status);

      if (!isValidStatusTransition(invoice.status, nextStatus)) {
        throw new Error(
          `Invalid status transition from ${invoice.status} to ${nextStatus} during status sync`,
        );
      }
      if (invoice.status === "pending" && nextStatus === "captured") {
        throw new Error(
          `Invalid status transition from pending to captured: invoice must be in authorized (hold) state before capture`,
        );
      }

      if (invoice.status !== nextStatus) {
        await this.ledger.updateInvoiceStatus(orderId, nextStatus);
      }

      return { status: nextStatus, providerStatus: remote.status };
    } finally {
      release();
    }
  }
}
