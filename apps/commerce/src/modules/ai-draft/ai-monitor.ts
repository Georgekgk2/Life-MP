export type AiMonitorReport = {
  attempts: Record<
    string,
    {
      attempts: number;
      errors: number;
      fallbacks: number;
      reported_tokens: number;
      missing_usage: number;
      error_codes: Record<string, number>;
      p50_ms: number;
      p95_ms: number;
    }
  >;
  moderation: { agreement: number; disagreement: number; incomplete: number };
  invalid: number;
};

const MODELS = new Set([
  "deepseek-v4.1-flash:free",
  "gpt-5.4",
  "nvidia/nemotron-3.5-super-vl:free",
  "z-ai/glm-5.3:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
  "gemini-4-hydrogen",
]);
const TASKS = new Set(["assistant", "draft", "moderation"]);
const SAFE_ERROR_CODES = new Set([
  "ai_failed",
  "ai_unavailable",
  "ai_quota",
  "ai_blocked",
  "ai_invalid_output",
  "ai_timeout",
  "gemini_timeout",
  "ai_rate_limited",
  "gemini_network",
  "gemini_blocked",
  "gemini_incomplete",
  "gemini_invalid_output",
  "gemini_invalid_json",
  "gemini_max_tokens",
  "gemini_invalid_request",
]);

type AttemptRow = {
  attempts: number;
  errors: number;
  fallbacks: number;
  reported_tokens: number;
  missing_usage: number;
  times: number[];
  error_codes: Record<string, number>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeErrorCode(value: unknown): string {
  if (typeof value !== "string") return "other";
  if (SAFE_ERROR_CODES.has(value) || /^gemini_http_[1-5]\d\d$/.test(value))
    return value;
  return "other";
}

/** Aggregate allowlisted AI telemetry without reflecting arbitrary log fields. */
export async function summarizeAiEvents(
  lines: AsyncIterable<string> | Iterable<string>,
): Promise<AiMonitorReport> {
  const moderation = { agreement: 0, disagreement: 0, incomplete: 0 };
  const groups = new Map<string, AttemptRow>();
  let invalid = 0;

  for await (const line of lines) {
    if (!line.includes("artisan_ai")) continue;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      invalid++;
      continue;
    }
    if (!isRecord(event) || event["component"] !== "artisan_ai") continue;

    if (
      event["event"] === "ai_moderation_pair" &&
      typeof event["outcome"] === "string" &&
      Object.hasOwn(moderation, event["outcome"])
    ) {
      moderation[event["outcome"] as keyof typeof moderation]++;
      continue;
    }

    const task = event["task"];
    const outcome = event["outcome"];
    const duration = event["duration_ms"];
    if (
      event["event"] !== "ai_attempt" ||
      typeof task !== "string" ||
      !TASKS.has(task) ||
      (outcome !== "success" && outcome !== "error") ||
      !Number.isSafeInteger(duration) ||
      (duration as number) < 0
    ) {
      invalid++;
      continue;
    }

    const rawModel = event["model"];
    const model =
      typeof rawModel === "string" && MODELS.has(rawModel) ? rawModel : "other";
    const key = `${task} / ${model}`;
    const row = groups.get(key) ?? {
      attempts: 0,
      errors: 0,
      fallbacks: 0,
      reported_tokens: 0,
      missing_usage: 0,
      times: [],
      error_codes: {},
    };
    row.attempts++;
    if (outcome === "error") {
      row.errors++;
      const code = safeErrorCode(event["error_code"]);
      row.error_codes[code] = (row.error_codes[code] ?? 0) + 1;
    }
    if (event["fallback"] === true) row.fallbacks++;
    const tokens = event["total_tokens"];
    if (Number.isSafeInteger(tokens) && (tokens as number) >= 0)
      row.reported_tokens += tokens as number;
    else row.missing_usage++;
    row.times.push(duration as number);
    groups.set(key, row);
  }

  const attempts: AiMonitorReport["attempts"] = {};
  for (const [key, { times, ...row }] of groups) {
    times.sort((a, b) => a - b);
    attempts[key] = {
      ...row,
      p50_ms: times[Math.ceil(times.length * 0.5) - 1]!,
      p95_ms: times[Math.ceil(times.length * 0.95) - 1]!,
    };
  }
  return { attempts, moderation, invalid };
}
