import console from "node:console";
// Read bounded windows of commerce logs via stdin. Never copy arbitrary log fields.
import { createInterface } from "node:readline";
import { stdin } from "node:process";
const models = new Set([
  "gpt-5.4",
  "gpt-6-luna",
  "meta/muse-ember-1.1:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
  "gemini-4-hydrogen",
]);
const tasks = new Set(["assistant", "draft", "moderation"]);
const moderation = { agreement: 0, disagreement: 0, incomplete: 0 };
const groups = new Map();
let invalid = 0;
for await (const line of createInterface({ input: stdin })) {
  if (!line.includes("artisan_ai")) continue;
  let e;
  try {
    e = JSON.parse(line);
  } catch {
    invalid++;
    continue;
  }
  if (e?.component !== "artisan_ai") continue;
  if (
    e.event === "ai_moderation_pair" &&
    typeof e.outcome === "string" &&
    Object.hasOwn(moderation, e.outcome)
  ) {
    moderation[e.outcome]++;
    continue;
  }
  if (
    e.event !== "ai_attempt" ||
    !tasks.has(e.task) ||
    !["success", "error"].includes(e.outcome) ||
    !Number.isSafeInteger(e.duration_ms) ||
    e.duration_ms < 0
  ) {
    invalid++;
    continue;
  }
  const key = [e.task, models.has(e.model) ? e.model : "other"].join(" / ");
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
  if (e.outcome === "error") {
    row.errors++;
    const code =
      [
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
      ].includes(e.error_code) ||
      (typeof e.error_code === "string" &&
        /^gemini_http_[1-5]\d\d$/.test(e.error_code))
        ? e.error_code
        : "other";
    row.error_codes[code] = (row.error_codes[code] ?? 0) + 1;
  }
  if (e.fallback === true) row.fallbacks++;
  if (Number.isSafeInteger(e.total_tokens) && e.total_tokens >= 0)
    row.reported_tokens += e.total_tokens;
  else row.missing_usage++;
  row.times.push(e.duration_ms);
  groups.set(key, row);
}
const attempts = {};
for (const [key, { times, ...row }] of groups) {
  times.sort((a, b) => a - b);
  attempts[key] = {
    ...row,
    p50_ms: times[Math.ceil(times.length * 0.5) - 1],
    p95_ms: times[Math.ceil(times.length * 0.95) - 1],
  };
}
console.log(JSON.stringify({ attempts, moderation, invalid }, null, 2));
