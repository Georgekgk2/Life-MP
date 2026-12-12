import { describe, expect, it, vi } from "vitest";
import {
  isGeminiDraftEnabled,
  readGeminiConfig,
  readGeminiModerationModel,
} from "../src/modules/ai-draft/config.js";
import {
  checkListingComplianceWithGemini,
  generateListingDraftWithGemini,
  type AiDraftRequest,
  type ListingComplianceInput,
} from "../src/modules/ai-draft/gemini-client.js";
import { catalogCategorySlugs } from "../src/modules/marketplace/constants.js";

const config = {
  apiKey: "fake-api-key-do-not-echo",
  model: "gemini-2.5-flash",
};
const input: AiDraftRequest = {
  mode: "draft",
  note: "Горнятко з глини, ціна 450 грн.",
  images: [{ mimeType: "image/webp", base64: "UklGRg==" }],
  workshopContext: {
    workshopName: "Тиха глина",
    summary: "Майстерня кераміки",
    recentListings: [
      {
        title: "Глиняна тарілка",
        category_slug: "dim",
        listing_type: "product",
      },
    ],
  },
};
const validDraft = {
  title: "Глиняне горнятко",
  description: "Горнятко з глини для улюблених напоїв.",
  listing_type: "product",
  category_slug: "dim",
  price_uah: 450,
  service_format: null,
  compliance_warnings: ["Не додавайте до опису лікувальних тверджень."],
};

function geminiResponse(text: string) {
  return Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }],
  });
}

function fetchReturningDraft(overrides: Record<string, unknown> = {}) {
  return vi.fn<typeof fetch>(async () =>
    geminiResponse(JSON.stringify({ ...validDraft, ...overrides })),
  );
}

describe("Gemini draft configuration", () => {
  it("is disabled when the key is missing or blank", () => {
    expect(readGeminiConfig({ GEMINI_MODEL: "gemini-2.5-flash" })).toBeNull();
    expect(isGeminiDraftEnabled({ GEMINI_API_KEY: "  " })).toBe(false);
  });

  it("trims the key and a valid model; defaults an empty, invalid or missing model", () => {
    expect(isGeminiDraftEnabled({ GEMINI_API_KEY: "test" })).toBe(true);
    expect(
      readGeminiConfig({
        GEMINI_API_KEY: "  test ",
        GEMINI_MODEL: " flash.v2_1 ",
      }),
    ).toEqual({ apiKey: "test", model: "flash.v2_1" });
    for (const model of [
      undefined,
      "",
      "ab",
      "a".repeat(65),
      "models/flash",
      "model?x=1",
    ]) {
      expect(
        readGeminiConfig({ GEMINI_API_KEY: "test", GEMINI_MODEL: model }),
      ).toEqual({ apiKey: "test", model: "gemini-2.5-flash" });
    }
  });
});

describe("Gemini draft client", () => {
  it("uses a distinct fallback Gemini key only after a transient response", async () => {
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "fallback-key-for-test");
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "gemini-2.5-flash");
    try {
      const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
        if (fetchImpl.mock.calls.length === 1) {
          return new Response("", { status: 503 });
        }
        expect(new Headers(init?.headers).get("x-goog-api-key")).toBe(
          "fallback-key-for-test",
        );
        return geminiResponse(JSON.stringify(validDraft));
      });
      await expect(
        generateListingDraftWithGemini(
          { ...config, timeoutMs: 2_000 },
          input,
          fetchImpl,
        ),
      ).resolves.toEqual(validDraft);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("does not send a fallback request after its overall attempt deadline", async () => {
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "fallback-key-for-test");
    try {
      const fetchImpl = vi.fn<typeof fetch>(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        throw new Error("network timeout");
      });
      await expect(
        generateListingDraftWithGemini(
          { ...config, timeoutMs: 5 },
          input,
          fetchImpl,
        ),
      ).rejects.toHaveProperty("message", "gemini_timeout");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("sends the key only in the header along with WebP and vendor context; returns structured draft and warnings", async () => {
    const fetchImpl = fetchReturningDraft();
    await expect(
      generateListingDraftWithGemini(config, input, fetchImpl),
    ).resolves.toEqual(validDraft);

    const [url, options] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect(url).not.toContain(config.apiKey);
    expect(options?.method).toBe("POST");
    expect(new Headers(options?.headers).get("x-goog-api-key")).toBe(
      config.apiKey,
    );
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(options?.body).not.toContain(config.apiKey);
    expect(JSON.parse(String(options?.body))).toMatchObject({
      system_instruction: {
        parts: [{ text: expect.stringContaining("ЛАЙФ") }],
      },
      contents: [
        {
          role: "user",
          parts: [
            { inline_data: { mime_type: "image/webp", data: "UklGRg==" } },
            {
              text: expect.stringContaining(
                JSON.stringify(input.workshopContext),
              ),
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: {
          properties: { category_slug: { enum: [...catalogCategorySlugs] } },
        },
        temperature: 0.4,
      },
    });
  });

  it("drops unknown categories and prices not explicitly stated in the note and clamps text", async () => {
    const fetchImpl = fetchReturningDraft({
      title: ` ${"А".repeat(161)} `,
      description: "б".repeat(2001),
      category_slug: "yizha",
    });
    const result = await generateListingDraftWithGemini(
      config,
      { ...input, note: "Горнятко 450 мл." },
      fetchImpl,
    );
    expect(result).toMatchObject({ category_slug: null, price_uah: null });
    expect(result.title).toHaveLength(160);
    expect(result.description).toHaveLength(2000);
  });

  it("preserves the new food category and prompts for food and cosmetic disclosures", async () => {
    const fetchImpl = fetchReturningDraft({
      category_slug: "yizha-i-smakolyky",
    });
    await expect(
      generateListingDraftWithGemini(config, input, fetchImpl),
    ).resolves.toMatchObject({ category_slug: "yizha-i-smakolyky" });

    const options = fetchImpl.mock.calls[0]?.[1];
    expect(options?.body).toContain(
      "Якщо category_slug дорівнює yizha-i-smakolyky",
    );
    expect(options?.body).toContain(
      "Для косметики, зокрема в категорії krasa-i-dohliad",
    );
  });

  it("preserves a service format and supports text-only polishing", async () => {
    const result = await generateListingDraftWithGemini(
      config,
      {
        mode: "improve_description",
        currentDescription: "Онлайн-урок з кераміки.",
        currentType: "service",
        images: [],
        workshopContext: input.workshopContext,
      },
      fetchReturningDraft({
        listing_type: "service",
        service_format: "online",
      }),
    );
    expect(result).toMatchObject({
      listing_type: "service",
      service_format: "online",
      price_uah: null,
    });
  });

  it.each([
    { service_format: "unknown" },
    { title: { nested: config.apiKey } },
    { description: "Ця настоянка лікує недугу." },
    { unrequested: "field" },
  ])("rejects invalid or noncompliant model output: %j", async (overrides) => {
    await expect(
      generateListingDraftWithGemini(
        config,
        input,
        fetchReturningDraft(overrides),
      ),
    ).rejects.toHaveProperty("message", "gemini_invalid_output");
  });

  it("reports HTTP 429 without leaking the upstream body", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(config.apiKey, { status: 429 }),
    );
    await expect(
      generateListingDraftWithGemini(config, input, fetchImpl),
    ).rejects.toHaveProperty("message", "gemini_http_429");
  });

  it.each(["invalid envelope", "invalid generated JSON"])(
    "handles %s without exposing provider text",
    async (scenario) => {
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        scenario === "invalid envelope"
          ? new Response(config.apiKey)
          : geminiResponse(config.apiKey),
      );
      await expect(
        generateListingDraftWithGemini(config, input, fetchImpl),
      ).rejects.toHaveProperty("message", "gemini_invalid_json");
    },
  );

  it("maps a fetch timeout to a coded error and sets the timeout to 90s", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const fetchImpl = vi.fn<typeof fetch>(async () => {
        throw new DOMException(config.apiKey, "TimeoutError");
      });
      await expect(
        generateListingDraftWithGemini(config, input, fetchImpl),
      ).rejects.toHaveProperty("message", "gemini_timeout");
      expect(timeout).toHaveBeenCalledWith(90_000);
    } finally {
      timeout.mockRestore();
    }
  });

  it("draft generation still uses GEMINI_MODEL from the config, not the moderation model", async () => {
    const fetchImpl = fetchReturningDraft();
    await generateListingDraftWithGemini(
      { ...config, model: "gemini-flash-lite-latest" },
      input,
      fetchImpl,
    );
    expect(fetchImpl.mock.calls[0]?.[0]).toContain(
      "models/gemini-flash-lite-latest:generateContent",
    );
  });
});

const complianceInput: ListingComplianceInput = {
  title: "Ароматична свічка",
  description: "Свічка для затишку та атмосфери вечора.",
  category_slug: "svichky-i-aromaty",
  listing_type: "product",
  price_variants: [
    { label: "Мала", description: "Для затишку вдома." },
    { label: "Велика", description: "Для довгого вечора." },
  ],
};

function fetchReturningCompliance(output: Record<string, unknown>) {
  return vi.fn<typeof fetch>(async () =>
    geminiResponse(JSON.stringify(output)),
  );
}

describe("Gemini moderation model configuration", () => {
  it("defaults to gemini-4-hydrogen and accepts a valid override", () => {
    expect(readGeminiModerationModel({})).toBe("gemini-4-hydrogen");
    expect(
      readGeminiModerationModel({
        GEMINI_MODERATION_MODEL: "  gemini-4-hydrogen-custom  ",
      }),
    ).toBe("gemini-4-hydrogen-custom");
    for (const model of ["", "ab", "bad/model", "model?x=1"]) {
      expect(
        readGeminiModerationModel({ GEMINI_MODERATION_MODEL: model }),
      ).toBe("gemini-4-hydrogen");
    }
  });
});

describe("Gemini compliance client", () => {
  it("uses gemini-4-hydrogen by default with capped, deterministic output and returns an ok verdict", async () => {
    const previous = process.env["GEMINI_MODERATION_MODEL"];
    delete process.env["GEMINI_MODERATION_MODEL"];
    try {
      const fetchImpl = fetchReturningCompliance({
        verdict: "ok",
        risk_level: "none",
        reasons: [],
      });
      await expect(
        checkListingComplianceWithGemini(
          { ...config, model: "gemini-flash-lite-latest" },
          complianceInput,
          fetchImpl,
        ),
      ).resolves.toEqual({ verdict: "ok", risk_level: "none", reasons: [] });

      const [url, options] = fetchImpl.mock.calls[0]!;
      expect(url).toBe(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent",
      );
      expect(url).not.toContain(config.apiKey);
      expect(new Headers(options?.headers).get("x-goog-api-key")).toBe(
        config.apiKey,
      );
      expect(options?.signal).toBeInstanceOf(AbortSignal);
      const body = JSON.parse(String(options?.body));
      expect(body.generationConfig).toMatchObject({
        temperature: 0,
        maxOutputTokens: 1024,
      });
      expect(body.system_instruction.parts[0].text).toContain(
        "yizha-i-smakolyky",
      );
      expect(body.system_instruction.parts[0].text).toContain("лікує");
      expect(body.system_instruction.parts[0].text).toContain(
        "назву (label) і опис кожного варіанта",
      );
      expect(body.system_instruction.parts[0].text).toContain("Варіант 2");
      expect(body.system_instruction.parts[0].text).toContain(
        "недовірені дані",
      );
      expect(body.contents[0].parts[0].text).toBe(
        JSON.stringify(complianceInput),
      );
    } finally {
      if (previous === undefined) {
        delete process.env["GEMINI_MODERATION_MODEL"];
      } else {
        process.env["GEMINI_MODERATION_MODEL"] = previous;
      }
    }
  });

  it("honors GEMINI_MODERATION_MODEL from the environment and an explicit moderationModel override", async () => {
    const previous = process.env["GEMINI_MODERATION_MODEL"];
    process.env["GEMINI_MODERATION_MODEL"] = "gemini-4-hydrogen-env";
    try {
      const envFetch = fetchReturningCompliance({
        verdict: "ok",
        risk_level: "low",
        reasons: [],
      });
      await checkListingComplianceWithGemini(config, complianceInput, envFetch);
      expect(envFetch.mock.calls[0]?.[0]).toContain(
        "models/gemini-4-hydrogen-env:generateContent",
      );

      const explicitFetch = fetchReturningCompliance({
        verdict: "ok",
        risk_level: "low",
        reasons: [],
      });
      await checkListingComplianceWithGemini(
        { ...config, moderationModel: "gemini-4-hydrogen-explicit" },
        complianceInput,
        explicitFetch,
      );
      expect(explicitFetch.mock.calls[0]?.[0]).toContain(
        "models/gemini-4-hydrogen-explicit:generateContent",
      );
    } finally {
      if (previous === undefined) {
        delete process.env["GEMINI_MODERATION_MODEL"];
      } else {
        process.env["GEMINI_MODERATION_MODEL"] = previous;
      }
    }
  });

  it("returns a suspicious verdict with reasons", async () => {
    const fetchImpl = fetchReturningCompliance({
      verdict: "suspicious",
      risk_level: "high",
      reasons: ["Обіцянка лікувального ефекту без підтвердження."],
    });
    await expect(
      checkListingComplianceWithGemini(config, complianceInput, fetchImpl),
    ).resolves.toEqual({
      verdict: "suspicious",
      risk_level: "high",
      reasons: ["Обіцянка лікувального ефекту без підтвердження."],
    });
  });

  it("joins non-thought text parts and ignores thought parts", async () => {
    const result = {
      verdict: "suspicious",
      risk_level: "high",
      reasons: ["Ризик у Варіант 2."],
    };
    const serialized = JSON.stringify(result);
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                { text: '{"verdict":"ok"}', thought: true },
                { text: serialized.slice(0, 20) },
                { text: serialized.slice(20) },
              ],
            },
          },
        ],
      }),
    );

    await expect(
      checkListingComplianceWithGemini(config, complianceInput, fetchImpl),
    ).resolves.toEqual(result);
  });

  it.each([
    [
      "empty response",
      { candidates: [{ finishReason: "STOP", content: { parts: [] } }] },
    ],
    [
      "truncated response",
      {
        candidates: [
          {
            finishReason: "MAX_TOKENS",
            content: { parts: [{ text: '{"verdict":"ok"' }] },
          },
        ],
      },
    ],
    [
      "missing finish reason",
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    verdict: "ok",
                    risk_level: "none",
                    reasons: [],
                  }),
                },
              ],
            },
          },
        ],
      },
    ],
    [
      "multiple candidates",
      {
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    verdict: "ok",
                    risk_level: "none",
                    reasons: [],
                  }),
                },
              ],
            },
          },
          {
            finishReason: "STOP",
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    verdict: "suspicious",
                    risk_level: "high",
                    reasons: ["Неоднозначна відповідь."],
                  }),
                },
              ],
            },
          },
        ],
      },
    ],
  ])("fails closed on %s", async (name, payload) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(payload));
    const code =
      name === "truncated response" ? "gemini_max_tokens" : "gemini_incomplete";
    await expect(
      checkListingComplianceWithGemini(config, complianceInput, fetchImpl),
    ).rejects.toHaveProperty("message", code);
  });

  it("rejects an ok verdict with high risk", async () => {
    const output = {
      verdict: "ok",
      risk_level: "high",
      reasons: ["Є ризик."],
    };
    const fetchImpl = fetchReturningCompliance(output);
    await expect(
      checkListingComplianceWithGemini(config, complianceInput, fetchImpl),
    ).rejects.toHaveProperty("message", "gemini_invalid_output");
  });

  it("throws a coded error on HTTP failure without leaking the upstream body", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(config.apiKey, { status: 503 }),
    );
    await expect(
      checkListingComplianceWithGemini(config, complianceInput, fetchImpl),
    ).rejects.toHaveProperty("message", "gemini_http_503");
  });

  it("rejects invalid model output with a coded error", async () => {
    const fetchImpl = fetchReturningCompliance({
      verdict: "maybe",
      risk_level: "none",
      reasons: [],
    });
    await expect(
      checkListingComplianceWithGemini(config, complianceInput, fetchImpl),
    ).rejects.toHaveProperty("message", "gemini_invalid_output");
  });
});
