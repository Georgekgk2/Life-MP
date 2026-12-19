import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/api/public/marketplace-assistant/route.js";
import {
  __setPublicAssistantRequesterForTest,
  isPublicAiAssistantEnabled,
  OPENROUTER_NEMOTRON_VL_MODEL,
  requestPublicAssistant,
  type PublicAssistantRequesterArgs,
} from "../src/modules/ai-draft/provider.js";
import {
  buildPublicAssistantPrompt,
  buildPublicCatalogContext,
  validatePublicAssistantResponse,
  type PublicCatalogContextItem,
} from "../src/modules/ai-draft/public-assistant.js";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../src/types/service-types.js";

function hasUrlHostname(value: string | URL | Request, hostname: string) {
  try {
    const url = value instanceof Request ? value.url : String(value);
    return new URL(url).hostname === hostname;
  } catch {
    return false;
  }
}

function catalogItem(
  overrides: Partial<PublicCatalogContextItem> = {},
): PublicCatalogContextItem {
  return {
    id: "lst_1",
    title: "Глиняна чашка",
    category_slug: "keramika-i-posud",
    listing_type: "product",
    price_uah: 500,
    artisan_name: "Глина",
    rating_average: null,
    rating_count: 0,
    ...overrides,
  };
}

function fakeShowcaseService() {
  const rows = [
    {
      id: "lst_1",
      vendor_id: "vnd_secret_1",
      title: "Глиняна чашка",
      description: "МАРКЕР_ОПИСУ_НЕ_МАЄ_БУТИ_В_КОНТЕКСТІ",
      listing_type: "product",
      category_slug: "keramika-i-posud",
      state: "approved",
      synthetic: false,
      price_uah: 500,
    },
  ];
  return {
    listPublicShowcaseCatalogListings: vi.fn(async () => rows),
    listVendors: vi.fn(async () => [
      { id: "vnd_secret_1", handle: "hlyna", name: "Глина" },
    ]),
    listVendorProfiles: vi.fn(async () => [
      {
        vendor_id: "vnd_secret_1",
        summary: "Про нас",
        location: "Львів",
        public_contacts: { primary: "email", email: "secret@example.org" },
      },
    ]),
    listListingMedias: vi.fn(async () => [
      {
        id: "med_1",
        listing_id: "lst_1",
        storage_key: "secret-key",
        width: 10,
        height: 10,
      },
    ]),
    listModerationDecisions: vi.fn(async () => []),
  };
}

function enablePublicAiAssistant() {
  vi.stubEnv("PUBLIC_AI_ASSISTANT_ENABLED", "true");
  vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
  vi.stubEnv("GEMINI_FALLBACK_API_KEY", "gemini-fallback-key");
  vi.stubEnv("GEMINI_API_KEY", "gemini-primary-key");
  vi.stubEnv("OPENAI_API_KEY", "openai-must-never-be-used");
}

afterEach(() => {
  __setPublicAssistantRequesterForTest(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isPublicAiAssistantEnabled", () => {
  it("requires the flag plus a free/fallback provider credential", () => {
    expect(
      isPublicAiAssistantEnabled({
        PUBLIC_AI_ASSISTANT_ENABLED: "true",
        OPENROUTER_API_KEY: "router-key",
      }),
    ).toBe(true);
    expect(
      isPublicAiAssistantEnabled({
        PUBLIC_AI_ASSISTANT_ENABLED: "true",
        GEMINI_FALLBACK_API_KEY: "fallback-key",
      }),
    ).toBe(true);
    expect(
      isPublicAiAssistantEnabled({
        PUBLIC_AI_ASSISTANT_ENABLED: "true",
        GEMINI_API_KEY: "gemini-key",
      }),
    ).toBe(true);
  });

  it("is enabled by an OpenAI key alone, since GPT-5.4 is the last chain step", () => {
    expect(
      isPublicAiAssistantEnabled({
        PUBLIC_AI_ASSISTANT_ENABLED: "true",
        OPENAI_API_KEY: "openai-key",
      }),
    ).toBe(true);
  });

  it("stays disabled without the flag or with blank credentials", () => {
    expect(
      isPublicAiAssistantEnabled({ OPENROUTER_API_KEY: "router-key" }),
    ).toBe(false);
    expect(
      isPublicAiAssistantEnabled({
        PUBLIC_AI_ASSISTANT_ENABLED: "false",
        OPENROUTER_API_KEY: "router-key",
      }),
    ).toBe(false);
    expect(
      isPublicAiAssistantEnabled({
        PUBLIC_AI_ASSISTANT_ENABLED: "true",
        OPENROUTER_API_KEY: "   ",
      }),
    ).toBe(false);
    expect(isPublicAiAssistantEnabled({})).toBe(false);
  });
});

describe("requestPublicAssistant free-only chain", () => {
  it("calls the OpenRouter free model first and does not reach OpenAI", async () => {
    enablePublicAiAssistant();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calls.push({ url: String(url), body });
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    reply: "Ось чашка ручної роботи.",
                    suggested_listing_ids: ["lst_1"],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const result = await requestPublicAssistant(
      { instructions: "Відповідай", data: {}, schema: {} },
      {
        timeoutMs: 5_000,
        validate: (raw) =>
          validatePublicAssistantResponse(raw, [catalogItem()]),
      },
    );

    expect(result.reply).toBe("Ось чашка ручної роботи.");
    expect(result.suggestions).toEqual([
      {
        id: "lst_1",
        title: "Глиняна чашка",
        category_slug: "keramika-i-posud",
        listing_type: "product",
        price_uah: 500,
      },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain("openrouter.ai");
    expect(calls[0]?.body["model"]).toBe("nvidia/nemotron-3.5-super-vl:free");
    // Nemotron Ultra is sent without the OpenRouter data_collection policy
    // field; the free-chain ordering still must not reach OpenAI.
    expect(calls[0]?.body["provider"]).toBeUndefined();
    expect(
      calls.some((call) => hasUrlHostname(call.url, "api.openai.com")),
    ).toBe(false);
    expect(
      calls.some((call) => String(call.body["model"] ?? "").includes("gpt-")),
    ).toBe(false);
  });

  it("falls back nemotron -> gemini flash-lite -> GPT-5.4", async () => {
    enablePublicAiAssistant();
    const seen: PublicAssistantRequesterArgs[] = [];
    __setPublicAssistantRequesterForTest(async (args) => {
      seen.push(args);
      if (seen.length < 3) throw new Error("ai_unavailable");
      return { reply: "Готово", suggested_listing_ids: [] };
    });

    const result = await requestPublicAssistant(
      { instructions: "Відповідай", data: {}, schema: {} },
      { validate: (raw) => validatePublicAssistantResponse(raw, []) },
    );

    expect(result.reply).toBe("Готово");
    expect(seen.map((step) => step.model)).toEqual([
      "nvidia/nemotron-3.5-super-vl:free",
      "gemini-flash-lite-latest",
      "gpt-5.4",
    ]);
    expect(seen.map((step) => step.provider)).toEqual([
      "openrouter",
      "google",
      "openai",
    ]);
    expect(seen.map((step) => step.attempt)).toEqual([1, 2, 3]);
  });

  it("starts with Nemotron on OpenRouter, then DeepSeek on Token Harbor", async () => {
    enablePublicAiAssistant();
    vi.stubEnv("TOKENHARBOR_API_KEY", "harbor-test-key");
    const seen: PublicAssistantRequesterArgs[] = [];
    __setPublicAssistantRequesterForTest(async (args) => {
      seen.push(args);
      if (seen.length < 2) throw new Error("ai_quota");
      return { reply: "Готово", suggested_listing_ids: [] };
    });

    await requestPublicAssistant(
      { instructions: "Відповідай", data: {}, schema: {} },
      { validate: (raw) => validatePublicAssistantResponse(raw, []) },
    );

    expect(seen.map(({ provider, model }) => [provider, model])).toEqual([
      ["openrouter", OPENROUTER_NEMOTRON_VL_MODEL],
      ["tokenharbor", "deepseek-v4.1-flash:free"],
    ]);
  });

  it("supports a per-call requester and surfaces the last chain error", async () => {
    enablePublicAiAssistant();
    await expect(
      requestPublicAssistant(
        { instructions: "Відповідай", data: {}, schema: {} },
        {
          validate: (raw) => raw,
          requester: async ({ model }) => {
            throw new Error(
              model.includes("gpt-5.4") ? "ai_quota" : "ai_unavailable",
            );
          },
        },
      ),
    ).rejects.toThrowError("ai_quota");
  });

  it("rejects with ai_unavailable when disabled and no test requester", async () => {
    vi.stubEnv("PUBLIC_AI_ASSISTANT_ENABLED", "false");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    await expect(
      requestPublicAssistant(
        { instructions: "Відповідай", data: {}, schema: {} },
        { validate: (raw) => raw },
      ),
    ).rejects.toThrowError("ai_unavailable");
  });
});

describe("buildPublicCatalogContext", () => {
  it("projects only allow-listed fields and strips secrets", async () => {
    const service = fakeShowcaseService();
    const context = await buildPublicCatalogContext(
      service as unknown as MarketplaceServiceType,
    );

    expect(context).toEqual([catalogItem()]);
    const serialized = JSON.stringify(context);
    expect(serialized).not.toContain("МАРКЕР_ОПИСУ");
    expect(serialized).not.toContain("secret@example.org");
    expect(serialized).not.toContain("vnd_secret_1");
    expect(serialized).not.toContain("description");
    expect(serialized).not.toContain("public_contacts");
    expect(Object.keys(context[0] ?? {}).sort()).toEqual(
      [
        "artisan_name",
        "category_slug",
        "id",
        "listing_type",
        "price_uah",
        "rating_average",
        "rating_count",
        "title",
      ].sort(),
    );
  });

  it("caps the context at the limit", async () => {
    const service = fakeShowcaseService();
    const context = await buildPublicCatalogContext(
      service as unknown as MarketplaceServiceType,
      0,
    );
    expect(context).toEqual([]);
  });
});

describe("buildPublicAssistantPrompt", () => {
  it("grounds the reply in the KB and forbids invented data", () => {
    const prompt = buildPublicAssistantPrompt({
      message: "Де купити чашку?",
      history: [{ role: "user", text: "Привіт" }],
      catalog: [catalogItem()],
    });
    expect(prompt.instructions).toContain("Новою Поштою");
    expect(prompt.instructions).toContain("не має доступу");
    expect(prompt.instructions).toContain("Не вигадуй");
    expect(prompt.instructions).toContain("suggested_listing_ids");
    expect(prompt.data.catalog).toEqual([catalogItem()]);
    expect(prompt.data.message).toBe("Де купити чашку?");
  });
});

describe("validatePublicAssistantResponse", () => {
  const catalog = [
    catalogItem(),
    catalogItem({
      id: "lst_2",
      title: "Лляний рушник",
      category_slug: "tekstil",
      price_uah: null,
      artisan_name: "Текстиль",
    }),
  ];

  it("strips HTML, markdown links and contacts, drops hallucinated ids", () => {
    const result = validatePublicAssistantResponse(
      {
        reply:
          "<script>alert(1)</script> Дивіться [чашку](https://evil.example/x), дзвоніть 0501234567 або пишіть на a@b.ua",
        suggested_listing_ids: ["lst_1", "hallucinated-id", "lst_1", "lst_2"],
      },
      catalog,
    );

    expect(result.reply).not.toContain("<");
    expect(result.reply).not.toContain(">");
    expect(result.reply).not.toContain("evil.example");
    expect(result.reply).not.toContain("[чашку]");
    expect(result.reply).not.toContain("0501234567");
    expect(result.reply).not.toContain("a@b.ua");
    expect(result.reply).toContain("чашку");
    expect(result.suggestions).toEqual([
      {
        id: "lst_1",
        title: "Глиняна чашка",
        category_slug: "keramika-i-posud",
        listing_type: "product",
        price_uah: 500,
      },
      {
        id: "lst_2",
        title: "Лляний рушник",
        category_slug: "tekstil",
        listing_type: "product",
        price_uah: null,
      },
    ]);
  });

  it("caps reply at 1200 chars and suggestions at three", () => {
    const many = ["lst_1", "lst_2", "lst_1", "lst_2"];
    const result = validatePublicAssistantResponse(
      { reply: "а".repeat(1500), suggested_listing_ids: many },
      catalog,
    );
    expect(result.reply).toHaveLength(1200);
    expect(result.suggestions).toHaveLength(2);
  });

  it("requires a non-empty reply after sanitizing", () => {
    expect(() =>
      validatePublicAssistantResponse(
        { reply: "<><>", suggested_listing_ids: [] },
        catalog,
      ),
    ).toThrowError("ai_invalid_output");
    expect(() =>
      validatePublicAssistantResponse({ reply: "ok" }, catalog),
    ).toThrowError("ai_invalid_output");
    expect(() =>
      validatePublicAssistantResponse(
        { reply: "ok", suggested_listing_ids: [], extra: true },
        catalog,
      ),
    ).toThrowError("ai_invalid_output");
  });
});

describe("POST /public/marketplace-assistant", () => {
  function mockResponse() {
    return {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
  }

  async function callRoute(body: unknown) {
    const service = fakeShowcaseService();
    const res = mockResponse();
    const req = {
      body,
      scope: {
        resolve: (key: string) =>
          key === MARKETPLACE_MODULE ? service : undefined,
      },
    };
    await POST(req as never, res as never);
    const status = res.status.mock.calls[0]?.[0] as number;
    const json = res.json.mock.calls[0]?.[0] as Record<string, unknown>;
    return { status, json, service };
  }

  it("returns 503 when the public assistant is disabled", async () => {
    vi.stubEnv("PUBLIC_AI_ASSISTANT_ENABLED", "false");
    vi.stubEnv("OPENROUTER_API_KEY", "router-test-key");
    const requester = vi.fn(async () => ({
      reply: "Привіт",
      suggested_listing_ids: [],
    }));
    __setPublicAssistantRequesterForTest(requester);

    const { status, json } = await callRoute({ message: "Привіт" });

    expect(status).toBe(503);
    expect(json).toEqual({
      code: "ai_unavailable",
      message: "ШІ-помічник зараз недоступний.",
    });
    expect(requester).not.toHaveBeenCalled();
  });

  it("returns 400 for a message over 500 chars", async () => {
    enablePublicAiAssistant();
    const requester = vi.fn(async () => ({
      reply: "Привіт",
      suggested_listing_ids: [],
    }));
    __setPublicAssistantRequesterForTest(requester);

    const { status, json } = await callRoute({
      message: "а".repeat(501),
    });

    expect(status).toBe(400);
    expect(json).toEqual({
      code: "validation",
      message: "Перевірте текст запитання.",
    });
    expect(requester).not.toHaveBeenCalled();
  });

  it("answers the honeypot without invoking the provider", async () => {
    enablePublicAiAssistant();
    const requester = vi.fn(async () => ({
      reply: "Привіт",
      suggested_listing_ids: [],
    }));
    __setPublicAssistantRequesterForTest(requester);

    const { status, json } = await callRoute({
      message: "Де купити чашку?",
      website: "https://spam.example",
    });

    expect(status).toBe(200);
    expect(json).toEqual({
      reply:
        "Дякуємо за звернення! Перегляньте каталог ЛАЙФ, щоб обрати виріб або послугу.",
      suggestions: [],
    });
    expect(requester).not.toHaveBeenCalled();
  });

  it("returns 200 with server-hydrated suggestions", async () => {
    enablePublicAiAssistant();
    const seen: PublicAssistantRequesterArgs[] = [];
    __setPublicAssistantRequesterForTest(async (args) => {
      seen.push(args);
      return {
        reply: "Радимо переглянути чашку.",
        suggested_listing_ids: ["lst_1", "invented-id"],
      };
    });

    const { status, json } = await callRoute({
      message: "Де купити чашку? Мій телефон 0501234567",
      history: [{ role: "user", text: "Привіт, пишіть a@b.ua" }],
    });

    expect(status).toBe(200);
    expect(json).toEqual({
      reply: "Радимо переглянути чашку.",
      suggestions: [
        {
          id: "lst_1",
          title: "Глиняна чашка",
          category_slug: "keramika-i-posud",
          listing_type: "product",
          price_uah: 500,
        },
      ],
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.model).toBe("nvidia/nemotron-3.5-super-vl:free");
    const data = seen[0]?.input.data as {
      message: string;
      history: Array<{ text: string }>;
    };
    expect(data.message).not.toContain("0501234567");
    expect(data.history[0]?.text).not.toContain("a@b.ua");
  });

  it("maps provider timeouts to 504", async () => {
    enablePublicAiAssistant();
    __setPublicAssistantRequesterForTest(async () => {
      throw new Error("ai_timeout");
    });

    const { status, json } = await callRoute({ message: "Привіт" });

    expect(status).toBe(504);
    expect(json["code"]).toBe("ai_timeout");
  });
});
