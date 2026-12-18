import { Pool } from "pg";
import {
  LISTING_DRAFT_SYSTEM_PROMPT,
  LISTING_COMPLIANCE_SYSTEM_PROMPT,
  listingComplianceResponseProperties,
  listingDraftResponseProperties,
  validateListingDraft,
  generateGeminiStructured,
  GEMINI_MODEL_HYDROGEN,
  GEMINI_MODEL_FLASH,
  GEMINI_MODEL_FLASH_LITE,
  type ListingComplianceInput,
  type ListingComplianceResult,
  type AiDraftRequest,
  type AiDraftResult,
} from "./gemini-client.js";
import { readGeminiConfig } from "./config.js";
import { redactContacts } from "./assistant-contract.js";
import {
  generateOpenRouterStructured,
  TOKENHARBOR_CHAT_URL,
} from "./openrouter-client.js";
import { observeAttempt, observeModerationPair } from "./observability.js";

// 1. Nemotron 3.5 Super VL (free) via OpenRouter — first for all calls.
export const OPENROUTER_NEMOTRON_VL_MODEL = "nvidia/nemotron-3.5-super-vl:free";
// Reasoning tokens count against the output limit for this model.
const TOKENHARBOR_MAX_TOKENS = 8_192;
const TOKENHARBOR_TIMEOUT_MS = 45_000;
const TOKENHARBOR_PUBLIC_TIMEOUT_MS = 20_000;
const TOKENHARBOR_MODERATION_TIMEOUT_MS = 15_000;
const PUBLIC_FALLBACK_TIMEOUT_MS = 15_000;
export const OPENAI_ASSISTANT_MODEL = "gpt-5.4";
// 2. DeepSeek via Token Harbor — second.
export const TOKENHARBOR_MODEL = "deepseek-v4.1-flash:free";
const DAILY_TOKEN_LIMIT = 800_000;
const MAX_DAILY_TOKEN_LIMIT = 800_000;
const MAX_OUTPUT_TOKENS = 4_096;
const MAX_REQUEST_JSON_BYTES = 100_000;
const MAX_PHOTO_BYTES = 6_000_000;
const MAX_REQUEST_BODY_BYTES = MAX_PHOTO_BYTES * 2 + MAX_REQUEST_JSON_BYTES;
const IMAGE_TOKEN_RESERVE = 20_000;
const REQUEST_TIMEOUT_MS = 90_000;
const ROUTING_TIMEOUT_MS = 110_000;
const MODERATION_FALLBACK_TIMEOUT_MS = 25_000;
// With one verdict in hand, stop starting attempts for the optional second one.
const SECOND_OPINION_WINDOW_MS = 30_000;
// 3. GLM-5.3 via OpenRouter (text) — third.
export const OPENROUTER_GLM_MODEL = "z-ai/glm-5.3:free";
// Nemotron 3 Ultra (free, text-only) via OpenRouter — after GLM, never with photos.
export const OPENROUTER_NEMOTRON_MODEL =
  "nvidia/nemotron-3-ultra-550b-a55b:free";
// 4. Nemotron 3 Nano Omni via OpenRouter — last for photos.
export const OPENROUTER_OMNI_MODEL =
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free";
let sharedPool: Pool | null = null;

type OpenAiInput = {
  task?: "assistant" | "draft" | "moderation";
  instructions: string;
  data: unknown;
  schema: Record<string, unknown>;
  photos?: { mimeType: string; base64: string }[];
};

type Usage = {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
};
type Quota = {
  reserve(tokens: number): Promise<string | null>;
  settle(dayUtc: string, reserved: number, actual: number): Promise<void>;
};
type Runtime = {
  apiKey: string;
  quota: Quota;
  fetch: typeof fetch;
  timeoutMs: number;
  model: string;
  maxOutputTokens: number;
  onUsage?: (usage: Usage) => void;
};

export type AssistantMode = "chat" | "review";
export type AssistantReasoning = "low" | "medium" | "high";
export type AssistantOptions = {
  mode?: AssistantMode;
  reasoning?: AssistantReasoning;
  timeoutMs?: number;
  validate?: (output: unknown) => unknown;
  /** Receives the model that produced the returned answer. */
  onModel?: (model: string) => void;
};

function tokenHarborKey(env: NodeJS.ProcessEnv = process.env): string | null {
  return env["TOKENHARBOR_API_KEY"]?.trim() || null;
}

// Cap an attempt so a slow provider always leaves time for the next one.
// Keep the deadline integral: AbortSignal.timeout rejects fractional delays.
function attemptDeadline(deadline: number, capMs: number): number {
  const now = Date.now();
  return now + Math.floor(Math.min(capMs, Math.max(0, deadline - now) / 2));
}

export function readOpenAiConfig(env: NodeJS.ProcessEnv = process.env) {
  const apiKey = env["OPENAI_API_KEY"]?.trim();
  const assistantRequested = env["OPENAI_ASSISTANT_ENABLED"] === "true";
  const rawMode = env["OPENAI_DRAFT_REASONING"]?.trim();
  const draftReasoning: "high" | "medium" =
    rawMode === "high" ? "high" : "medium";
  return {
    apiKey: apiKey || null,
    assistantEnabled: Boolean(
      assistantRequested &&
      (apiKey ||
        tokenHarborKey(env) ||
        env["GEMINI_API_KEY"]?.trim() ||
        env["GEMINI_FALLBACK_API_KEY"]?.trim() ||
        env["OPENROUTER_API_KEY"]?.trim()),
    ),
    draftEnabled: Boolean(
      apiKey ||
      tokenHarborKey(env) ||
      env["GEMINI_API_KEY"]?.trim() ||
      env["GEMINI_FALLBACK_API_KEY"]?.trim() ||
      env["OPENROUTER_API_KEY"]?.trim(),
    ),
    draftReasoning,
  };
}

function safePositiveInt(value: string | undefined, fallback: number): number {
  if (!value || !/^[1-9]\d{0,8}$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= MAX_DAILY_TOKEN_LIMIT
    ? parsed
    : fallback;
}

function databaseQuota(): Quota | null {
  const connectionString = process.env["DATABASE_URL"];
  if (!connectionString) return null;
  if (!sharedPool) {
    sharedPool = new Pool({
      connectionString,
      max: 2,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 2_000,
      application_name: "life-openai-budget",
      allowExitOnIdle: true,
    });
    sharedPool.on("error", () => undefined);
  }
  const limit = safePositiveInt(
    process.env["OPENAI_DAILY_TOKEN_LIMIT"],
    DAILY_TOKEN_LIMIT,
  );

  return {
    async reserve(tokens) {
      try {
        if (tokens > limit) return null;
        const result = await sharedPool!.query<{ day_utc: string }>(
          `INSERT INTO "openai_daily_usage" ("day_utc", "used_tokens", "reserved_tokens")
           VALUES ((NOW() AT TIME ZONE 'UTC')::date, 0, $1)
           ON CONFLICT ("day_utc") DO UPDATE
           SET "reserved_tokens" = "openai_daily_usage"."reserved_tokens" + EXCLUDED."reserved_tokens"
           WHERE "openai_daily_usage"."used_tokens" + "openai_daily_usage"."reserved_tokens" + EXCLUDED."reserved_tokens" <= $2
           RETURNING "day_utc"::text AS "day_utc"`,
          [tokens, limit],
        );
        return result.rows[0]?.day_utc ?? null;
      } catch {
        throw new Error("ai_unavailable");
      }
    },
    async settle(dayUtc, reserved, actual) {
      try {
        await sharedPool!.query(
          `UPDATE "openai_daily_usage"
           SET "reserved_tokens" = GREATEST(0, "reserved_tokens" - $1),
               "used_tokens" = "used_tokens" + $2
           WHERE "day_utc" = $3::date`,
          [reserved, actual, dayUtc],
        );
      } catch {
        // Keep the reservation counted when usage reconciliation cannot persist.
      }
    },
  };
}

function createRuntime(
  apiKey: string,
  quota: Quota,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  model: string,
  maxOutputTokens = MAX_OUTPUT_TOKENS,
): Runtime {
  return { apiKey, quota, fetch: fetchImpl, timeoutMs, model, maxOutputTokens };
}

function createRequestBody(
  runtime: Runtime,
  input: OpenAiInput,
  reasoning: AssistantReasoning,
): string {
  const textBytes = Buffer.byteLength(
    JSON.stringify({
      instructions: input.instructions,
      data: input.data,
      schema: input.schema,
    }),
    "utf8",
  );
  const photoBytes =
    input.photos?.reduce(
      (total, photo) => total + Math.ceil(photo.base64.length * 0.75),
      0,
    ) ?? 0;
  if (textBytes > MAX_REQUEST_JSON_BYTES || photoBytes > MAX_PHOTO_BYTES) {
    throw new Error("ai_unavailable");
  }
  const body = JSON.stringify({
    model: runtime.model,
    store: false,
    instructions: input.instructions,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: JSON.stringify(input.data) },
          ...(input.photos ?? []).map(({ mimeType, base64 }) => ({
            type: "input_image",
            image_url: `data:${mimeType};base64,${base64}`,
          })),
        ],
      },
    ],
    max_output_tokens: runtime.maxOutputTokens,
    reasoning: { effort: reasoning },
    text: {
      format: {
        type: "json_schema",
        name: "artisan_assistant",
        strict: true,
        schema: input.schema,
      },
    },
  });
  if (Buffer.byteLength(body, "utf8") > MAX_REQUEST_BODY_BYTES) {
    throw new Error("ai_unavailable");
  }
  return body;
}

function extractResponseText(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const output = (payload as { output?: unknown }).output;
  if (!Array.isArray(output)) return null;
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (
        part &&
        typeof part === "object" &&
        (part as { type?: unknown }).type === "output_text" &&
        typeof (part as { text?: unknown }).text === "string"
      ) {
        return (part as { text: string }).text;
      }
    }
  }
  return null;
}

function parseUsage(payload: unknown): Usage | null {
  if (!payload || typeof payload !== "object") return null;
  const usage = (payload as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") return null;
  return usage as Usage;
}

function openAiDraftSchema(): Record<string, unknown> {
  return openAiSchema({
    type: "OBJECT",
    properties: listingDraftResponseProperties,
    required: Object.keys(listingDraftResponseProperties),
  });
}

function openAiSchema(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  const rawType = source["type"];
  const type = typeof rawType === "string" ? rawType.toLowerCase() : rawType;
  if (source["nullable"] === true && typeof type === "string") {
    result["type"] = [type, "null"];
  } else if (type !== undefined) {
    result["type"] = type;
  }
  for (const [key, child] of Object.entries(source)) {
    if (key === "type" || key === "nullable") continue;
    if (key === "properties" && child && typeof child === "object") {
      const properties = Object.fromEntries(
        Object.entries(child).map(([name, schema]) => [
          name,
          openAiSchema(schema),
        ]),
      );
      result["properties"] = properties;
      result["required"] = Object.keys(properties);
      result["additionalProperties"] = false;
    } else if (key === "items") {
      result["items"] = openAiSchema(child);
    } else if (key === "enum" && Array.isArray(child)) {
      result["enum"] = source["nullable"] === true ? [...child, null] : child;
    } else {
      result[key] = child;
    }
  }
  return result;
}

async function invoke(
  runtime: Runtime,
  input: OpenAiInput,
  reasoning: AssistantReasoning = "high",
): Promise<unknown> {
  let body: string;
  try {
    body = createRequestBody(runtime, input, reasoning);
  } catch {
    throw new Error("ai_unavailable");
  }
  // Reserve text tokens plus a conservative per-image allowance and full output cap.
  const reservation =
    Buffer.byteLength(
      JSON.stringify({
        instructions: input.instructions,
        data: input.data,
        schema: input.schema,
      }),
      "utf8",
    ) +
    1_024 +
    runtime.maxOutputTokens +
    (input.photos?.length ?? 0) * IMAGE_TOKEN_RESERVE;

  let reservationDay: string | null;
  try {
    reservationDay = await runtime.quota.reserve(reservation);
  } catch {
    throw new Error("ai_unavailable");
  }
  if (!reservationDay) throw new Error("ai_quota");

  const controller = AbortSignal.timeout(runtime.timeoutMs);
  let response: Response;
  try {
    response = await runtime.fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      redirect: "error",
      signal: controller,
      headers: {
        Authorization: `Bearer ${runtime.apiKey}`,
        "Content-Type": "application/json",
      },
      body,
    });
  } catch (error) {
    // eslint-disable-next-line preserve-caught-error -- Upstream causes may contain secrets.
    throw new Error(
      controller.aborted ||
        (error instanceof Error && error.name === "TimeoutError")
        ? "ai_timeout"
        : "ai_unavailable",
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(controller.aborted ? "ai_timeout" : "ai_failed");
  }
  const usage = parseUsage(payload);
  if (usage) runtime.onUsage?.(usage);
  const totalTokens =
    typeof usage?.total_tokens === "number"
      ? usage.total_tokens
      : (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0);
  if (Number.isSafeInteger(totalTokens) && totalTokens > 0) {
    await runtime.quota.settle(reservationDay, reservation, totalTokens);
  }

  if (!response.ok) {
    if (!(Number.isSafeInteger(totalTokens) && totalTokens > 0)) {
      await runtime.quota.settle(reservationDay, reservation, 0);
    }
    void response.body?.cancel().catch(() => undefined);
    if (response.status === 429) {
      const error =
        payload && typeof payload === "object"
          ? (payload as { error?: { code?: unknown; type?: unknown } }).error
          : undefined;
      const reason = `${String(error?.code ?? "")} ${String(error?.type ?? "")}`;
      throw new Error(
        /insufficient_quota|quota_exceeded|billing|budget/i.test(reason)
          ? "ai_quota"
          : "ai_rate_limited",
      );
    }
    if (response.status >= 500) throw new Error("ai_unavailable");
    throw new Error("ai_failed");
  }

  if (hasSafetyRefusal(payload)) throw new Error("ai_blocked");

  const responseRecord =
    payload && typeof payload === "object"
      ? (payload as { status?: unknown; incomplete_details?: unknown })
      : null;
  if (
    responseRecord?.status !== "completed" ||
    responseRecord.incomplete_details
  ) {
    const incomplete = responseRecord?.incomplete_details;
    if (
      incomplete &&
      typeof incomplete === "object" &&
      (incomplete as { reason?: unknown }).reason === "content_filter"
    ) {
      throw new Error("ai_blocked");
    }
    throw new Error("ai_failed");
  }

  const content = extractResponseText(payload);
  if (!content) throw new Error("ai_failed");
  try {
    return JSON.parse(content) as unknown;
  } catch {
    throw new Error("ai_failed");
  }
}

function hasSafetyRefusal(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const output = (payload as { output?: unknown }).output;
  if (!Array.isArray(output)) return false;
  return output.some((item) => {
    if (!item || typeof item !== "object") return false;
    const content = (item as { content?: unknown }).content;
    return (
      Array.isArray(content) &&
      content.some(
        (part) =>
          Boolean(part) &&
          typeof part === "object" &&
          (part as { type?: unknown }).type === "refusal",
      )
    );
  });
}

function createRequester(runtime: Runtime) {
  return (input: OpenAiInput, reasoning: AssistantReasoning = "high") =>
    invoke(runtime, input, reasoning);
}

let sharedQuota: Quota | null = null;

function getQuota(): Quota | null {
  if (!sharedQuota) sharedQuota = databaseQuota();
  return sharedQuota;
}

function isOpenAiEnabled(): boolean {
  return Boolean(process.env["OPENAI_API_KEY"]?.trim());
}

export function assistantEnabled(): boolean {
  return readOpenAiConfig().assistantEnabled;
}

export function draftEnabled(): boolean {
  return (
    isOpenAiEnabled() ||
    Boolean(tokenHarborKey()) ||
    hasGeminiCredential() ||
    Boolean(process.env["OPENROUTER_API_KEY"]?.trim())
  );
}

export function moderationEnabled(): boolean {
  return (
    isOpenAiEnabled() ||
    Boolean(tokenHarborKey()) ||
    hasGeminiCredential() ||
    Boolean(process.env["OPENROUTER_API_KEY"]?.trim())
  );
}

function geminiCredentials(): string[] {
  return [
    ...new Set(
      [
        readGeminiConfig()?.apiKey,
        process.env["GEMINI_FALLBACK_API_KEY"]?.trim(),
      ].filter((key): key is string => Boolean(key)),
    ),
  ];
}

function hasGeminiCredential(): boolean {
  return geminiCredentials().length > 0;
}

function remainingTimeout(deadline: number): number {
  return Math.max(0, Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now()));
}

async function runOpenAiModel(
  input: OpenAiInput,
  model: string,
  reasoning: AssistantReasoning,
  deadline: number,
  validate?: AssistantOptions["validate"],
  attempt = 1,
  fallback = attempt > 1,
): Promise<unknown> {
  let usage: Usage | undefined;
  return observeAttempt(
    input.task ?? "assistant",
    "openai",
    model,
    async () => {
      const config = readOpenAiConfig();
      const quota = getQuota();
      const timeoutMs = remainingTimeout(deadline);
      if (!config.apiKey || !quota || timeoutMs < 1_000)
        throw new Error("ai_unavailable");
      const runtime = createRuntime(
        config.apiKey,
        quota,
        fetch,
        timeoutMs,
        model,
      );
      runtime.onUsage = (value) => {
        usage = value;
      };
      const output = await createRequester(runtime)(
        input,
        model === OPENAI_ASSISTANT_MODEL ? reasoning : "medium",
      );
      return validateOutput(output, validate);
    },
    { attempt, fallback, usage: () => usage },
  );
}

async function runUnifiedChain(
  input: OpenAiInput,
  reasoning: AssistantReasoning,
  deadline: number,
  photos?: { mimeType: string; base64: string }[],
  validate?: AssistantOptions["validate"],
  onModel?: AssistantOptions["onModel"],
): Promise<unknown> {
  const primary = readGeminiConfig()?.apiKey;
  const backup = process.env["GEMINI_FALLBACK_API_KEY"]?.trim();
  const openRouterKey = process.env["OPENROUTER_API_KEY"]?.trim();
  const tokenHarbor = tokenHarborKey();
  const steps: {
    openAi: boolean;
    model: string;
    run: (attempt: number) => Promise<unknown>;
  }[] = [];
  if (openRouterKey) {
    // 1. Nemotron 3.5 Super VL (free) via OpenRouter — first for all calls.
    steps.push({
      openAi: false,
      model: OPENROUTER_NEMOTRON_VL_MODEL,
      run: (attempt) =>
        runOpenRouterModel(
          input,
          OPENROUTER_NEMOTRON_VL_MODEL,
          openRouterKey,
          deadline,
          photos,
          validate,
          false,
          attempt,
        ),
    });
    // 2. DeepSeek via Token Harbor — second.
    if (tokenHarbor) {
      steps.push({
        openAi: false,
        model: TOKENHARBOR_MODEL,
        run: (attempt) =>
          runTokenHarborModel(
            input,
            tokenHarbor,
            attemptDeadline(deadline, TOKENHARBOR_TIMEOUT_MS),
            validate,
            attempt,
            photos,
          ),
      });
    }
    // 3. GLM-5.3 via OpenRouter — third, text-only: never send photos to it.
    if (!photos?.length) {
      steps.push({
        openAi: false,
        model: OPENROUTER_GLM_MODEL,
        run: (attempt) =>
          runOpenRouterModel(
            input,
            OPENROUTER_GLM_MODEL,
            openRouterKey,
            deadline,
            photos,
            validate,
            false,
            attempt,
          ),
      });
    }
    // Nemotron 3 Ultra via OpenRouter — text-only fallback after GLM.
    if (!photos?.length) {
      steps.push({
        openAi: false,
        model: OPENROUTER_NEMOTRON_MODEL,
        run: (attempt) =>
          runOpenRouterModel(
            input,
            OPENROUTER_NEMOTRON_MODEL,
            openRouterKey,
            deadline,
            photos,
            validate,
            false,
            attempt,
          ),
      });
    }
    // 4. Omni via OpenRouter — last for photos.
    if (photos?.length) {
      steps.push({
        openAi: false,
        model: OPENROUTER_OMNI_MODEL,
        run: (attempt) =>
          runOpenRouterModel(
            input,
            OPENROUTER_OMNI_MODEL,
            openRouterKey,
            deadline,
            photos,
            validate,
            false,
            attempt,
          ),
      });
    }
  } else if (primary) {
    // No OpenRouter key: fall back to Gemini.
    steps.push({
      openAi: false,
      model: GEMINI_MODEL_FLASH,
      run: (attempt) =>
        runGeminiModel(
          input,
          GEMINI_MODEL_FLASH,
          primary,
          deadline,
          photos,
          validate,
          attempt,
        ),
    });
    if (backup) {
      steps.push({
        openAi: false,
        model: GEMINI_MODEL_FLASH_LITE,
        run: (attempt) =>
          runGeminiModel(
            input,
            GEMINI_MODEL_FLASH_LITE,
            backup,
            deadline,
            photos,
            validate,
            attempt,
          ),
      });
    }
    if (!openRouterKey && primary) {
      steps.push({
        openAi: false,
        model: GEMINI_MODEL_HYDROGEN,
        run: (attempt) =>
          runGeminiModel(
            input,
            GEMINI_MODEL_HYDROGEN,
            primary,
            deadline,
            photos,
            validate,
            attempt,
          ),
      });
    }
  }
  if (isOpenAiEnabled()) {
    steps.push({
      openAi: true,
      model: OPENAI_ASSISTANT_MODEL,
      run: (attempt) =>
        runOpenAiModel(
          input,
          OPENAI_ASSISTANT_MODEL,
          reasoning,
          deadline,
          validate,
          attempt,
        ),
    });
  }
  if (steps.length === 0) throw new Error("ai_unavailable");
  let lastError: unknown = new Error("ai_unavailable");
  let openAiQuotaExhausted = false;
  let attempt = 0;
  for (const step of steps) {
    if (openAiQuotaExhausted && step.openAi) continue;
    try {
      attempt += 1;
      const output = await step.run(attempt);
      onModel?.(step.model);
      return output;
    } catch (error) {
      lastError = error;
      if (
        step.openAi &&
        error instanceof Error &&
        error.message === "ai_quota"
      ) {
        openAiQuotaExhausted = true;
      }
    }
  }
  throw lastError;
}

async function runTokenHarborModel(
  input: OpenAiInput,
  apiKey: string,
  deadline: number,
  validate: AssistantOptions["validate"] = (output) => output,
  attempt = 1,
  photos?: { mimeType: string; base64: string }[],
): Promise<unknown> {
  let usage: Usage | undefined;
  return observeAttempt(
    input.task ?? "assistant",
    "tokenharbor",
    TOKENHARBOR_MODEL,
    () =>
      generateOpenRouterStructured({
        instructions: input.instructions,
        data: input.data,
        schema: input.schema,
        ...(photos ? { photos } : {}),
        endpoint: TOKENHARBOR_CHAT_URL,
        model: TOKENHARBOR_MODEL,
        maxTokens: TOKENHARBOR_MAX_TOKENS,
        apiKey,
        timeoutMs: remainingTimeout(deadline),
        validate,
        onUsage: (value) => {
          usage = value;
        },
      }),
    { attempt, fallback: attempt > 1, usage: () => usage },
  );
}

async function runOpenRouterModel(
  input: OpenAiInput,
  model: string,
  apiKey: string,
  deadline: number,
  photos?: { mimeType: string; base64: string }[],
  validate: AssistantOptions["validate"] = (output) => output,
  schemaSupported = true,
  attempt = 1,
): Promise<unknown> {
  let usage: Usage | undefined;
  return observeAttempt(
    input.task ?? "assistant",
    "openrouter",
    model,
    async () => {
      const timeoutMs = remainingTimeout(deadline);
      return generateOpenRouterStructured({
        ...input,
        photos,
        model,
        apiKey,
        timeoutMs,
        validate,
        schemaSupported,
        onUsage: (value) => {
          usage = value;
        },
      });
    },
    { attempt, fallback: attempt > 1, usage: () => usage },
  );
}

async function runGeminiModel(
  input: OpenAiInput,
  model: string,
  apiKey: string,
  deadline: number,
  photos?: { mimeType: string; base64: string }[],
  validate?: AssistantOptions["validate"],
  attempt = 1,
): Promise<unknown> {
  let usage: Usage | undefined;
  return observeAttempt(
    input.task ?? "assistant",
    "google",
    model,
    async () => {
      const timeoutMs = remainingTimeout(deadline);
      if (timeoutMs < 1_000) throw new Error("ai_unavailable");
      const output = await generateGeminiStructured({
        ...input,
        model,
        apiKey,
        ...(photos ? { photos } : {}),
        timeoutMs,
        onUsage: (value) => {
          usage = value;
        },
      });
      return validateOutput(output, validate);
    },
    { attempt, fallback: attempt > 1, usage: () => usage },
  );
}

function validateOutput(
  output: unknown,
  validate: AssistantOptions["validate"],
): unknown {
  if (!validate) return output;
  try {
    return validate(output);
  } catch {
    throw new Error("ai_invalid_output");
  }
}

export async function requestAssistant(
  input: OpenAiInput,
  options: AssistantOptions = {},
): Promise<unknown> {
  if (!assistantEnabled()) throw new Error("ai_unavailable");
  const mode = options.mode ?? "chat";
  const reasoning = options.reasoning ?? (mode === "chat" ? "high" : "medium");
  const timeoutMs = options.timeoutMs ?? ROUTING_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  return runUnifiedChain(
    { ...input, task: "assistant" },
    reasoning,
    deadline,
    undefined,
    options.validate,
    options.onModel,
  );
}

export const PUBLIC_ASSISTANT_OPENROUTER_MODEL = OPENROUTER_NEMOTRON_VL_MODEL;
export const PUBLIC_ASSISTANT_GEMINI_MODEL = GEMINI_MODEL_FLASH_LITE;
export const PUBLIC_ASSISTANT_OPENAI_MODEL = OPENAI_ASSISTANT_MODEL;

export type PublicAssistantInput = {
  instructions: string;
  data: Record<string, unknown>;
  schema: Record<string, unknown>;
};

export type PublicAssistantRequesterArgs = {
  provider: "tokenharbor" | "openrouter" | "google" | "openai";
  model: string;
  attempt: number;
  input: PublicAssistantInput;
  timeoutMs: number;
};

/**
 * Test seam for `requestPublicAssistant`: receives each chain step and
 * returns the RAW provider output. The chain applies the caller's `validate`
 * itself, mirroring how the real provider clients validate structured output.
 */
export type PublicAssistantRequester = (
  args: PublicAssistantRequesterArgs,
) => Promise<unknown>;

export type PublicAssistantOptions<T> = {
  timeoutMs?: number;
  validate: (raw: unknown) => T;
  requester?: PublicAssistantRequester;
};

let publicAssistantRequesterForTest: PublicAssistantRequester | null = null;

export function __setPublicAssistantRequesterForTest(
  requester: PublicAssistantRequester | null,
): void {
  publicAssistantRequesterForTest = requester;
}

export function isPublicAiAssistantEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(
    env["PUBLIC_AI_ASSISTANT_ENABLED"] === "true" &&
    (tokenHarborKey(env) ||
      env["OPENROUTER_API_KEY"]?.trim() ||
      env["GEMINI_FALLBACK_API_KEY"]?.trim() ||
      env["GEMINI_API_KEY"]?.trim() ||
      env["OPENAI_API_KEY"]?.trim()),
  );
}

type PublicAssistantStep = {
  provider: PublicAssistantRequesterArgs["provider"];
  model: string;
  apiKey: string;
};

function publicAssistantSteps(
  requester: PublicAssistantRequester | null,
): PublicAssistantStep[] {
  const chain: {
    provider: PublicAssistantStep["provider"];
    model: string;
    apiKey: string | null | undefined;
  }[] = [
    {
      provider: "openrouter",
      model: OPENROUTER_NEMOTRON_VL_MODEL,
      apiKey: process.env["OPENROUTER_API_KEY"]?.trim(),
    },
    {
      provider: "tokenharbor",
      model: TOKENHARBOR_MODEL,
      apiKey: tokenHarborKey(),
    },
    {
      provider: "google",
      model: PUBLIC_ASSISTANT_GEMINI_MODEL,
      apiKey:
        process.env["GEMINI_FALLBACK_API_KEY"]?.trim() ||
        process.env["GEMINI_API_KEY"]?.trim(),
    },
    {
      provider: "openai",
      model: PUBLIC_ASSISTANT_OPENAI_MODEL,
      apiKey: process.env["OPENAI_API_KEY"]?.trim(),
    },
  ];
  const configured = chain.flatMap(({ apiKey, ...step }) =>
    apiKey ? [{ ...step, apiKey }] : [],
  );
  // Test seam with no credentials configured: expose the full chain shape so
  // ordering can be asserted without network.
  if (configured.length === 0 && requester)
    return chain.map((step) => ({ ...step, apiKey: "" }));
  return configured;
}

/**
 * Public (anonymous storefront) assistant requests. Free models come first;
 * GPT-5.4 is the last resort and shares the `openai_daily_usage` budget.
 */
export async function requestPublicAssistant<T>(
  input: PublicAssistantInput,
  options: PublicAssistantOptions<T>,
): Promise<T> {
  const requester = options.requester ?? publicAssistantRequesterForTest;
  if (!requester && !isPublicAiAssistantEnabled()) {
    throw new Error("ai_unavailable");
  }
  const steps = publicAssistantSteps(requester);
  if (steps.length === 0) throw new Error("ai_unavailable");
  const deadline = Date.now() + (options.timeoutMs ?? 45_000);
  const openAiInput: OpenAiInput = {
    task: "assistant",
    instructions: input.instructions,
    data: input.data,
    schema: input.schema,
  };
  let lastError: unknown = new Error("ai_unavailable");
  let attempt = 0;
  for (const step of steps) {
    attempt += 1;
    const stepDeadline =
      step === steps.at(-1)
        ? deadline
        : attemptDeadline(
            deadline,
            step.provider === "tokenharbor"
              ? TOKENHARBOR_PUBLIC_TIMEOUT_MS
              : PUBLIC_FALLBACK_TIMEOUT_MS,
          );
    try {
      if (requester) {
        const raw = await requester({
          provider: step.provider,
          model: step.model,
          attempt,
          input,
          timeoutMs: remainingTimeout(deadline),
        });
        return validateOutput(raw, options.validate) as T;
      }
      if (step.provider === "tokenharbor") {
        return (await runTokenHarborModel(
          openAiInput,
          step.apiKey,
          stepDeadline,
          options.validate,
          attempt,
        )) as T;
      }
      if (step.provider === "google") {
        return (await runGeminiModel(
          openAiInput,
          step.model,
          step.apiKey,
          stepDeadline,
          undefined,
          options.validate,
          attempt,
        )) as T;
      }
      if (step.provider === "openai") {
        return (await runOpenAiModel(
          openAiInput,
          step.model,
          "low",
          stepDeadline,
          options.validate,
          attempt,
        )) as T;
      }
      return (await runOpenRouterModel(
        openAiInput,
        step.model,
        step.apiKey,
        stepDeadline,
        undefined,
        options.validate,
        false,
        attempt,
      )) as T;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export async function generateListingDraft(
  input: AiDraftRequest,
  options: { timeoutMs?: number } = {},
): Promise<AiDraftResult> {
  const deadline = Date.now() + (options.timeoutMs ?? ROUTING_TIMEOUT_MS);
  const photos = input.images.map(({ base64, mimeType }) => ({
    base64,
    mimeType,
  }));
  const request: OpenAiInput = {
    task: "draft",
    instructions: LISTING_DRAFT_SYSTEM_PROMPT,
    data: { ...input, images: undefined },
    schema: openAiDraftSchema(),
    photos,
  };
  const config = readOpenAiConfig();
  const validate = (output: unknown) =>
    validateListingDraft(output, input, "ai_invalid_output");
  return (await runUnifiedChain(
    request,
    config.draftReasoning,
    deadline,
    photos,
    validate,
  )) as AiDraftResult;
}

export async function checkListingCompliance(
  input: ListingComplianceInput,
  options: { timeoutMs?: number } = {},
): Promise<ListingComplianceResult> {
  const deadline = Date.now() + (options.timeoutMs ?? ROUTING_TIMEOUT_MS);
  const safeInput = {
    title: redactContacts(input.title),
    description: redactContacts(input.description),
    category_slug: input.category_slug,
    listing_type: input.listing_type,
    ...(input.price_variants
      ? {
          price_variants: input.price_variants.map(
            ({ label, description }) => ({
              label: redactContacts(label),
              ...(description === undefined
                ? {}
                : { description: redactContacts(description) }),
            }),
          ),
        }
      : {}),
  };
  const inputRequest: OpenAiInput = {
    task: "moderation",
    instructions: LISTING_COMPLIANCE_SYSTEM_PROMPT,
    data: safeInput,
    schema: openAiSchema({
      type: "OBJECT",
      properties: listingComplianceResponseProperties,
      required: Object.keys(listingComplianceResponseProperties),
    }),
  };
  const validate = validateComplianceOutput;
  const complexity = safeInput.description.length + safeInput.title.length;
  const reasoning: AssistantReasoning =
    complexity > 1_500 || (safeInput.price_variants?.length ?? 0) >= 3
      ? "high"
      : "medium";
  const { reviews, blocked } = await collectModerationReviews(
    inputRequest,
    reasoning,
    deadline,
    validate,
  );
  observeModerationPair(reviews.map(({ verdict }) => verdict));
  const suspicious = reviews.some(({ verdict }) => verdict === "suspicious");
  // One verdict is enough; the second opinion is optional.
  if (reviews.length === 0 && !blocked) throw new Error("ai_unavailable");
  if (blocked || suspicious) {
    const reasons = [
      ...new Set(
        reviews
          .filter(({ verdict }) => verdict === "suspicious")
          .flatMap(({ reasons }) => reasons),
      ),
    ].slice(0, 3);
    const riskLevel =
      blocked || reviews.some(({ risk_level }) => risk_level === "high")
        ? "high"
        : "low";
    return {
      verdict: "suspicious",
      risk_level: riskLevel,
      reasons: reasons.length
        ? reasons
        : ["Потрібна ручна перевірка через невизначену відповідь моделі."],
    };
  }
  const riskLevel = reviews.some(({ risk_level }) => risk_level === "low")
    ? "low"
    : "none";
  return {
    verdict: "ok",
    risk_level: riskLevel,
    reasons: [...new Set(reviews.flatMap(({ reasons }) => reasons))].slice(
      0,
      3,
    ),
  };
}

type ModerationStep = {
  openAi: boolean;
  capMs: number;
  run: (deadline: number, attempt: number) => Promise<unknown>;
};

function moderationSteps(
  input: OpenAiInput,
  reasoning: AssistantReasoning,
  validate: AssistantOptions["validate"],
): ModerationStep[] {
  const tokenHarbor = tokenHarborKey();
  const openRouterKey = process.env["OPENROUTER_API_KEY"]?.trim();
  const primary = readGeminiConfig()?.apiKey;
  const backup = process.env["GEMINI_FALLBACK_API_KEY"]?.trim();
  const steps: ModerationStep[] = [];
  const add = (
    run: ModerationStep["run"],
    { openAi = false, capMs = MODERATION_FALLBACK_TIMEOUT_MS } = {},
  ) => steps.push({ openAi, capMs, run });
  const addGemini = (model: string, apiKey: string | undefined) => {
    if (!apiKey) return;
    add((deadline, attempt) =>
      runGeminiModel(
        input,
        model,
        apiKey,
        deadline,
        undefined,
        validate,
        attempt,
      ),
    );
  };

  if (tokenHarbor)
    add(
      (deadline, attempt) =>
        runTokenHarborModel(input, tokenHarbor, deadline, validate, attempt),
      { capMs: TOKENHARBOR_MODERATION_TIMEOUT_MS },
    );
  if (openRouterKey)
    add((deadline, attempt) =>
      runOpenRouterModel(
        input,
        OPENROUTER_NEMOTRON_VL_MODEL,
        openRouterKey,
        deadline,
        undefined,
        validate,
        false,
        attempt,
      ),
    );
  if (isOpenAiEnabled())
    for (const model of [OPENAI_ASSISTANT_MODEL])
      add(
        (deadline, attempt) =>
          runOpenAiModel(input, model, reasoning, deadline, validate, attempt),
        { openAi: true },
      );
  addGemini(GEMINI_MODEL_FLASH, primary);
  addGemini(GEMINI_MODEL_FLASH_LITE, backup);
  addGemini(GEMINI_MODEL_HYDROGEN, primary);
  return steps;
}

/**
 * Up to two independent opinions. Two lanes take models from one ordered
 * queue, so DeepSeek and the next available model run in parallel and a failed
 * model is replaced by the next one. A safety refusal is never forgotten.
 */
async function collectModerationReviews(
  input: OpenAiInput,
  reasoning: AssistantReasoning,
  deadline: number,
  validate: AssistantOptions["validate"],
): Promise<{ reviews: ListingComplianceResult[]; blocked: boolean }> {
  const queue = moderationSteps(input, reasoning, validate);
  const secondOpinionUntil = Date.now() + SECOND_OPINION_WINDOW_MS;
  const reviews: ListingComplianceResult[] = [];
  let blocked = false;
  let openAiQuotaExhausted = false;

  const lane = async () => {
    let attempt = 0;
    for (let step = queue.shift(); step; step = queue.shift()) {
      if (openAiQuotaExhausted && step.openAi) continue;
      if (remainingTimeout(deadline) < 1_000) return;
      if (reviews.length > 0 && Date.now() >= secondOpinionUntil) return;
      try {
        const stepDeadline = queue.length
          ? attemptDeadline(deadline, step.capMs)
          : deadline;
        reviews.push(
          (await step.run(stepDeadline, ++attempt)) as ListingComplianceResult,
        );
        return;
      } catch (error) {
        blocked ||= isSafetyRefusal(error);
        if (
          step.openAi &&
          error instanceof Error &&
          error.message === "ai_quota"
        )
          openAiQuotaExhausted = true;
      }
    }
  };
  await Promise.all([lane(), lane()]);
  return { reviews, blocked };
}

function isSafetyRefusal(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message === "ai_blocked" || error.message === "gemini_blocked")
  );
}

function validateComplianceOutput(output: unknown): ListingComplianceResult {
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    throw new Error("ai_invalid_output");
  }
  const candidate = output as Record<string, unknown>;
  if (
    (candidate["verdict"] !== "ok" && candidate["verdict"] !== "suspicious") ||
    (candidate["risk_level"] !== "none" &&
      candidate["risk_level"] !== "low" &&
      candidate["risk_level"] !== "high") ||
    (candidate["verdict"] === "ok" && candidate["risk_level"] === "high") ||
    !Array.isArray(candidate["reasons"]) ||
    candidate["reasons"].length > 3 ||
    candidate["reasons"].some(
      (reason) =>
        typeof reason !== "string" ||
        reason.trim().length === 0 ||
        reason.length > 120,
    ) ||
    Object.keys(candidate).some(
      (key) => !["verdict", "risk_level", "reasons"].includes(key),
    )
  ) {
    throw new Error("ai_invalid_output");
  }
  return candidate as ListingComplianceResult;
}

// Compatibility exports for the pre-router call sites. The authoritative
// moderation path asks up to two providers in parallel; shadow mode stays off.
export async function generateListingDraftWithOpenAi(
  input: AiDraftRequest,
  reasoning: "high" | "medium" = "medium",
): Promise<AiDraftResult> {
  void reasoning;
  return generateListingDraft(input);
}

export function moderationShadowEnabled(): boolean {
  return false;
}

export async function runModerationShadowWithOpenAi(
  input: ListingComplianceInput,
) {
  void input;
  return { enabled: false as const };
}

export function __createRequesterForTest(options: {
  apiKey: string;
  quota: Quota;
  fetch: typeof fetch;
  timeoutMs?: number;
  model?: string;
  reasoning?: AssistantReasoning;
}) {
  const runtime = createRuntime(
    options.apiKey,
    options.quota,
    options.fetch,
    options.timeoutMs ?? REQUEST_TIMEOUT_MS,
    options.model ?? OPENAI_ASSISTANT_MODEL,
  );
  return (input: OpenAiInput) =>
    invoke(runtime, input, options.reasoning ?? "high");
}
