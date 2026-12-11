import { describe, expect, it, vi } from "vitest";
import {
  isGeminiDraftEnabled,
  readGeminiConfig,
} from "../src/modules/ai-draft/config.js";
import {
  generateListingDraftWithGemini,
  type AiDraftRequest,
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
  return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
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

  it("maps a fetch timeout to a coded error and sets the timeout to 15s", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const fetchImpl = vi.fn<typeof fetch>(async () => {
        throw new DOMException(config.apiKey, "TimeoutError");
      });
      await expect(
        generateListingDraftWithGemini(config, input, fetchImpl),
      ).rejects.toHaveProperty("message", "gemini_timeout");
      expect(timeout).toHaveBeenCalledWith(15_000);
    } finally {
      timeout.mockRestore();
    }
  });
});
