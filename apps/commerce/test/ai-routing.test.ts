import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GEMINI_MODEL_HYDROGEN,
  GEMINI_MODEL_FLASH,
  GEMINI_MODEL_FLASH_LITE,
} from "../src/modules/ai-draft/gemini-client.js";
import {
  OPENAI_ASSISTANT_MODEL,
  OPENROUTER_GLM_MODEL,
  OPENROUTER_NEMOTRON_MODEL,
  OPENROUTER_NEMOTRON_VL_MODEL,
  OPENROUTER_OMNI_MODEL,
  PUBLIC_ASSISTANT_OPENAI_MODEL,
  PUBLIC_ASSISTANT_OPENROUTER_MODEL,
  TOKENHARBOR_MODEL,
  checkListingCompliance,
  generateListingDraft,
  requestAssistant,
} from "../src/modules/ai-draft/provider.js";
import { generateOpenRouterStructured } from "../src/modules/ai-draft/openrouter-client.js";

function hasUrlHostname(
  value: string | URL | Request,
  hostname: string,
): boolean {
  try {
    const url = value instanceof Request ? value.url : String(value);
    return new URL(url).hostname === hostname;
  } catch {
    return false;
  }
}

describe("hasUrlHostname", () => {
  it("matches only the parsed hostname", () => {
    expect(
      hasUrlHostname("https://api.openai.com/v1/responses", "api.openai.com"),
    ).toBe(true);
    expect(
      hasUrlHostname("https://api.openai.com.evil.test/v1", "api.openai.com"),
    ).toBe(false);
    expect(
      hasUrlHostname(
        "https://evil.test/?next=api.openai.com",
        "api.openai.com",
      ),
    ).toBe(false);
  });
});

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

function geminiResponse(
  output: unknown,
  finishReason = "STOP",
  usageMetadata?: Record<string, unknown>,
) {
  return new Response(
    JSON.stringify({
      ...(usageMetadata ? { usageMetadata } : {}),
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

function openRouterResponse(
  output: unknown,
  finishReason = "stop",
  usage?: Record<string, unknown>,
) {
  return new Response(
    JSON.stringify({
      ...(usage ? { usage } : {}),
      choices: [
        {
          finish_reason: finishReason,
          message: { content: JSON.stringify(output) },
        },
      ],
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

function draftInput(withPhoto: boolean) {
  return {
    mode: "draft" as const,
    note: "Глиняна чашка",
    images: withPhoto
      ? [
          {
            mimeType: "image/webp" as const,
            base64: Buffer.from("test-image").toString("base64"),
          },
        ]
      : [],
    workshopContext: { workshopName: "Майстерня", recentListings: [] },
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  queryMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Nemotron-first provider chain", () => {
  const deepSeek = TOKENHARBOR_MODEL;

  function stubProviders(
    responders: {
      tokenHarbor?: () => Response;
      openRouter?: () => Response;
    },
    calls: { url: string; body: Record<string, unknown>; auth: string }[],
  ) {
    vi.stubEnv("TOKENHARBOR_API_KEY", "harbor-test-key");
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    enableQuota();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: String(url),
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
          auth: new Headers(init?.headers).get("authorization") ?? "",
        });
        if (String(url).startsWith("https://tokenharbor.ai/"))
          return (
            responders.tokenHarbor ?? (() => openRouterResponse(okCompliance))
          )();
        if (hasUrlHostname(url, "api.openai.com"))
          return openAiResponse(okCompliance);
        if (String(url).includes("openrouter.ai"))
          return (
            responders.openRouter ?? (() => openRouterResponse(okCompliance))
          )();
        return new Response("{}", { status: 503 });
      }),
    );
  }

  it("answers assistant requests first and reports the model used", async () => {
    const calls: Parameters<typeof stubProviders>[1] = [];
    stubProviders(
      { openRouter: () => openRouterResponse({ reply: "Готово" }) },
      calls,
    );
    const onModel = vi.fn();

    await expect(
      requestAssistant(
        { instructions: "Answer", data: {}, schema: {} },
        { onModel },
      ),
    ).resolves.toEqual({ reply: "Готово" });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(calls[0]?.auth).toBe("Bearer router-test-key");
    expect(calls[0]?.body["model"]).toBe(OPENROUTER_NEMOTRON_VL_MODEL);
    expect(calls[0]?.body).not.toHaveProperty("provider");
    expect(onModel).toHaveBeenCalledExactlyOnceWith(
      OPENROUTER_NEMOTRON_VL_MODEL,
    );
  });

  it("falls back to GPT-5.4 when the free allowance is exhausted", async () => {
    const calls: Parameters<typeof stubProviders>[1] = [];
    stubProviders(
      {
        openRouter: () => new Response("{}", { status: 503 }),
        tokenHarbor: () =>
          new Response(JSON.stringify({ error: { code: "quota_exceeded" } }), {
            status: 429,
          }),
      },
      calls,
    );
    const onModel = vi.fn();

    await requestAssistant(
      { instructions: "Answer", data: {}, schema: {} },
      { onModel },
    );

    // Owner order for text calls: VL, DeepSeek, GLM, Nemotron 3 Ultra, GPT-5.4.
    expect(calls.map(({ body }) => body["model"])).toEqual([
      OPENROUTER_NEMOTRON_VL_MODEL,
      deepSeek,
      OPENROUTER_GLM_MODEL,
      OPENROUTER_NEMOTRON_MODEL,
      OPENAI_ASSISTANT_MODEL,
    ]);
    const openAiCall = calls.find(({ url }) =>
      hasUrlHostname(url, "api.openai.com"),
    );
    expect(openAiCall?.auth).toBe("Bearer openai-test-key");
    expect(onModel).toHaveBeenCalledExactlyOnceWith(OPENAI_ASSISTANT_MODEL);
  });

  it.each([true, false])(
    "receives drafts first on Nemotron VL (with photo: %s)",
    async (withPhoto) => {
      const calls: Parameters<typeof stubProviders>[1] = [];
      stubProviders({ openRouter: () => openRouterResponse({}) }, calls);

      await generateListingDraft(draftInput(withPhoto)).catch(() => undefined);

      expect(calls[0]?.url).toContain("openrouter.ai");
      expect(calls[0]?.body["model"]).toBe(OPENROUTER_NEMOTRON_VL_MODEL);
      expect(JSON.stringify(calls[0]?.body).includes("image_url")).toBe(
        withPhoto,
      );
    },
  );

  it("forwards the draft text as the master wrote it", async () => {
    const calls: Parameters<typeof stubProviders>[1] = [];
    stubProviders(
      { openRouter: () => new Response("{}", { status: 503 }) },
      calls,
    );
    const contact = "maker@example.com +380 67 123 45 67";

    await generateListingDraft({
      mode: "improve_description",
      note: `note ${contact}`,
      currentTitle: `title ${contact}`,
      currentDescription: `description ${contact}`,
      images: [],
      workshopContext: {
        workshopName: `workshop ${contact}`,
        summary: `summary ${contact}`,
        recentListings: [
          {
            title: `recent ${contact}`,
            category_slug: null,
            listing_type: "product",
          },
        ],
      },
    }).catch(() => undefined);

    expect(calls.length).toBeGreaterThan(0);
    // Owner decision 2026-12-17: draft text is not redacted on the way out.
    expect(JSON.stringify(calls[0]?.body)).toContain(`workshop ${contact}`);
  });

  it("sends drafts above the 4 MB free-account limit straight past Token Harbor", async () => {
    const calls: Parameters<typeof stubProviders>[1] = [];
    stubProviders({ openRouter: () => openRouterResponse({}) }, calls);
    const input = draftInput(true);
    input.images[0]!.base64 = "A".repeat(4_000_000);

    await generateListingDraft(input).catch(() => undefined);

    expect(calls.length).toBeGreaterThan(0);
    expect(calls.some(({ url }) => url.includes("tokenharbor.ai"))).toBe(false);
  });

  it("moderates with DeepSeek first and the OpenRouter free model second", async () => {
    const calls: Parameters<typeof stubProviders>[1] = [];
    stubProviders(
      {
        openRouter: () => openRouterResponse(okCompliance),
        tokenHarbor: () => openRouterResponse(okCompliance),
      },
      calls,
    );

    await expect(checkListingCompliance(complianceInput())).resolves.toEqual(
      okCompliance,
    );
    expect(calls.map(({ body }) => body["model"]).sort()).toEqual(
      [deepSeek, OPENROUTER_NEMOTRON_VL_MODEL].sort(),
    );
    expect(calls.some(({ url }) => hasUrlHostname(url, "api.openai.com"))).toBe(
      false,
    );
  });

  it("keeps a safety refusal even when the fallback approves", async () => {
    const calls: Parameters<typeof stubProviders>[1] = [];
    stubProviders(
      {
        openRouter: () => openRouterResponse(okCompliance, "content_filter"),
        tokenHarbor: () => new Response("{}", { status: 503 }),
      },
      calls,
    );

    await expect(
      checkListingCompliance(complianceInput()),
    ).resolves.toMatchObject({ verdict: "suspicious", risk_level: "high" });
    expect(calls.some(({ url }) => url.includes("openrouter.ai"))).toBe(true);
  });
});

describe("unified AI fallback routing", () => {
  it("denies data collection for OpenRouter models the owner has not accepted", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response("{}", { status: 503 });
      }),
    );
    for (const model of [
      "vendor/unlisted:free",
      OPENROUTER_NEMOTRON_VL_MODEL,
    ]) {
      await expect(
        generateOpenRouterStructured({
          instructions: "",
          data: {},
          schema: {},
          model,
          apiKey: "test",
          timeoutMs: 5_000,
          validate: (output) => output,
        }),
      ).rejects.toThrow("ai_unavailable");
    }
    expect(bodies[0]?.["provider"]).toEqual({ data_collection: "deny" });
    expect(bodies[1]).not.toHaveProperty("provider");
  });

  it("records sanitized attempts, error usage, and moderation fallback order", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-gemini-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-gemini-key");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    enableQuota();
    const logged: Record<string, unknown>[] = [];
    vi.spyOn(console, "info").mockImplementation((message) => {
      if (typeof message === "string") logged.push(JSON.parse(message));
    });
    let openAiCalls = 0;
    let routerCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(url);
        if (hasUrlHostname(requestUrl, "api.openai.com")) {
          openAiCalls += 1;
          if (openAiCalls === 1)
            return new Response(
              JSON.stringify({
                usage: {
                  input_tokens: 13,
                  output_tokens: 4,
                  total_tokens: 17,
                  secret_provider_field: "must-not-log",
                },
                error: { message: "unavailable" },
              }),
              { status: 503 },
            );
          return openAiResponse(okCompliance);
        }
        if (requestUrl.includes("openrouter.ai")) {
          routerCalls += 1;
          const { model } = JSON.parse(String(init?.body)) as {
            model: string;
          };
          if (routerCalls === 1)
            return openRouterResponse({ reply: "Готово" }, "stop", {
              prompt_tokens: 7,
              completion_tokens: 3,
              total_tokens: 10,
              secret_provider_field: "must-not-log",
            });
          expect(model).toBe("nvidia/nemotron-3.5-super-vl:free");
          return new Response(
            JSON.stringify({
              usage: {
                prompt_tokens: 5,
                completion_tokens: 2,
                total_tokens: 7,
                secret_provider_field: "must-not-log",
              },
              error: { code: "upstream_unavailable" },
            }),
            { status: 503 },
          );
        }
        return geminiResponse(okCompliance, "STOP", {
          promptTokenCount: 8,
          candidatesTokenCount: 3,
          totalTokenCount: 11,
          secret_provider_field: "must-not-log",
        });
      }),
    );

    await expect(
      requestAssistant({ instructions: "Answer", data: {}, schema: {} }),
    ).resolves.toEqual({ reply: "Готово" });
    await expect(checkListingCompliance(complianceInput())).resolves.toEqual(
      okCompliance,
    );

    const attempts = logged
      .map((record) => record as { component?: string; event?: string })
      .filter((record) => record.event === "ai_attempt");
    expect(attempts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          task: "assistant",
          provider: "openrouter",
          model: OPENROUTER_NEMOTRON_VL_MODEL,
          attempt: 1,
          fallback: false,
          outcome: "success",
          input_tokens: 7,
          output_tokens: 3,
          total_tokens: 10,
        }),
        expect.objectContaining({
          task: "moderation",
          provider: "openrouter",
          model: OPENROUTER_NEMOTRON_VL_MODEL,
          attempt: 1,
          fallback: false,
          outcome: "error",
          error_code: "ai_unavailable",
          input_tokens: 5,
          output_tokens: 2,
          total_tokens: 7,
        }),
        expect.objectContaining({
          task: "moderation",
          provider: "openai",
          model: OPENAI_ASSISTANT_MODEL,
          attempt: 1,
          fallback: false,
          outcome: "error",
          error_code: "ai_unavailable",
          input_tokens: 13,
          output_tokens: 4,
          total_tokens: 17,
        }),
        expect.objectContaining({
          task: "moderation",
          provider: "google",
          model: GEMINI_MODEL_FLASH,
          attempt: 2,
          fallback: true,
          outcome: "success",
          total_tokens: 11,
        }),
      ]),
    );
    expect(JSON.stringify(logged)).not.toContain("secret_provider_field");
    expect(JSON.stringify(logged)).not.toContain("must-not-log");
    expect(attempts.every((event) => event.model !== undefined)).toBe(true);
    expect(logged).toContainEqual(
      expect.objectContaining({
        component: "artisan_ai",
        event: "ai_moderation_pair",
        outcome: "agreement",
        verdicts: ["ok", "ok"],
      }),
    );
  });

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
        if (hasUrlHostname(url, "api.openai.com")) {
          const model = String(
            (JSON.parse(String(init?.body)) as { model?: unknown }).model,
          );
          calls.push({ model, key: "openai-test-key" });
          if (calls.length < 4) return new Response("{}", { status: 503 });
          return openAiResponse({ reply: "Готово" });
        }
        const model = String(url).split("/models/")[1]?.split(":")[0] ?? "";
        const key =
          (init?.headers as Record<string, string>)["x-goog-api-key"] ?? "";
        calls.push({ model, key });
        if (calls.length < 4) return new Response("{}", { status: 503 });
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
      { model: GEMINI_MODEL_FLASH, key: "primary-test-key" },
      { model: GEMINI_MODEL_FLASH_LITE, key: "backup-test-key" },
      { model: GEMINI_MODEL_HYDROGEN, key: "primary-test-key" },
      { model: OPENAI_ASSISTANT_MODEL, key: "openai-test-key" },
    ]);
  });

  it("uses OpenRouter in the ordered replacement slot and never sends its key to Google", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("DATABASE_URL", "postgresql://unit-test.invalid/life");
    vi.stubEnv("GEMINI_API_KEY", "primary-gemini-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-gemini-key");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    enableQuota();
    const calls: { provider: string; model: string; key: string }[] = [];
    const policies: unknown[] = [];
    let nemotronBody: Record<string, unknown> | undefined;
    const fetch = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(url);
        if (hasUrlHostname(requestUrl, "api.openai.com")) {
          const model = String(
            (JSON.parse(String(init?.body)) as { model?: unknown }).model,
          );
          calls.push({ provider: "openai", model, key: "openai-test-key" });
          return new Response("{}", { status: 503 });
        }
        if (requestUrl.includes("openrouter.ai")) {
          const body = JSON.parse(String(init?.body)) as {
            model: string;
            provider?: unknown;
          };
          const key = new Headers(init?.headers).get("authorization") ?? "";
          calls.push({ provider: "openrouter", model: body.model, key });
          policies.push(body.provider);
          expect(body.model).toBe("nvidia/nemotron-3.5-super-vl:free");
          nemotronBody = body as Record<string, unknown>;
          return openRouterResponse({ reply: "Готово" });
        }
        const model = requestUrl.split("/models/")[1]?.split(":")[0] ?? "";
        const key = new Headers(init?.headers).get("x-goog-api-key") ?? "";
        calls.push({ provider: "google", model, key });
        return new Response("{}", { status: 503 });
      },
    );
    vi.stubGlobal("fetch", fetch);

    await expect(
      requestAssistant({ instructions: "Answer", data: {}, schema: {} }),
    ).resolves.toEqual({ reply: "Готово" });
    expect(calls).toEqual([
      {
        provider: "openrouter",
        model: OPENROUTER_NEMOTRON_VL_MODEL,
        key: "Bearer router-test-key",
      },
    ]);
    expect(policies).toEqual([undefined]);
    expect(nemotronBody).not.toHaveProperty("response_format");
    expect(
      (nemotronBody?.["messages"] as { content: string }[])[0]?.content,
    ).toContain(
      "Return only one JSON object conforming exactly to this JSON Schema:",
    );
  });

  it("uses the backup Gemini key only for its configured fallback model", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-gemini-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    const calls: { provider: string; model: string; key: string }[] = [];
    const policies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(url);
        if (requestUrl.includes("openrouter.ai")) {
          const body = JSON.parse(String(init?.body)) as { model: string };
          calls.push({
            provider: "openrouter",
            model: body.model,
            key: new Headers(init?.headers).get("authorization") ?? "",
          });
          policies.push(
            (JSON.parse(String(init?.body)) as { provider?: unknown }).provider,
          );
          return openRouterResponse({ reply: "Готово" });
        }
        calls.push({
          provider: "google",
          model: requestUrl.split("/models/")[1]?.split(":")[0] ?? "",
          key: new Headers(init?.headers).get("x-goog-api-key") ?? "",
        });
        return new Response("{}", { status: 503 });
      }),
    );

    await expect(
      requestAssistant({ instructions: "Answer", data: {}, schema: {} }),
    ).resolves.toEqual({ reply: "Готово" });
    expect(calls).toEqual([
      {
        provider: "openrouter",
        model: "nvidia/nemotron-3.5-super-vl:free",
        key: "Bearer router-test-key",
      },
    ]);
    expect(policies).toEqual([undefined]);
    expect(calls.some(({ provider }) => provider === "google")).toBe(false);
  });

  it("skips the text-only GLM model for photos and ends on OpenRouter photo fallback", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-gemini-key");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    const calls: {
      provider: string;
      model: string;
      body?: Record<string, unknown>;
    }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(url);
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (requestUrl.includes("openrouter.ai")) {
          calls.push({
            provider: "openrouter",
            model: String(body["model"]),
            body,
          });
          return body["model"] === OPENROUTER_NEMOTRON_VL_MODEL
            ? new Response(
                JSON.stringify({
                  choices: [
                    { finish_reason: "stop", message: { content: "not json" } },
                  ],
                }),
                { status: 200 },
              )
            : new Response("{}", { status: 503 });
        }
        calls.push({
          provider: "google",
          model: requestUrl.split("/models/")[1]?.split(":")[0] ?? "",
          body,
        });
        return new Response("{}", { status: 503 });
      }),
    );
    const image = Buffer.from("test-image").toString("base64");
    await expect(
      generateListingDraft(
        {
          mode: "draft",
          note: "",
          images: [{ mimeType: "image/webp", base64: image }],
          workshopContext: { workshopName: "Майстерня", recentListings: [] },
        },
        { timeoutMs: 10_000 },
      ),
    ).rejects.toThrow("ai_unavailable");
    // Nemotron VL is first and is multimodal: it receives the photos.
    expect(calls[0]?.provider).toBe("openrouter");
    expect(calls[0]?.model).toBe(OPENROUTER_NEMOTRON_VL_MODEL);
    expect(calls[0]?.model).toBe(PUBLIC_ASSISTANT_OPENROUTER_MODEL);
    expect(calls[0]?.body).not.toHaveProperty("provider");
    const visionContent = (
      calls[0]?.body?.["messages"] as { content: Record<string, unknown>[] }[]
    )[1]?.content;
    expect(visionContent).toContainEqual(
      expect.objectContaining({
        type: "image_url",
        image_url: { url: `data:image/webp;base64,${image}` },
      }),
    );
    // The text-only GLM and Ultra steps must be skipped when photos are
    // present. Omni is the last photo-capable OpenRouter step.
    const models = calls.map(({ model }) => model);
    expect(models).not.toContain(OPENROUTER_GLM_MODEL);
    expect(models).not.toContain(OPENROUTER_NEMOTRON_MODEL);
    expect(models).toContain(OPENROUTER_OMNI_MODEL);
    // Gemini is not in the chain when an OpenRouter key is configured, so no
    // google call may occur.
    expect(calls.some(({ provider }) => provider === "google")).toBe(false);
  });

  it("keeps refusals in manual review while trying another provider in dual moderation", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-gemini-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-gemini-key");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    enableQuota();
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(url);
        if (hasUrlHostname(requestUrl, "api.openai.com")) {
          calls.push("openai");
          return new Response(
            JSON.stringify({
              status: "completed",
              output: [{ content: [{ type: "refusal" }] }],
            }),
            { status: 200 },
          );
        }
        if (requestUrl.includes("openrouter.ai")) {
          const model = String(
            (JSON.parse(String(init?.body)) as { model: string }).model,
          );
          calls.push(model);
          return new Response(
            JSON.stringify({
              choices: [
                { finish_reason: "stop", message: { refusal: "blocked" } },
              ],
            }),
            { status: 200 },
          );
        }
        const model = requestUrl.split("/models/")[1]?.split(":")[0] ?? "";
        calls.push(model);
        return geminiResponse(okCompliance);
      }),
    );

    await expect(
      checkListingCompliance(complianceInput()),
    ).resolves.toMatchObject({
      verdict: "suspicious",
      risk_level: "high",
    });
    expect(calls).toContain("nvidia/nemotron-3.5-super-vl:free");
    expect(calls).toContain(GEMINI_MODEL_FLASH);
  });

  it("uses the backup key only for the backup Gemini model, never for primary models", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-test-key");
    const calls: { model: string; key: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const model = String(url).split("/models/")[1]?.split(":")[0] ?? "";
        const key =
          (init?.headers as Record<string, string>)["x-goog-api-key"] ?? "";
        calls.push({ model, key });
        if (model === GEMINI_MODEL_FLASH_LITE)
          return geminiResponse({ reply: "Готово" });
        return new Response("{}", { status: 503 });
      }),
    );
    await expect(
      requestAssistant({ instructions: "Answer", data: {}, schema: {} }),
    ).resolves.toEqual({ reply: "Готово" });
    // Primary models use the primary key; the backup key is used only for the
    // backup model (Flash-Lite). HYDROGEN (a primary model) is never reached
    // because Flash-Lite succeeds, and it would never use the backup key.
    expect(calls).toEqual([
      { model: GEMINI_MODEL_FLASH, key: "primary-test-key" },
      { model: GEMINI_MODEL_FLASH_LITE, key: "backup-test-key" },
    ]);
    expect(
      calls.every(
        ({ model, key }) =>
          model !== GEMINI_MODEL_FLASH_LITE || key === "backup-test-key",
      ),
    ).toBe(true);
    expect(
      calls.some(
        ({ model, key }) =>
          (model === GEMINI_MODEL_FLASH || model === GEMINI_MODEL_HYDROGEN) &&
          key === "backup-test-key",
      ),
    ).toBe(false);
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
      if (hasUrlHostname(url, "api.openai.com"))
        return openAiResponse(okCompliance);
      return geminiResponse(okCompliance);
    });
    vi.stubGlobal("fetch", fetch);

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const moderation = checkListingCompliance(complianceInput(), {
        timeoutMs: 20_000,
      });
      await Promise.race([
        both,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  `Expected two parallel moderation requests, but only ${started} fetch call(s) started within 5s`,
                ),
              ),
            5_000,
          );
        }),
      ]);
      expect(fetch).toHaveBeenCalledTimes(2);
      release();
      await expect(moderation).resolves.toEqual(okCompliance);
    } finally {
      clearTimeout(timer);
      release();
    }
  }, 30_000);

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
        hasUrlHostname(url, "api.openai.com")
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
        hasUrlHostname(url, "api.openai.com")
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
        hasUrlHostname(url, "api.openai.com")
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

  it("accepts a single verdict when the other moderation provider is unavailable", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    enableQuota();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) =>
        hasUrlHostname(url, "api.openai.com")
          ? new Response("{}", { status: 503 })
          : geminiResponse(okCompliance),
      ),
    );
    await expect(checkListingCompliance(complianceInput())).resolves.toEqual(
      okCompliance,
    );
  });

  it("keeps a safety refusal in manual review even when OpenRouter and Google return ok", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    enableQuota();
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        if (hasUrlHostname(url, "api.openai.com")) {
          calls.push(OPENAI_ASSISTANT_MODEL);
          return openAiResponse(okCompliance);
        }
        if (String(url).includes("openrouter.ai")) {
          calls.push(OPENROUTER_NEMOTRON_VL_MODEL);
          return new Response(
            JSON.stringify({
              choices: [
                { finish_reason: "stop", message: { refusal: "blocked" } },
              ],
            }),
            { status: 200 },
          );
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
    expect(calls).toContain("nvidia/nemotron-3.5-super-vl:free");
    expect(calls).toContain(GEMINI_MODEL_FLASH);
  });

  it("rechecks a Gemini refusal with the backup key but never converts the refusal into approval", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "primary-test-key");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-test-key");
    enableQuota();
    const geminiCalls: { model: string; key: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (hasUrlHostname(url, "api.openai.com"))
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
    expect(geminiCalls[0]).toEqual({
      model: GEMINI_MODEL_FLASH,
      key: "primary-test-key",
    });
    expect(geminiCalls).toContainEqual({
      model: GEMINI_MODEL_FLASH_LITE,
      key: "backup-test-key",
    });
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
        if (hasUrlHostname(url, "api.openai.com")) {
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
        if (hasUrlHostname(url, "api.openai.com")) {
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
                        title: "Виріб",
                        description: "Опис виробу",
                        listing_type: "product",
                        category_slug: null,
                        price_uah: null,
                        service_format: null,
                        compliance_warnings: [],
                      }),
                    },
                  ],
                },
              ],
              usage: { total_tokens: 41 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        // Gemini is tried first (no OpenRouter key); it fails here so the
        // draft falls through to OpenAI/GPT-5.4, which receives the images.
        return new Response("{}", { status: 503 });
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
    // Gemini (Flash, then Hydrogen) received the image as mapped inline_data
    // parts before falling through to OpenAI.
    const geminiParts = ((
      bodies[0]?.body["contents"] as { parts?: unknown[] }[]
    )?.[0]?.parts ?? []) as Record<string, unknown>[];
    expect(geminiParts).toContainEqual(
      expect.objectContaining({
        inline_data: { mime_type: "image/webp", data: image },
      }),
    );
    // GPT-5.4 is the fallback and receives the images as input_image parts.
    expect(bodies[2]?.body).toMatchObject({
      model: OPENAI_ASSISTANT_MODEL,
      input: [
        {
          content: expect.arrayContaining([
            expect.objectContaining({ type: "input_image" }),
          ]),
        },
      ],
    });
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

  it("caps the OpenRouter moderation attempt and then uses Gemini fallback", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-gemini-key");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    enableQuota();
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const timeouts: number[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
      timeouts.push(milliseconds);
      return new AbortController().signal;
    });
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(url);
        if (hasUrlHostname(requestUrl, "api.openai.com")) {
          calls.push("openai");
          return openAiResponse(okCompliance);
        }
        if (requestUrl.includes("openrouter.ai")) {
          const model = (JSON.parse(String(init?.body)) as { model: string })
            .model;
          calls.push(model);
          return new Response("{}", { status: 503 });
        }
        calls.push("gemini-fallback");
        return geminiResponse(okCompliance);
      }),
    );

    await expect(
      checkListingCompliance(complianceInput(), { timeoutMs: 60_000 }),
    ).resolves.toEqual(okCompliance);
    expect(calls).toContain("nvidia/nemotron-3.5-super-vl:free");
    expect(calls).toContain("gemini-fallback");
    expect(timeouts).toContain(25_000);
    expect(timeouts).toContain(60_000);
  });

  it("aborts a stalled OpenRouter attempt and runs Gemini within the shared deadline", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-gemini-key");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    enableQuota();
    const timeouts: number[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
      timeouts.push(milliseconds);
      const controller = new AbortController();
      setTimeout(
        () => controller.abort(new DOMException("Timed out", "TimeoutError")),
        milliseconds,
      );
      return controller.signal;
    });
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(url);
        if (hasUrlHostname(requestUrl, "api.openai.com"))
          return openAiResponse(okCompliance);
        if (requestUrl.includes("openrouter.ai")) {
          calls.push("nemotron");
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(init.signal?.reason),
              { once: true },
            );
          });
        }
        calls.push("gemini");
        return geminiResponse(okCompliance);
      }),
    );

    const moderation = checkListingCompliance(complianceInput(), {
      timeoutMs: 60_000,
    });
    await vi.advanceTimersByTimeAsync(25_000);

    await expect(moderation).resolves.toEqual(okCompliance);
    expect(calls).toEqual(["nemotron", "gemini"]);
    expect(timeouts).toContain(25_000);
    expect(timeouts).toContain(60_000);
    expect(Date.now()).toBe(1_800_000_025_000);
  });

  it("keeps the shared OpenRouter timeout budget when Gemini fallback is absent", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    enableQuota();
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const timeouts: number[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
      timeouts.push(milliseconds);
      const controller = new AbortController();
      Object.defineProperty(controller.signal, "timeoutMs", {
        value: milliseconds,
      });
      return controller.signal;
    });
    const routerAttempts: Array<{ model: string; timeoutMs: number }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(url);
        if (hasUrlHostname(requestUrl, "api.openai.com"))
          return openAiResponse(okCompliance);
        if (requestUrl.includes("openrouter.ai")) {
          const model = (JSON.parse(String(init?.body)) as { model: string })
            .model;
          routerAttempts.push({
            model,
            timeoutMs: (
              init?.signal as (AbortSignal & { timeoutMs: number }) | undefined
            )?.timeoutMs,
          });
          return openRouterResponse(okCompliance);
        }
        throw new Error("unexpected_provider");
      }),
    );

    await expect(
      checkListingCompliance(complianceInput(), { timeoutMs: 60_000 }),
    ).resolves.toEqual(okCompliance);
    expect(routerAttempts).toEqual([
      { model: "nvidia/nemotron-3.5-super-vl:free", timeoutMs: 60_000 },
    ]);
  });

  it("uses the remaining shared deadline as the OpenRouter cap and classifies timeout before fallback", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    vi.stubEnv("OPENAI_ASSISTANT_ENABLED", "true");
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "backup-gemini-key");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    enableQuota();
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const timeouts: number[] = [];
    const routerTimeouts: number[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
      timeouts.push(milliseconds);
      const controller = new AbortController();
      Object.defineProperty(controller.signal, "timeoutMs", {
        value: milliseconds,
      });
      return controller.signal;
    });
    const logged: Record<string, unknown>[] = [];
    vi.spyOn(console, "info").mockImplementation((message) => {
      if (typeof message === "string") logged.push(JSON.parse(message));
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const requestUrl = String(url);
        if (hasUrlHostname(requestUrl, "api.openai.com"))
          return openAiResponse(okCompliance);
        if (requestUrl.includes("openrouter.ai")) {
          routerTimeouts.push(
            (init?.signal as (AbortSignal & { timeoutMs: number }) | undefined)
              ?.timeoutMs,
          );
          throw new DOMException("Timed out", "TimeoutError");
        }
        return geminiResponse(okCompliance);
      }),
    );

    await expect(
      checkListingCompliance(complianceInput(), { timeoutMs: 10_000 }),
    ).resolves.toEqual(okCompliance);
    expect(routerTimeouts).toEqual([5_000]);
    expect(logged).toContainEqual(
      expect.objectContaining({
        component: "artisan_ai",
        event: "ai_attempt",
        task: "moderation",
        provider: "openrouter",
        model: "nvidia/nemotron-3.5-super-vl:free",
        outcome: "error",
        error_code: "ai_timeout",
      }),
    );
    // One lane timed out on OpenRouter; the single verdict from the other lane
    // is enough because the second opinion is optional.
    expect(
      logged.some(
        (record) =>
          record["event"] === "ai_attempt" &&
          record["task"] === "moderation" &&
          record["outcome"] === "success",
      ),
    ).toBe(true);
  });

  it("maps an OpenRouter fetch timeout to ai_timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("Timed out", "TimeoutError");
      }),
    );
    await expect(
      generateOpenRouterStructured({
        instructions: "Check synthetic content.",
        data: { text: "synthetic" },
        schema: { type: "object" },
        model: "nvidia/nemotron-3.5-super-vl:free",
        apiKey: "test-key",
        timeoutMs: 5_000,
        validate: (value) => value,
      }),
    ).rejects.toThrow("ai_timeout");
  });

  it("maps an abort while reading the OpenRouter JSON body to ai_timeout", async () => {
    vi.spyOn(AbortSignal, "timeout").mockReturnValue({
      aborted: true,
    } as AbortSignal);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            body: null,
            json: async () => {
              throw new Error("body aborted");
            },
          }) as unknown as Response,
      ),
    );
    await expect(
      generateOpenRouterStructured({
        instructions: "Check synthetic content.",
        data: { text: "synthetic" },
        schema: { type: "object" },
        model: "nvidia/nemotron-3.5-super-vl:free",
        apiKey: "test-key",
        timeoutMs: 5_000,
        validate: (value) => value,
      }),
    ).rejects.toThrow("ai_timeout");
  });
});

describe("live OpenRouter free-model pins", () => {
  it("keeps assistant/draft OpenRouter models on the live free list shape", () => {
    for (const model of [
      PUBLIC_ASSISTANT_OPENROUTER_MODEL,
      OPENROUTER_NEMOTRON_VL_MODEL,
    ]) {
      expect(model.length).toBeGreaterThan(0);
      expect(model.endsWith(":free")).toBe(true);
      expect(model).not.toContain("muse-ember");
    }
    expect(PUBLIC_ASSISTANT_OPENAI_MODEL).toBe(OPENAI_ASSISTANT_MODEL);
    // Owner decision: OpenRouter text fallback is the live Nemotron Ultra id.
    expect(PUBLIC_ASSISTANT_OPENROUTER_MODEL).toBe(
      "nvidia/nemotron-3.5-super-vl:free",
    );
    // OPENROUTER_NEMOTRON_VL_MODEL === PUBLIC_ASSISTANT_OPENROUTER_MODEL is
    // now intentional: the same multimodal model is the first step of both
    // the cabinet/assistant/draft chain and the public (anonymous) chain.
    expect(OPENROUTER_NEMOTRON_VL_MODEL).toBe(
      PUBLIC_ASSISTANT_OPENROUTER_MODEL,
    );
    // GPT-5.4 is the last visitor-chat step, after all free providers.
    expect(PUBLIC_ASSISTANT_OPENAI_MODEL).toBe(OPENAI_ASSISTANT_MODEL);
  });
});
