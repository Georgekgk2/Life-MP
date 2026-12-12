import { Pool } from "pg";
import {
  LISTING_DRAFT_SYSTEM_PROMPT,
  LISTING_COMPLIANCE_SYSTEM_PROMPT,
  listingComplianceResponseProperties,
  listingDraftResponseProperties,
  validateListingDraft,
  type AiDraftRequest,
  type AiDraftResult,
} from "./gemini-client.js";
import { redactContacts } from "./assistant-contract.js";

export const OPENAI_ASSISTANT_MODEL = "gpt-5.4";
const DAILY_TOKEN_LIMIT = 800_000;
const MAX_DAILY_TOKEN_LIMIT = 800_000;
const MAX_OUTPUT_TOKENS = 4_096;
const MAX_REQUEST_JSON_BYTES = 100_000;
const REQUEST_TIMEOUT_MS = 90_000;
let sharedPool: Pool | null = null;

type OpenAiInput = {
  instructions: string;
  data: unknown;
  schema: Record<string, unknown>;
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
};

export function readOpenAiConfig(env: NodeJS.ProcessEnv = process.env) {
  const apiKey = env["OPENAI_API_KEY"]?.trim();
  const assistantEnabled = env["OPENAI_ASSISTANT_ENABLED"] === "true";
  const rawMode = env["OPENAI_DRAFT_REASONING"]?.trim();
  const draftReasoning: "high" | "medium" =
    rawMode === "medium" ? "medium" : "high";
  return {
    apiKey: apiKey || null,
    assistantEnabled: Boolean(apiKey && assistantEnabled),
    draftEnabled: Boolean(apiKey && env["AI_DRAFT_PROVIDER"] === "openai"),
    draftReasoning,
  };
}

export function assistantEnabled(): boolean {
  return readOpenAiConfig().assistantEnabled;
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
  reasoning: "high" | "medium",
): string {
  const body = JSON.stringify({
    model: runtime.model,
    store: false,
    instructions: input.instructions,
    input: JSON.stringify(input.data),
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
  if (Buffer.byteLength(body, "utf8") > MAX_REQUEST_JSON_BYTES) {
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
  reasoning: "high" | "medium" = "high",
): Promise<unknown> {
  let body: string;
  try {
    body = createRequestBody(runtime, input, reasoning);
  } catch {
    throw new Error("ai_unavailable");
  }
  // The serialized UTF-8 request size bounds input tokens; reserve the full output cap.
  const reservation =
    Buffer.byteLength(body, "utf8") + 1_024 + runtime.maxOutputTokens;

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
  const totalTokens =
    typeof usage?.total_tokens === "number"
      ? usage.total_tokens
      : (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0);
  if (Number.isSafeInteger(totalTokens) && totalTokens > 0) {
    await runtime.quota.settle(reservationDay, reservation, totalTokens);
  }

  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    if (response.status === 429) throw new Error("ai_quota");
    if (response.status >= 500) throw new Error("ai_unavailable");
    throw new Error("ai_failed");
  }

  const responseRecord =
    payload && typeof payload === "object"
      ? (payload as { status?: unknown; incomplete_details?: unknown })
      : null;
  if (
    responseRecord?.status !== "completed" ||
    responseRecord.incomplete_details
  ) {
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

function createRequester(runtime: Runtime) {
  return (input: OpenAiInput) => invoke(runtime, input);
}

let defaultRequester: ((input: OpenAiInput) => Promise<unknown>) | null = null;

export async function requestAssistant(input: OpenAiInput): Promise<unknown> {
  const config = readOpenAiConfig();
  if (!config.assistantEnabled || !config.apiKey) {
    throw new Error("ai_unavailable");
  }
  if (!defaultRequester) {
    const quota = databaseQuota();
    if (!quota) throw new Error("ai_unavailable");
    defaultRequester = createRequester(
      createRuntime(
        config.apiKey,
        quota,
        fetch,
        REQUEST_TIMEOUT_MS,
        OPENAI_ASSISTANT_MODEL,
      ),
    );
  }
  return defaultRequester(input);
}

export async function generateListingDraftWithOpenAi(
  input: AiDraftRequest,
  reasoning: "high" | "medium" = "high",
): Promise<AiDraftResult> {
  const config = readOpenAiConfig();
  if (!config.draftEnabled || !config.apiKey) throw new Error("ai_unavailable");
  const quota = databaseQuota();
  if (!quota) throw new Error("ai_unavailable");
  const raw = await invoke(
    createRuntime(config.apiKey, quota, fetch, 80_000, OPENAI_ASSISTANT_MODEL),
    {
      instructions: LISTING_DRAFT_SYSTEM_PROMPT,
      data: input,
      schema: openAiDraftSchema(),
    },
    reasoning,
  );
  return validateListingDraft(raw, input, "ai_failed");
}

export function moderationShadowEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    env["OPENAI_MODERATION_SHADOW_ENABLED"] === "true" &&
    Boolean(env["OPENAI_API_KEY"]?.trim())
  );
}

export async function runModerationShadowWithOpenAi(input: {
  title: string;
  description: string;
  category_slug: string | null;
  listing_type: string;
  price_variants?: { label: string; description?: string }[];
}): Promise<{
  enabled: boolean;
  durationMs?: number;
  verdict?: "ok" | "suspicious";
  riskLevel?: "none" | "low" | "high";
  errorCode?: string;
}> {
  if (!moderationShadowEnabled()) return { enabled: false };
  const config = readOpenAiConfig();
  const quota = databaseQuota();
  if (!config.apiKey || !quota) {
    return { enabled: true, errorCode: "ai_unavailable" };
  }
  const startedAt = Date.now();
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
  try {
    const output = await invoke(
      createRuntime(
        config.apiKey,
        quota,
        fetch,
        REQUEST_TIMEOUT_MS,
        OPENAI_ASSISTANT_MODEL,
        1_024,
      ),
      {
        instructions: LISTING_COMPLIANCE_SYSTEM_PROMPT,
        data: safeInput,
        schema: openAiSchema({
          type: "OBJECT",
          properties: listingComplianceResponseProperties,
          required: Object.keys(listingComplianceResponseProperties),
        }),
      },
      "medium",
    );
    if (!output || typeof output !== "object") {
      return {
        enabled: true,
        durationMs: Date.now() - startedAt,
        errorCode: "ai_failed",
      };
    }
    const candidate = output as Record<string, unknown>;
    const verdict = candidate["verdict"];
    const riskLevel = candidate["risk_level"];
    if (
      (verdict !== "ok" && verdict !== "suspicious") ||
      (riskLevel !== "none" && riskLevel !== "low" && riskLevel !== "high") ||
      (verdict === "ok" && riskLevel === "high") ||
      !Array.isArray(candidate["reasons"]) ||
      candidate["reasons"].length > 3 ||
      candidate["reasons"].some(
        (reason) => typeof reason !== "string" || reason.length > 120,
      )
    ) {
      return {
        enabled: true,
        durationMs: Date.now() - startedAt,
        errorCode: "ai_failed",
      };
    }
    return {
      enabled: true,
      durationMs: Date.now() - startedAt,
      verdict,
      riskLevel,
    };
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    return {
      enabled: true,
      durationMs: Date.now() - startedAt,
      errorCode: /^ai_(?:quota|timeout|unavailable|failed)$/.test(code)
        ? code
        : "ai_failed",
    };
  }
}

export function __createRequesterForTest(options: {
  apiKey: string;
  quota: Quota;
  fetch: typeof fetch;
  timeoutMs?: number;
  model?: string;
  reasoning?: "high" | "medium";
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
