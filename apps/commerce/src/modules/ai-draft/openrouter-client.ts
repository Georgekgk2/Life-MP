export const OPENROUTER_CHAT_URL =
  "https://openrouter.ai/api/v1/chat/completions";
export const TOKENHARBOR_CHAT_URL =
  "https://tokenharbor.ai/v1/chat/completions";

type OpenRouterInput = {
  /** OpenAI-compatible endpoint; OpenRouter unless stated otherwise. */
  endpoint?: typeof OPENROUTER_CHAT_URL | typeof TOKENHARBOR_CHAT_URL;
  maxTokens?: number;
  instructions: string;
  data: unknown;
  schema: Record<string, unknown>;
  photos?: { mimeType: string; base64: string }[];
  model: string;
  apiKey: string;
  timeoutMs: number;
  validate: (output: unknown) => unknown;
  schemaSupported?: boolean;
  onUsage?: (usage: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  }) => void;
};

/**
 * Free models whose only endpoint keeps prompts, accepted by the owner
 * (2026-12-17). With "deny" OpenRouter finds no endpoint and answers 404.
 * Every other OpenRouter model is called with data collection denied.
 */
const DATA_COLLECTION_ACCEPTED = new Set([
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
]);

const MAX_REQUEST_BYTES = 12_000_000;
// Token Harbor rejects free-account requests above 4 MB.
const TOKENHARBOR_MAX_REQUEST_BYTES = 4_000_000;

export async function generateOpenRouterStructured({
  endpoint = OPENROUTER_CHAT_URL,
  maxTokens = 4096,
  instructions,
  data,
  schema,
  photos = [],
  model,
  apiKey,
  timeoutMs,
  validate,
  schemaSupported = true,
  onUsage,
}: OpenRouterInput): Promise<unknown> {
  if (!apiKey || timeoutMs < 1_000) throw new Error("ai_unavailable");
  const system = schemaSupported
    ? instructions
    : `${instructions}\nReturn only one JSON object conforming exactly to this JSON Schema:\n${JSON.stringify(schema)}`;
  const content: Record<string, unknown>[] = [
    { type: "text", text: JSON.stringify(data) },
    ...photos.map(({ mimeType, base64 }) => ({
      type: "image_url",
      image_url: { url: `data:${mimeType};base64,${base64}` },
    })),
  ];
  const body = JSON.stringify({
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content },
    ],
    max_tokens: maxTokens,
    temperature: 0.2,
    // `provider` routing is an OpenRouter-only field.
    ...(endpoint !== OPENROUTER_CHAT_URL || DATA_COLLECTION_ACCEPTED.has(model)
      ? {}
      : { provider: { data_collection: "deny" } }),
    ...(schemaSupported
      ? {
          response_format: {
            type: "json_schema",
            json_schema: { name: "life_result", strict: true, schema },
          },
        }
      : {}),
  });
  const maxBytes =
    endpoint === TOKENHARBOR_CHAT_URL
      ? TOKENHARBOR_MAX_REQUEST_BYTES
      : MAX_REQUEST_BYTES;
  if (Buffer.byteLength(body) > maxBytes) throw new Error("ai_unavailable");
  let response: Response;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    response = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body,
    });
  } catch (error) {
    // eslint-disable-next-line preserve-caught-error -- Upstream errors may contain sensitive fields.
    throw new Error(
      signal.aborted ||
        (error instanceof Error && error.name === "TimeoutError")
        ? "ai_timeout"
        : "ai_unavailable",
    );
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    // eslint-disable-next-line preserve-caught-error -- Upstream errors may contain sensitive fields.
    throw new Error(
      signal.aborted ||
        (error instanceof Error && error.name === "TimeoutError")
        ? "ai_timeout"
        : "ai_failed",
    );
  }
  const record = payload as {
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
    choices?: {
      finish_reason?: string;
      message?: { content?: unknown; refusal?: unknown };
    }[];
  } | null;
  if (record?.usage)
    onUsage?.({
      input_tokens: record.usage.prompt_tokens,
      output_tokens: record.usage.completion_tokens,
      total_tokens: record.usage.total_tokens,
    });
  if (!response.ok) {
    const error =
      payload && typeof payload === "object"
        ? (payload as { error?: { code?: unknown } }).error
        : undefined;
    const reason = String(error?.code ?? "");
    const errorDetails = JSON.stringify(error ?? payload);
    const numericCode =
      typeof error?.code === "number" ||
      (typeof error?.code === "string" && /^\d{3,4}$/.test(error.code));
    const moderationMetadata =
      /safety|moderation|content[\s_-]?filter|policy[\s_-]?violation|blocked by/i.test(
        errorDetails,
      );
    if (
      /safety|moderation|content_filter/i.test(reason) ||
      (moderationMetadata && (numericCode || response.status >= 400))
    )
      throw new Error("ai_blocked");
    if (
      response.status === 429 &&
      /quota|credits|billing|limit/i.test(JSON.stringify(payload))
    )
      throw new Error("ai_quota");
    if (response.status >= 500 || response.status === 429)
      throw new Error("ai_unavailable");
    throw new Error("ai_failed");
  }
  const choice = record?.choices?.[0];
  if (choice?.message?.refusal) throw new Error("ai_blocked");
  if (choice?.finish_reason === "content_filter") throw new Error("ai_blocked");
  if (
    choice?.finish_reason !== "stop" ||
    typeof choice.message?.content !== "string"
  )
    throw new Error("ai_failed");
  try {
    const output = JSON.parse(choice.message.content) as unknown;
    return validate(output);
  } catch {
    throw new Error("ai_invalid_output");
  }
}
