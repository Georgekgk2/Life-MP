import { afterEach, describe, expect, it, vi } from "vitest";
import {
  observeAttempt,
  observeModerationPair,
} from "../src/modules/ai-draft/observability.js";

describe("privacy-safe AI observability", () => {
  afterEach(() => vi.restoreAllMocks());

  it("records successful attempts without request data", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await expect(
      observeAttempt("assistant", "openai", "gpt-5.4", async () => "ok"),
    ).resolves.toBe("ok");
    const event = JSON.parse(String(info.mock.calls[0]?.[0]));
    expect(event).toMatchObject({
      component: "artisan_ai",
      event: "ai_attempt",
      task: "assistant",
      provider: "openai",
      model: "gpt-5.4",
      outcome: "success",
    });
    expect(event.duration_ms).toEqual(expect.any(Number));
    expect(JSON.stringify(event)).not.toMatch(
      /secret|prompt|description|user_id/i,
    );
  });

  it("normalizes failure codes and records moderation disagreement", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await expect(
      observeAttempt(
        "draft",
        "openrouter",
        "nvidia/nemotron-3-ultra-550b-a55b:free",
        async () => {
          throw new Error("sensitive raw content");
        },
      ),
    ).rejects.toThrow();
    observeModerationPair(["ok", "suspicious"]);
    expect(JSON.parse(String(info.mock.calls[0]?.[0])).error_code).toBe(
      "ai_failed",
    );
    expect(JSON.parse(String(info.mock.calls[1]?.[0])).outcome).toBe(
      "disagreement",
    );
    expect(JSON.stringify(info.mock.calls)).not.toContain(
      "sensitive raw content",
    );
  });
});
