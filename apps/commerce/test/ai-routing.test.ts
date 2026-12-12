import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GEMINI_MODEL_HYDROGEN,
  GEMINI_MODEL_FLASH,
  GEMINI_MODEL_FLASH_LITE,
} from "../src/modules/ai-draft/gemini-client.js";
import {
  OPENAI_ASSISTANT_MODEL,
  checkListingCompliance,
  requestAssistant,
} from "../src/modules/ai-draft/provider.js";

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));

vi.mock("pg", () => ({
  Pool: class {
    on = vi.fn();
    query = queryMock;
  },
}));

function geminiResponse(output: unknown, finishReason = "STOP") {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          finishReason,
          content: { parts: [{ text: JSON.stringify(output) }] },
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

afterEach(() => {
  queryMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("unified AI fallback routing", () => {
  it("uses Hydrogen before Flash and rotates the credential before a weaker model", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-test-key");
    const calls: { url: string; key: string }[] = [];
    const fetch = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: String(url),
          key:
            (init?.headers as Record<string, string>)["x-goog-api-key"] ?? "",
        });
        if (calls.length === 1) {
          return new Response("{}", { status: 503 });
        }
        return geminiResponse({ reply: "Готово" });
      },
    );
    vi.stubGlobal("fetch", fetch);

    await expect(
      requestAssistant(
        {
          instructions: "Answer briefly",
          data: { question: "Hi" },
          schema: {
            type: "object",
            properties: { reply: { type: "string" } },
            required: ["reply"],
          },
        },
        { timeoutMs: 5_000 },
      ),
    ).resolves.toEqual({ reply: "Готово" });

    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toContain(GEMINI_MODEL_HYDROGEN);
    expect(calls[0]?.key).toBe("primary-test-key");
    expect(calls[1]?.url).toContain(GEMINI_MODEL_HYDROGEN);
    expect(calls[1]?.key).toBe("backup-test-key");
    expect(GEMINI_MODEL_FLASH).not.toBe(GEMINI_MODEL_HYDROGEN);
  });

  it("retries semantic validation on the next provider attempt", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(geminiResponse({ reply: "needs-revision" }))
      .mockResolvedValueOnce(geminiResponse({ reply: "accepted" }));
    vi.stubGlobal("fetch", fetch);

    await expect(
      requestAssistant(
        {
          instructions: "Answer briefly",
          data: { question: "Hi" },
          schema: {
            type: "object",
            properties: { reply: { type: "string" } },
            required: ["reply"],
          },
        },
        {
          timeoutMs: 5_000,
          validate(output) {
            const reply = (output as { reply?: string }).reply;
            if (reply !== "accepted")
              throw new Error("invalid semantic result");
            return output;
          },
        },
      ),
    ).resolves.toEqual({ reply: "accepted" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("treats Gemini safety blocks as terminal and does not try another model", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-test-key");
    const fetch = vi.fn(async () => geminiResponse({}, "SAFETY"));
    vi.stubGlobal("fetch", fetch);

    await expect(
      requestAssistant(
        { instructions: "Check", data: {}, schema: {} },
        { timeoutMs: 5_000 },
      ),
    ).rejects.toThrow("gemini_blocked");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("tries the complete five-model fallback chain in order", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("DATABASE_URL", "postgresql://unit-test.invalid/life");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "");
    queryMock.mockImplementation(async (sql: string) =>
      String(sql).includes("INSERT")
        ? { rows: [{ day_utc: "2026-12-12" }] }
        : { rows: [] },
    );
    const models: string[] = [];
    const fetch = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        let model: string;
        if (String(url).includes("api.openai.com")) {
          model = String(
            (JSON.parse(String(init?.body)) as { model?: unknown }).model,
          );
        } else {
          model = String(url).split("/models/")[1]?.split(":")[0] ?? "";
        }
        models.push(model);
        if (models.length < 5) return new Response("{}", { status: 503 });
        return geminiResponse({ reply: "Готово" });
      },
    );
    vi.stubGlobal("fetch", fetch);

    await expect(
      requestAssistant(
        {
          instructions: "Answer briefly",
          data: { question: "Hi" },
          schema: {
            type: "object",
            properties: { reply: { type: "string" } },
            required: ["reply"],
          },
        },
        { timeoutMs: 20_000 },
      ),
    ).resolves.toEqual({ reply: "Готово" });

    expect(models).toEqual([
      OPENAI_ASSISTANT_MODEL,
      "gpt-6-luna",
      GEMINI_MODEL_HYDROGEN,
      GEMINI_MODEL_FLASH,
      GEMINI_MODEL_FLASH_LITE,
    ]);
    expect(queryMock).toHaveBeenCalledTimes(4);
  });

  it("stops at a valid GPT-5.4 suspicious moderation verdict", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("DATABASE_URL", "postgresql://unit-test.invalid/life");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "");
    queryMock.mockImplementation(async (sql: string) =>
      String(sql).includes("INSERT")
        ? { rows: [{ day_utc: "2026-12-12" }] }
        : { rows: [] },
    );
    const fetch = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { model?: string };
        expect(body.model).toBe(OPENAI_ASSISTANT_MODEL);
        return new Response(
          JSON.stringify({
            status: "completed",
            output: [
              {
                type: "message",
                content: [
                  {
                    type: "output_text",
                    text: JSON.stringify({
                      verdict: "suspicious",
                      risk_level: "high",
                      reasons: ["Потрібна перевірка тверджень."],
                    }),
                  },
                ],
              },
            ],
            usage: { total_tokens: 41 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    );
    vi.stubGlobal("fetch", fetch);

    await expect(
      checkListingCompliance(
        {
          title: "Опис послуги",
          description: "Перевірити формулювання.",
          category_slug: null,
          listing_type: "service",
        },
        { timeoutMs: 20_000 },
      ),
    ).resolves.toEqual({
      verdict: "suspicious",
      risk_level: "high",
      reasons: ["Потрібна перевірка тверджень."],
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(queryMock).toHaveBeenCalledTimes(2);
  });

  it("does not start another provider attempt when the overall deadline is too short", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(
      requestAssistant(
        { instructions: "Answer", data: {}, schema: {} },
        { timeoutMs: 999 },
      ),
    ).rejects.toThrow("ai_unavailable");
    expect(fetch).not.toHaveBeenCalled();
  });
});
