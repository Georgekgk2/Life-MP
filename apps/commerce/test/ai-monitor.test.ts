import { describe, expect, it } from "vitest";
import { summarizeAiEvents } from "../src/modules/ai-draft/ai-monitor.js";

describe("AI telemetry aggregation", () => {
  it("counts allowlisted attempts and moderation without reflecting log data", async () => {
    const base = {
      component: "artisan_ai",
      event: "ai_attempt",
      task: "draft",
      model: "gpt-5.4",
      outcome: "success",
      duration_ms: 42,
      private: "hidden prompt",
    };
    const rows = [
      { ...base, total_tokens: 99 },
      {
        ...base,
        outcome: "error",
        fallback: true,
        duration_ms: 500,
        error_code: "hidden prompt",
      },
      { ...base, event: "ai_moderation_pair", outcome: "disagreement" },
    ];
    const result = await summarizeAiEvents([
      ...rows.map((row) => JSON.stringify(row)),
      "artisan_ai garbage",
    ]);

    expect(JSON.stringify(result)).not.toContain("hidden prompt");
    expect(result.invalid).toBe(1);
    expect(result.moderation.disagreement).toBe(1);
    expect(result.attempts["draft / gpt-5.4"]).toEqual({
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

  it("preserves known safe errors and ignores arbitrary HTTP error text", async () => {
    const codes = [
      "ai_rate_limited",
      "gemini_network",
      "gemini_blocked",
      "gemini_http_429",
      "gemini_http_403 hidden",
    ];
    async function* events() {
      for (const error_code of codes) {
        yield JSON.stringify({
          component: "artisan_ai",
          event: "ai_attempt",
          task: "moderation",
          model: "untrusted",
          outcome: "error",
          duration_ms: 7,
          error_code,
        });
      }
    }
    const result = await summarizeAiEvents(events());
    expect(result.attempts["moderation / other"]?.error_codes).toEqual({
      ai_rate_limited: 1,
      gemini_network: 1,
      gemini_blocked: 1,
      gemini_http_429: 1,
      other: 1,
    });
  });
});
