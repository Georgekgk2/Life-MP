import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { URL, fileURLToPath } from "node:url";
import { test } from "node:test";
test("AI aggregate distinguishes missing usage, latency, fallback and disagreements without reflecting log data", () => {
  const base = {
    component: "artisan_ai",
    event: "ai_attempt",
    task: "draft",
    model: "gpt-5.4",
    outcome: "success",
    duration_ms: 42,
    private: "hidden",
  };
  const rows = [
    { ...base, total_tokens: 99 },
    {
      ...base,
      outcome: "error",
      fallback: true,
      duration_ms: 500,
      error_code: "hidden",
    },
    { ...base, event: "ai_moderation_pair", outcome: "disagreement" },
  ];
  const result = execFileSync(
    "node",
    [fileURLToPath(new URL("./ai-monitor.mjs", import.meta.url))],
    {
      input:
        rows.map((x) => JSON.stringify(x)).join("\n") +
        "\nartisan_ai garbage\n",
      encoding: "utf8",
    },
  );
  assert.ok(!result.includes("hidden"));
  const data = JSON.parse(result);
  assert.equal(data.invalid, 1);
  assert.equal(data.moderation.disagreement, 1);
  assert.deepEqual(data.attempts["draft / gpt-5.4"], {
    attempts: 2,
    errors: 1,
    fallbacks: 1,
    reported_tokens: 99,
    missing_usage: 1,
    error_codes: { other: 1 },
    p50_ms: 42,
    p95_ms: 500,
  });
});

test("preserves safe error breakdown and drops arbitrary HTTP error text", () => {
  const codes = [
    "ai_rate_limited",
    "gemini_network",
    "gemini_blocked",
    "gemini_http_429",
    "gemini_http_403 hidden",
  ];
  const input = codes
    .map((error_code) =>
      JSON.stringify({
        event: "ai_attempt",
        component: "artisan_ai",
        task: "moderation",
        model: "untrusted",
        outcome: "error",
        duration_ms: 7,
        error_code,
      }),
    )
    .join("\n");
  const output = execFileSync(
    "node",
    [fileURLToPath(new URL("./ai-monitor.mjs", import.meta.url))],
    { input, encoding: "utf8" },
  );
  assert.deepEqual(
    JSON.parse(output).attempts["moderation / other"].error_codes,
    {
      ai_rate_limited: 1,
      gemini_network: 1,
      gemini_blocked: 1,
      gemini_http_429: 1,
      other: 1,
    },
  );
});
