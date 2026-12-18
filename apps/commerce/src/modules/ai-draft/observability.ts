export type AiProvider = "openai" | "openrouter" | "google" | "tokenharbor";

type AttemptEvent = {
  event: "ai_attempt";
  task: "assistant" | "draft" | "moderation";
  provider: AiProvider;
  model: string;
  attempt: number;
  fallback: boolean;
  duration_ms: number;
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  outcome: "success" | "error";
  error_code?: string;
};

type ModerationEvent = {
  event: "ai_moderation_pair";
  outcome: "agreement" | "disagreement" | "incomplete";
  verdicts: Array<"ok" | "suspicious" | "unavailable">;
};

function emit(event: AttemptEvent | ModerationEvent): void {
  try {
    console.info(JSON.stringify({ component: "artisan_ai", ...event }));
  } catch {
    // Observability must never affect an AI request.
  }
}

function safeUsage(
  usage:
    | { input_tokens?: number; output_tokens?: number; total_tokens?: number }
    | undefined,
): Pick<AttemptEvent, "input_tokens" | "output_tokens" | "total_tokens"> {
  if (!usage) return {};
  const result: Pick<
    AttemptEvent,
    "input_tokens" | "output_tokens" | "total_tokens"
  > = {};
  for (const key of [
    "input_tokens",
    "output_tokens",
    "total_tokens",
  ] as const) {
    const value = usage[key];
    if (Number.isSafeInteger(value) && (value as number) >= 0)
      result[key] = value;
  }
  return result;
}

export async function observeAttempt<T>(
  task: AttemptEvent["task"],
  provider: AiProvider,
  model: string,
  run: () => Promise<T>,
  metadata: {
    attempt?: number;
    fallback?: boolean;
    usage?: () =>
      | { input_tokens?: number; output_tokens?: number; total_tokens?: number }
      | undefined;
  } = {},
): Promise<T> {
  const started = Date.now();
  try {
    const value = await run();
    emit({
      event: "ai_attempt",
      task,
      provider,
      model: safeModel(model),
      attempt: metadata.attempt ?? 1,
      fallback: metadata.fallback ?? false,
      duration_ms: Math.max(0, Date.now() - started),
      outcome: "success",
      ...safeUsage(metadata.usage?.()),
    });
    return value;
  } catch (error) {
    const message = error instanceof Error ? error.message : "ai_failed";
    const safeErrors = new Set([
      "ai_unavailable",
      "ai_timeout",
      "ai_failed",
      "ai_invalid_output",
      "ai_blocked",
      "ai_quota",
      "ai_rate_limited",
      "gemini_timeout",
      "gemini_network",
      "gemini_blocked",
    ]);
    const errorCode =
      safeErrors.has(message) || /^gemini_http_[1-5]\d\d$/.test(message)
        ? message
        : "ai_failed";
    emit({
      event: "ai_attempt",
      task,
      provider,
      model: safeModel(model),
      attempt: metadata.attempt ?? 1,
      fallback: metadata.fallback ?? false,
      duration_ms: Math.max(0, Date.now() - started),
      outcome: "error",
      error_code: errorCode,
      ...safeUsage(metadata.usage?.()),
    });
    throw error;
  }
}

function safeModel(model: string): string {
  if (
    [
      "deepseek-v4.1-flash:free",
      "gpt-5.4",
      "nvidia/nemotron-3.5-super-vl:free",
      "z-ai/glm-5.3:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
      "gemini-flash-latest",
      "gemini-flash-lite-latest",
      "gemini-4-hydrogen",
    ].includes(model)
  )
    return model;
  return "other";
}

export function observeModerationPair(
  verdicts: Array<"ok" | "suspicious" | "unavailable">,
): void {
  const outcome =
    verdicts.length < 2
      ? "incomplete"
      : verdicts[0] === verdicts[1]
        ? "agreement"
        : "disagreement";
  emit({ event: "ai_moderation_pair", outcome, verdicts });
}
