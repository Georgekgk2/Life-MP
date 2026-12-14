import {
  nextUtcMidnightIso,
  readImageGenerationConfig,
  secondsUntilUtcMidnight,
  type CloudflareAiAccount,
  type ImageGenerationConfig,
} from "./config.js";
import {
  createPgImageGenerationQuotaStore,
  type ImageGenerationQuotaStore,
} from "./quota.js";

export type ImageGenerationErrorCode =
  | "disabled"
  | "quota_global"
  | "quota_vendor"
  | "provider_exhausted"
  | "provider_capacity"
  | "provider_timeout"
  | "provider_error";

const STATUS_BY_CODE: Record<ImageGenerationErrorCode, number> = {
  disabled: 503,
  quota_global: 429,
  quota_vendor: 429,
  provider_exhausted: 429,
  provider_capacity: 503,
  provider_timeout: 504,
  provider_error: 502,
};

const MESSAGE_BY_CODE: Record<ImageGenerationErrorCode, string> = {
  disabled: "Image generation is not enabled.",
  quota_global: "Daily image generation limit reached.",
  quota_vendor: "Daily image generation limit for this vendor reached.",
  provider_exhausted:
    "All image generation accounts reached their daily provider limit.",
  provider_capacity: "Image generation provider is temporarily at capacity.",
  provider_timeout: "Image generation provider timed out.",
  provider_error: "Image generation provider returned an error.",
};

export type ImageGenerationErrorOptions = {
  resetAt?: string;
  retryAfterSeconds?: number;
  vendorDailyLimit?: number;
};

const QUOTA_ERROR_CODES: ReadonlySet<ImageGenerationErrorCode> = new Set([
  "quota_vendor",
  "quota_global",
  "provider_exhausted",
]);

export class ImageGenerationError extends Error {
  readonly code: ImageGenerationErrorCode;
  readonly statusCode: number;
  readonly resetAt?: string;
  readonly retryAfterSeconds?: number;
  readonly vendorDailyLimit?: number;

  constructor(
    code: ImageGenerationErrorCode,
    message?: string,
    options: ImageGenerationErrorOptions = {},
  ) {
    super(message ?? MESSAGE_BY_CODE[code]);
    this.name = "ImageGenerationError";
    this.code = code;
    this.statusCode = STATUS_BY_CODE[code];
    this.resetAt = options.resetAt;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.vendorDailyLimit = options.vendorDailyLimit;
  }
}

function quotaError(
  code: ImageGenerationErrorCode,
  vendorDailyLimit: number,
): ImageGenerationError {
  if (!isQuotaErrorCode(code)) {
    return new ImageGenerationError(code);
  }
  const now = new Date();
  return new ImageGenerationError(code, undefined, {
    resetAt: nextUtcMidnightIso(now),
    retryAfterSeconds: secondsUntilUtcMidnight(now),
    vendorDailyLimit,
  });
}

function isQuotaErrorCode(code: ImageGenerationErrorCode): boolean {
  return QUOTA_ERROR_CODES.has(code);
}

export type GenerateListingImageInput = {
  vendorId: string;
  listingId: string;
  prompt: string;
  steps?: number;
};

export type GenerateListingImageResult = {
  imageBuffer: Buffer;
  model: string;
  accountSlot: string;
  latencyMs: number;
  remainingVendorDaily: number;
  vendorDailyLimit: number;
  quotaResetAt: string;
};

const CAPACITY_RETRY_DELAY_MS = 400;
const ERROR_CODE_EXHAUSTED = 3036;
const ERROR_CODE_CAPACITY = 3040;

function boundedSteps(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(8, Math.max(1, Math.trunc(value)));
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

function cloudflareErrorCodes(payload: unknown): number[] {
  if (!payload || typeof payload !== "object") return [];
  const errors = (payload as { errors?: unknown }).errors;
  if (!Array.isArray(errors)) return [];
  const codes: number[] = [];
  for (const entry of errors) {
    if (!entry || typeof entry !== "object") continue;
    const code = (entry as { code?: unknown }).code;
    const numeric =
      typeof code === "number"
        ? code
        : typeof code === "string"
          ? Number(code)
          : Number.NaN;
    if (Number.isFinite(numeric)) codes.push(numeric);
  }
  return codes;
}

function imageFromJsonPayload(payload: unknown): Buffer | null {
  if (!payload || typeof payload !== "object") return null;
  const result = (payload as { result?: unknown }).result;
  if (!result || typeof result !== "object") return null;
  const image = (result as { image?: unknown }).image;
  if (typeof image !== "string" || image.length === 0) return null;
  try {
    const buffer = Buffer.from(image, "base64");
    return buffer.length > 0 ? buffer : null;
  } catch {
    return null;
  }
}

type SlotAttemptOutcome =
  | { kind: "success"; imageBuffer: Buffer }
  | { kind: "exhausted" }
  | { kind: "capacity" };

async function recordSlotUsageSafely(
  quota: ImageGenerationQuotaStore,
  dayUtc: string,
  slot: string,
  exhausted3036: boolean,
): Promise<void> {
  try {
    await quota.recordSlotUsage(dayUtc, slot, exhausted3036);
  } catch {
    // Slot bookkeeping must never mask the provider outcome or lose a
    // generated image; the global/vendor reservation already counted.
  }
}

export async function generateListingImageWithPool(
  input: GenerateListingImageInput,
  deps: {
    config?: ImageGenerationConfig;
    quota?: ImageGenerationQuotaStore;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<GenerateListingImageResult> {
  const config = deps.config ?? readImageGenerationConfig();
  const quota = deps.quota ?? createPgImageGenerationQuotaStore();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep =
    deps.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  if (!config.enabled || config.accounts.length === 0) {
    throw new ImageGenerationError("disabled");
  }

  const reservation = await quota.reserveGeneration({
    vendorId: input.vendorId,
    globalDailyLimit: config.globalDailyLimit,
    vendorDailyLimit: config.vendorDailyLimit,
  });
  if (!reservation.ok) {
    throw quotaError(
      reservation.reason === "global_limit" ? "quota_global" : "quota_vendor",
      config.vendorDailyLimit,
    );
  }

  const accountBySlot = new Map<string, CloudflareAiAccount>();
  for (const account of config.accounts) {
    if (!accountBySlot.has(account.slot)) {
      accountBySlot.set(account.slot, account);
    }
  }
  const slots = [...accountBySlot.keys()];

  const { dayUtc, orderedSlots } = await quota.pickAccountOrder(slots);
  const knownOrderedSlots = orderedSlots.filter((slot) =>
    accountBySlot.has(slot),
  );
  if (knownOrderedSlots.length === 0) {
    // No upstream call was attempted, so the reservation is refunded.
    try {
      await quota.refundReservation(dayUtc, input.vendorId);
    } catch {
      // Refund failure must not mask the exhausted-provider outcome.
    }
    throw quotaError("provider_exhausted", config.vendorDailyLimit);
  }

  const steps = boundedSteps(input.steps, config.steps);
  const startedAt = Date.now();
  let exhaustedCount = 0;
  let capacitySeen = false;

  for (const slot of knownOrderedSlots) {
    const account = accountBySlot.get(slot);
    if (!account) continue;

    let outcome: SlotAttemptOutcome | null = null;
    for (let attempt = 0; attempt < 2 && outcome === null; attempt += 1) {
      let response: Response;
      try {
        response = await fetchImpl(
          `https://api.cloudflare.com/client/v4/accounts/${account.accountId}/ai/run/${config.model}`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${account.apiToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ prompt: input.prompt, steps }),
            signal: AbortSignal.timeout(config.timeoutMs),
          },
        );
      } catch (error) {
        if (isTimeoutError(error)) {
          await recordSlotUsageSafely(quota, dayUtc, slot, false);
          throw new ImageGenerationError("provider_timeout");
        }
        throw new ImageGenerationError("provider_error");
      }

      const contentType =
        response.headers?.get?.("content-type")?.toLowerCase() ?? "";

      if (response.ok && contentType.includes("image/")) {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length === 0) {
          throw new ImageGenerationError("provider_error");
        }
        outcome = { kind: "success", imageBuffer: buffer };
        break;
      }

      const rawBuffer = Buffer.from(await response.arrayBuffer());
      let payload: unknown = null;
      let payloadParsed: boolean;
      try {
        payload = JSON.parse(rawBuffer.toString("utf8")) as unknown;
        payloadParsed = true;
      } catch {
        payloadParsed = false;
      }

      if (!payloadParsed) {
        if (response.ok) {
          // Unexpected non-JSON success body: treat the raw bytes as the
          // generated image when present, otherwise a provider error.
          if (rawBuffer.length > 0) {
            outcome = { kind: "success", imageBuffer: rawBuffer };
            break;
          }
          throw new ImageGenerationError("provider_error");
        }
        if (response.status === 503) {
          if (attempt === 0) {
            await sleep(CAPACITY_RETRY_DELAY_MS);
            continue;
          }
          outcome = { kind: "capacity" };
          break;
        }
        throw new ImageGenerationError("provider_error");
      }

      const codes = cloudflareErrorCodes(payload);
      if (codes.includes(ERROR_CODE_EXHAUSTED)) {
        await recordSlotUsageSafely(quota, dayUtc, slot, true);
        outcome = { kind: "exhausted" };
        break;
      }
      if (codes.includes(ERROR_CODE_CAPACITY) || response.status === 503) {
        if (attempt === 0) {
          await sleep(CAPACITY_RETRY_DELAY_MS);
          continue;
        }
        outcome = { kind: "capacity" };
        break;
      }

      const imageBuffer = imageFromJsonPayload(payload);
      if (response.ok && imageBuffer) {
        outcome = { kind: "success", imageBuffer };
        break;
      }

      throw new ImageGenerationError("provider_error");
    }

    if (outcome?.kind === "success") {
      await recordSlotUsageSafely(quota, dayUtc, slot, false);
      return {
        imageBuffer: outcome.imageBuffer,
        model: config.model,
        accountSlot: slot,
        latencyMs: Math.max(0, Date.now() - startedAt),
        remainingVendorDaily: reservation.remainingVendorDaily,
        vendorDailyLimit: config.vendorDailyLimit,
        quotaResetAt: nextUtcMidnightIso(),
      };
    }
    if (outcome?.kind === "exhausted") {
      exhaustedCount += 1;
      continue;
    }
    if (outcome?.kind === "capacity") {
      capacitySeen = true;
      continue;
    }
  }

  if (capacitySeen) {
    throw new ImageGenerationError("provider_capacity");
  }
  if (exhaustedCount > 0) {
    throw quotaError("provider_exhausted", config.vendorDailyLimit);
  }
  throw new ImageGenerationError("provider_error");
}
