import { describe, expect, it, vi } from "vitest";

import {
  __createRequesterForTest,
  OPENAI_ASSISTANT_MODEL,
  readOpenAiConfig,
} from "../src/modules/ai-draft/provider.js";

function okResponse(output: unknown, usage = { total_tokens: 23 }) {
  return new Response(
    JSON.stringify({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(output) }],
        },
      ],
      usage,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function makeQuota(allow = true) {
  return {
    reserve: vi.fn(async () => (allow ? "2026-12-12" : null)),
    settle: vi.fn(async () => undefined),
  };
}

describe("OpenAI Responses provider", () => {
  it("requires an explicit assistant flag and API key", () => {
    expect(
      readOpenAiConfig({ OPENAI_API_KEY: "secret" }).assistantEnabled,
    ).toBe(false);
    expect(
      readOpenAiConfig({
        OPENAI_API_KEY: "secret",
        OPENAI_ASSISTANT_ENABLED: "true",
      }).assistantEnabled,
    ).toBe(true);
  });

  it("uses GPT-5.4 high, store false, strict JSON, and settles the token reservation", async () => {
    const quota = makeQuota();
    let request: RequestInit | undefined;
    const fetch = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        request = init;
        return okResponse({ reply: "Готово", suggestions: [] });
      },
    ) as typeof globalThis.fetch;
    const ask = __createRequesterForTest({ apiKey: "key", quota, fetch });

    await expect(
      ask({
        instructions: "Без вигадування фактів",
        data: { prompt: "Нотатка" },
        schema: {
          type: "object",
          properties: { reply: { type: "string" } },
          required: ["reply"],
          additionalProperties: false,
        },
      }),
    ).resolves.toEqual({ reply: "Готово", suggestions: [] });

    expect(fetch).toHaveBeenCalledOnce();
    expect(quota.reserve).toHaveBeenCalledOnce();
    expect(quota.reserve).toHaveBeenCalledWith(
      Buffer.byteLength(
        JSON.stringify({
          instructions: "Без вигадування фактів",
          data: { prompt: "Нотатка" },
          schema: {
            type: "object",
            properties: { reply: { type: "string" } },
            required: ["reply"],
            additionalProperties: false,
          },
        }),
        "utf8",
      ) +
        1_024 +
        4_096,
    );
    expect(quota.settle).toHaveBeenCalledWith(
      "2026-12-12",
      expect.any(Number),
      23,
    );
    const body = JSON.parse(String(request?.body)) as Record<string, unknown>;
    expect(body["model"]).toBe(OPENAI_ASSISTANT_MODEL);
    expect(body["store"]).toBe(false);
    expect(body["reasoning"]).toEqual({ effort: "high" });
    expect(body["text"]).toMatchObject({
      format: { type: "json_schema", strict: true },
    });
    expect((request?.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer key",
    );
  });

  it("fails before sending a request when the shared daily budget is exhausted", async () => {
    const quota = makeQuota(false);
    const fetch = vi.fn() as typeof globalThis.fetch;
    const ask = __createRequesterForTest({ apiKey: "key", quota, fetch });

    await expect(
      ask({ instructions: "help", data: { question: "Hi" }, schema: {} }),
    ).rejects.toThrow("ai_quota");
    expect(fetch).not.toHaveBeenCalled();
    expect(quota.settle).not.toHaveBeenCalled();
  });

  it.each([429, 503])(
    "releases the reservation after an unbilled HTTP %i response",
    async (status) => {
      const quota = makeQuota();
      const fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error:
                status === 429
                  ? { code: "insufficient_quota" }
                  : { message: "temporary" },
            }),
            { status },
          ),
      ) as typeof globalThis.fetch;
      const ask = __createRequesterForTest({ apiKey: "key", quota, fetch });

      await expect(
        ask({ instructions: "help", data: {}, schema: {} }),
      ).rejects.toThrow(status === 429 ? "ai_quota" : "ai_unavailable");
      expect(quota.settle).toHaveBeenCalledWith(
        "2026-12-12",
        expect.any(Number),
        0,
      );
    },
  );

  it("distinguishes a retryable model rate limit from exhausted quota", async () => {
    const quota = makeQuota();
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { code: "rate_limit_exceeded" } }),
          { status: 429 },
        ),
    ) as typeof globalThis.fetch;
    const ask = __createRequesterForTest({ apiKey: "key", quota, fetch });

    await expect(
      ask({ instructions: "help", data: {}, schema: {} }),
    ).rejects.toThrow("ai_rate_limited");
    expect(quota.settle).toHaveBeenCalledWith(
      "2026-12-12",
      expect.any(Number),
      0,
    );
  });

  it("returns an OpenAI safety refusal as blocked for independent routing", async () => {
    const quota = makeQuota();
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            status: "completed",
            output: [
              {
                type: "message",
                content: [{ type: "refusal", refusal: "safety refusal" }],
              },
            ],
            usage: { total_tokens: 7 },
          }),
          { status: 200 },
        ),
    ) as typeof globalThis.fetch;
    const ask = __createRequesterForTest({ apiKey: "key", quota, fetch });

    await expect(
      ask({ instructions: "help", data: {}, schema: {} }),
    ).rejects.toThrow("ai_blocked");
    expect(fetch).toHaveBeenCalledOnce();
    expect(quota.settle).toHaveBeenCalledWith(
      "2026-12-12",
      expect.any(Number),
      7,
    );
  });

  it("sends image drafts to OpenAI without applying the text-only size cap", async () => {
    const quota = makeQuota();
    let request: RequestInit | undefined;
    const fetch = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        request = init;
        return okResponse({ ok: true });
      },
    ) as typeof globalThis.fetch;
    const ask = __createRequesterForTest({ apiKey: "key", quota, fetch });
    const image = Buffer.alloc(100_000, 7).toString("base64");

    await ask({
      instructions: "Describe this image",
      data: { note: "Craft item" },
      schema: { type: "object", properties: { ok: { type: "boolean" } } },
      photos: [{ mimeType: "image/webp", base64: image }],
    });

    const body = JSON.parse(String(request?.body)) as {
      input: { content: { type: string; image_url?: string }[] }[];
    };
    expect(
      body.input[0]?.content.some((part) => part.type === "input_image"),
    ).toBe(true);
    expect(body.input[0]?.content[1]?.image_url).toContain(
      "data:image/webp;base64,",
    );
    expect(quota.reserve).toHaveBeenCalledWith(
      Buffer.byteLength(
        JSON.stringify({
          instructions: "Describe this image",
          data: { note: "Craft item" },
          schema: { type: "object", properties: { ok: { type: "boolean" } } },
        }),
        "utf8",
      ) +
        1_024 +
        4_096 +
        20_000,
    );
  });

  it("maps an aborted request without exposing upstream error details", async () => {
    const quota = makeQuota();
    const fetch = vi.fn(async () => {
      throw new Error("sensitive upstream payload");
    }) as typeof globalThis.fetch;
    const ask = __createRequesterForTest({
      apiKey: "key",
      quota,
      fetch,
      timeoutMs: 1,
    });

    await expect(
      ask({ instructions: "help", data: {}, schema: {} }),
    ).rejects.not.toThrow("sensitive");
    expect(quota.settle).not.toHaveBeenCalled();
  });
});
