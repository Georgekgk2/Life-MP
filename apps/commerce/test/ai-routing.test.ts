import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GEMINI_MODEL_HYDROGEN,
  GEMINI_MODEL_FLASH,
  GEMINI_MODEL_FLASH_LITE,
} from "../src/modules/ai-draft/gemini-client.js";
import {
  OPENAI_ASSISTANT_MODEL,
  checkListingCompliance,
  generateListingDraft,
  requestAssistant,
} from "../src/modules/ai-draft/provider.js";

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));

vi.mock("pg", () => ({
  Pool: class {
    on = vi.fn();
    query = queryMock;
  },
}));

const okCompliance = {
  verdict: "ok",
  risk_level: "none",
  reasons: [],
};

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

function openAiResponse(output: unknown) {
  return new Response(
    JSON.stringify({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(output) }],
        },
      ],
      usage: { total_tokens: 41 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function complianceInput() {
  return {
    title: "Опис послуги",
    description: "Перевірити формулювання.",
    category_slug: null,
    listing_type: "service" as const,
  };
}

function enableQuota() {
  vi.stubEnv("DATABASE_URL", "postgresql://unit-test.invalid/life");
  queryMock.mockImplementation(async (sql: string) =>
    String(sql).includes("INSERT")
      ? { rows: [{ day_utc: "2026-12-12" }] }
      : { rows: [] },
  );
}

afterEach(() => {
  queryMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("unified AI fallback routing", () => {
  it("uses the requested model and key order, including separate Gemini credentials", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("DATABASE_URL", "postgresql://unit-test.invalid/life");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-test-key");
    enableQuota();
    const calls: { model: string; key: string }[] = [];
    const fetch = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes("api.openai.com")) {
          const model = String(
            (JSON.parse(String(init?.body)) as { model?: unknown }).model,
          );
          calls.push({ model, key: "openai-test-key" });
          return new Response("{}", { status: 503 });
        }
        const model = String(url).split("/models/")[1]?.split(":")[0] ?? "";
        const key =
          (init?.headers as Record<string, string>)["x-goog-api-key"] ?? "";
        calls.push({ model, key });
        if (calls.length < 5) return new Response("{}", { status: 503 });
        return geminiResponse({ reply: "Готово" });
      },
    );
    vi.stubGlobal("fetch", fetch);

    await expect(
      requestAssistant(
        { instructions: "Answer", data: {}, schema: {} },
        { timeoutMs: 20_000 },
      ),
    ).resolves.toEqual({ reply: "Готово" });

    expect(calls).toEqual([
      { model: OPENAI_ASSISTANT_MODEL, key: "openai-test-key" },
      { model: GEMINI_MODEL_FLASH, key: "primary-test-key" },
      { model: "gpt-6-luna", key: "openai-test-key" },
      { model: GEMINI_MODEL_FLASH_LITE, key: "backup-test-key" },
      { model: GEMINI_MODEL_HYDROGEN, key: "primary-test-key" },
    ]);
  });

  it("skips a missing primary Gemini credential and never uses the backup for primary models", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-only-key");
    const calls: { model: string; key: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const model = String(url).split("/models/")[1]?.split(":")[0] ?? "";
        const key =
          (init?.headers as Record<string, string>)["x-goog-api-key"] ?? "";
        calls.push({ model, key });
        return geminiResponse({ reply: "Готово" });
      }),
    );
    await expect(
      requestAssistant({ instructions: "Answer", data: {}, schema: {} }),
    ).resolves.toEqual({ reply: "Готово" });
    expect(calls).toEqual([
      { model: GEMINI_MODEL_FLASH_LITE, key: "backup-only-key" },
    ]);
  });

  it("retries semantic validation on the next configured provider", async () => {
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
        { instructions: "Answer", data: {}, schema: {} },
        {
          timeoutMs: 5_000,
          validate(output) {
            if ((output as { reply?: string }).reply !== "accepted")
              throw new Error("invalid semantic result");
            return output;
          },
        },
      ),
    ).resolves.toEqual({ reply: "accepted" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("starts independent OpenAI and Google moderation checks in parallel", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-test-key");
    enableQuota();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let started = 0;
    let bothStarted!: () => void;
    const both = new Promise<void>((resolve) => (bothStarted = resolve));
    const fetch = vi.fn(async (url: string | URL | Request) => {
      started += 1;
      if (started === 2) bothStarted();
      await gate;
      if (String(url).includes("api.openai.com"))
        return openAiResponse(okCompliance);
      return geminiResponse(okCompliance);
    });
    vi.stubGlobal("fetch", fetch);

    const moderation = checkListingCompliance(complianceInput(), {
      timeoutMs: 5_000,
    });
    await both;
    expect(fetch).toHaveBeenCalledTimes(2);
    release();
    await expect(moderation).resolves.toEqual(okCompliance);
  });

  it("requires both providers to agree on approval", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    enableQuota();
    const suspicious = {
      verdict: "suspicious",
      risk_level: "high",
      reasons: ["Потрібно перевірити твердження."],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) =>
        String(url).includes("api.openai.com")
          ? openAiResponse(suspicious)
          : geminiResponse(okCompliance),
      ),
    );
    await expect(checkListingCompliance(complianceInput())).resolves.toEqual({
      verdict: "suspicious",
      risk_level: "high",
      reasons: ["Потрібно перевірити твердження."],
    });
  });

  it("preserves a shared ok verdict with low risk", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    enableQuota();
    const lowRisk = {
      verdict: "ok",
      risk_level: "low",
      reasons: ["Незначна редакторська примітка."],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) =>
        String(url).includes("api.openai.com")
          ? openAiResponse(lowRisk)
          : geminiResponse(lowRisk),
      ),
    );
    await expect(checkListingCompliance(complianceInput())).resolves.toEqual(
      lowRisk,
    );
  });

  it("preserves a low-risk suspicious verdict when the other provider is unavailable", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    enableQuota();
    const suspicious = {
      verdict: "suspicious",
      risk_level: "low",
      reasons: ["Потрібна редакторська перевірка."],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) =>
        String(url).includes("api.openai.com")
          ? openAiResponse(suspicious)
          : new Response("{}", { status: 503 }),
      ),
    );
    await expect(checkListingCompliance(complianceInput())).resolves.toEqual({
      verdict: "suspicious",
      risk_level: "low",
      reasons: ["Потрібна редакторська перевірка."],
    });
  });

  it("fails closed when one moderation provider is unavailable and the other returns ok", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    enableQuota();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) =>
        String(url).includes("api.openai.com")
          ? new Response("{}", { status: 503 })
          : geminiResponse(okCompliance),
      ),
    );
    await expect(checkListingCompliance(complianceInput())).rejects.toThrow(
      "ai_unavailable",
    );
  });

  it("keeps a safety refusal in manual review even when Luna and Google return ok", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    enableQuota();
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes("api.openai.com")) {
          const model = String(
            (JSON.parse(String(init?.body)) as { model?: unknown }).model,
          );
          calls.push(model);
          if (model === OPENAI_ASSISTANT_MODEL) {
            return new Response(
              JSON.stringify({
                status: "completed",
                output: [{ content: [{ type: "refusal" }] }],
              }),
              { status: 200 },
            );
          }
          return openAiResponse(okCompliance);
        }
        calls.push(GEMINI_MODEL_FLASH);
        return geminiResponse(okCompliance);
      }),
    );
    await expect(
      checkListingCompliance(complianceInput()),
    ).resolves.toMatchObject({
      verdict: "suspicious",
      risk_level: "high",
    });
    expect(calls).toContain("gpt-6-luna");
  });

  it("rechecks a Gemini refusal with the backup key but never converts the refusal into approval", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-test-key");
    enableQuota();
    const geminiCalls: { model: string; key: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes("api.openai.com"))
          return openAiResponse(okCompliance);
        const model = String(url).split("/models/")[1]?.split(":")[0] ?? "";
        const key =
          (init?.headers as Record<string, string>)["x-goog-api-key"] ?? "";
        geminiCalls.push({ model, key });
        return model === GEMINI_MODEL_FLASH
          ? geminiResponse({}, "SAFETY")
          : geminiResponse(okCompliance);
      }),
    );
    await expect(
      checkListingCompliance(complianceInput()),
    ).resolves.toMatchObject({
      verdict: "suspicious",
      risk_level: "high",
    });
    expect(geminiCalls).toEqual([
      { model: GEMINI_MODEL_FLASH, key: "primary-test-key" },
      { model: GEMINI_MODEL_FLASH_LITE, key: "backup-test-key" },
    ]);
  });

  it("skips the second OpenAI model when the shared daily quota is exhausted", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("DATABASE_URL", "postgresql://unit-test.invalid/life");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    queryMock.mockResolvedValue({ rows: [] });
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes("api.openai.com")) {
          calls.push(
            String(
              (JSON.parse(String(init?.body)) as { model?: unknown }).model,
            ),
          );
          return new Response("{}", { status: 503 });
        }
        calls.push(String(url).split("/models/")[1]?.split(":")[0] ?? "");
        return geminiResponse({ reply: "Готово" });
      }),
    );
    await expect(
      requestAssistant({ instructions: "Answer", data: {}, schema: {} }),
    ).resolves.toEqual({ reply: "Готово" });
    expect(calls).toEqual([GEMINI_MODEL_FLASH]);
  });

  it("keeps draft images on GPT and forwards them as mapped Gemini image parts", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("DATABASE_URL", "postgresql://unit-test.invalid/life");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    enableQuota();
    const bodies: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        bodies.push({ url: String(url), body });
        if (String(url).includes("api.openai.com"))
          return new Response("{}", { status: 503 });
        return geminiResponse({
          title: "Виріб",
          description: "Опис виробу",
          listing_type: "product",
          category_slug: null,
          price_uah: null,
          service_format: null,
          compliance_warnings: [],
        });
      }),
    );
    const image = Buffer.from("image-bytes").toString("base64");
    await generateListingDraft(
      {
        mode: "draft",
        images: [{ mimeType: "image/webp", base64: image }],
        workshopContext: { workshopName: "Майстерня", recentListings: [] },
      },
      { timeoutMs: 5_000 },
    );
    expect(bodies[0]?.body).toMatchObject({
      model: OPENAI_ASSISTANT_MODEL,
      input: [
        {
          content: expect.arrayContaining([
            expect.objectContaining({ type: "input_image" }),
          ]),
        },
      ],
    });
    const geminiParts = ((
      bodies[1]?.body["contents"] as { parts?: unknown[] }[]
    )?.[0]?.parts ?? []) as Record<string, unknown>[];
    expect(geminiParts).toContainEqual(
      expect.objectContaining({
        inline_data: { mime_type: "image/webp", data: image },
      }),
    );
  });

  it("does not begin provider requests when the shared deadline cannot fit a call", async () => {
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

  it("fails closed when fewer than two moderation providers can produce a verdict", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "");
    enableQuota();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    await expect(checkListingCompliance(complianceInput())).rejects.toThrow(
      "ai_unavailable",
    );
  });
});
