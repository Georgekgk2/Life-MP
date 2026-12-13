import { describe, expect, it } from "vitest";
import {
  artisanAssistantRequestSchema,
  validateAssistantResponse,
} from "../src/modules/ai-draft/assistant-contract";
import { buildArtisanAssistantPrompt } from "../src/modules/ai-draft/assistant-prompt";
import {
  LISTING_DRAFT_SYSTEM_PROMPT,
  validateListingDraft,
} from "../src/modules/ai-draft/gemini-client";
import {
  findHighRiskComplianceReasons,
  stripNegatedMedicalClaims,
} from "../src/modules/ai-draft/listing-compliance-guard";
import {
  detectRegulatedListingKind,
  findUnsupportedClaims,
  stripClaimSentences,
} from "../src/modules/ai-draft/listing-fact-guard";

const productFields = {
  type: "product" as const,
  categorySlug: "",
  serviceFormat: "",
  serviceFormats: [],
  duration: "",
  title: "",
  description: "",
  priceUah: "",
  priceVariants: [] as {
    label: string;
    priceUah: string;
    description: string;
  }[],
  serviceParticipation: [],
  minParticipants: "",
  maxParticipants: "",
  priceUnit: "",
};

function listingRequest(
  text: string,
  fields: Partial<typeof productFields> = {},
) {
  return artisanAssistantRequestSchema.parse({
    mode: "chat",
    messages: [{ role: "user", text }],
    fields: { ...productFields, ...fields },
    consent: true,
  });
}

function draft(overrides: Record<string, unknown> = {}) {
  return {
    title: "Позиція",
    description: "Опис позиції.",
    listing_type: "product",
    category_slug: null,
    price_uah: null,
    service_format: null,
    compliance_warnings: [],
    ...overrides,
  };
}

describe("mandatory food and cosmetics facts", () => {
  it("asks for missing food facts in the assistant reply", () => {
    const result = validateAssistantResponse(
      {
        reply: "Ось теплий опис для вашого чаю.",
        suggestions: [
          {
            field: "description",
            value: "Трав'яний чай з м'яти та чебрецю.",
            reason: "Коротше",
          },
        ],
      },
      listingRequest("Трав'яний чай: м'ята, чебрець. Склад: м'ята, чебрець.", {
        categorySlug: "yizha-i-smakolyky",
        title: "Трав'яний чай",
      }),
    );
    expect(result.reply).toContain("Для харчового продукту");
    for (const label of [
      "алергени",
      "харчову цінність",
      "умови зберігання",
      "термін придатності",
      "виробника",
    ]) {
      expect(result.reply).toContain(label);
    }
    expect(result.reply).not.toMatch(/вказати: склад/);
    expect(result.suggestions).toHaveLength(1);
  });

  it("detects food by keyword when no category is chosen, but not for services", () => {
    expect(
      detectRegulatedListingKind({
        type: "product",
        categorySlug: "",
        texts: ["Трав'яний чай"],
      }),
    ).toBe("food");
    expect(
      detectRegulatedListingKind({
        type: "service",
        categorySlug: "",
        texts: ["Дегустація чаю"],
      }),
    ).toBeNull();
    expect(
      detectRegulatedListingKind({
        type: "product",
        categorySlug: "odiah",
        texts: ["Торбинка з принтом чаю"],
      }),
    ).toBeNull();
  });

  it("does not repeat a food question the reply already asks", () => {
    const result = validateAssistantResponse(
      {
        reply:
          "Напишіть, будь ласка, алергени, умови зберігання, термін придатності, харчову цінність і виробника.",
        suggestions: [],
      },
      listingRequest("Печиво з вівсом, склад: овес, масло.", {
        categorySlug: "yizha-i-smakolyky",
      }),
    );
    expect(result.reply).not.toContain("Для харчового продукту");
  });

  it("asks for missing cosmetics facts", () => {
    const result = validateAssistantResponse(
      { reply: "Гарне мило!", suggestions: [] },
      listingRequest("Мило з лавандою. Склад: олії, лаванда.", {
        title: "Лавандове мило",
      }),
    );
    expect(result.reply).toContain("Для косметичного засобу");
    expect(result.reply).toContain("спосіб застосування");
    expect(result.reply).toContain("застереження");
    expect(result.reply).not.toMatch(/вказати: склад/);
  });

  it("leaves a non-regulated listing reply unchanged", () => {
    const result = validateAssistantResponse(
      { reply: "Готово.", suggestions: [] },
      listingRequest("Торбинка з льону.", { categorySlug: "odiah" }),
    );
    expect(result.reply).toBe("Готово.");
  });

  it("adds missing food facts to draft compliance warnings", () => {
    const result = validateListingDraft(
      draft({
        title: "Домашнє печиво",
        category_slug: "yizha-i-smakolyky",
        compliance_warnings: ["Вкажіть склад і алергени."],
      }),
      { mode: "draft", note: "Домашнє печиво, 250 грн." },
    );
    expect(result.price_uah).toBeNull();
    const added = result.compliance_warnings.at(-1) ?? "";
    expect(added).toContain("Для харчового продукту");
    expect(added).toContain("умови зберігання");
    expect(added).toContain("термін придатності");
    expect(added).toContain("виробника");
    expect(added).not.toMatch(/склад|алергени/);
  });

  it("adds missing cosmetics facts to draft warnings", () => {
    const result = validateListingDraft(
      draft({ title: "Крем для рук", category_slug: "krasa-i-dohliad" }),
      { mode: "draft", note: "Крем для рук, склад: віск, олія." },
    );
    expect(result.compliance_warnings).toEqual([
      "Для косметичного засобу вкажіть: спосіб застосування, застереження.",
    ]);
  });

  it("keeps food rules in both prompts", () => {
    const prompt = buildArtisanAssistantPrompt(listingRequest("Чай"), {
      recentListings: [],
    }).instructions;
    expect(prompt).toMatch(/алергени, харчову цінність, умови зберігання/);
    expect(prompt).toMatch(/спосіб застосування та застереження/);
    expect(LISTING_DRAFT_SYSTEM_PROMPT).toMatch(/харчову цінність/);
  });
});

describe("several stated prices", () => {
  it("drops a single base price and asks to keep each price as a variant", () => {
    const result = validateAssistantResponse(
      {
        reply: "Оберіть одну ціну, наприклад 350 грн.",
        suggestions: [
          { field: "priceUah", value: "350", reason: "Одна ціна простіше" },
          { field: "title", value: "Торбинка з льону", reason: "Чіткіше" },
        ],
      },
      listingRequest("Торбинка: мала 350 грн, велика 480 грн.", {
        categorySlug: "odiah",
      }),
    );
    expect(result.suggestions.map(({ field }) => field)).toEqual(["title"]);
    expect(result.reply).toContain("350 грн, 480 грн");
    expect(result.reply).toContain("окремим варіантом");
  });

  it("keeps variant price suggestions when every stated price has a variant", () => {
    const variants = [
      { label: "Мала", priceUah: "", description: "" },
      { label: "Велика", priceUah: "", description: "" },
    ];
    const result = validateAssistantResponse(
      {
        reply: "Додав ціни до варіантів.",
        suggestions: [
          { field: "priceVariants.0.priceUah", value: "350", reason: "Мала" },
          { field: "priceVariants.1.priceUah", value: "480", reason: "Велика" },
        ],
      },
      listingRequest("Мала 350 грн, велика 480 грн.", {
        categorySlug: "odiah",
        priceVariants: variants,
      }),
    );
    expect(result.suggestions).toHaveLength(2);
    expect(result.reply).toBe("Додав ціни до варіантів.");
  });

  it("does not pick one draft price when the note states two", () => {
    const result = validateListingDraft(
      draft({ title: "Торбинка", category_slug: "odiah", price_uah: 350 }),
      { mode: "draft", note: "Торбинка: мала 350 грн, велика 480 грн." },
    );
    expect(result.price_uah).toBeNull();
    expect(result.compliance_warnings[0]).toContain("350 грн, 480 грн");
    expect(result.compliance_warnings[0]).toContain("окремим варіантом");
  });

  it("keeps a single explicit draft price", () => {
    const result = validateListingDraft(
      draft({
        title: "Горнятко",
        category_slug: "keramika-i-posud",
        price_uah: 450,
      }),
      { mode: "draft", note: "Горнятко з глини, 450 грн." },
    );
    expect(result.price_uah).toBe(450);
    expect(result.compliance_warnings).toEqual([]);
  });
});

describe("unconfirmed high-risk claims", () => {
  it("strips an invented certification from an assistant suggestion and flags it", () => {
    const result = validateAssistantResponse(
      {
        reply: "Ось коротший опис.",
        suggestions: [
          {
            field: "description",
            value:
              "Горнятко з сертифікованої харчової глини, безпечне для посудомийної машини.",
            reason: "Звучить переконливо",
          },
          {
            field: "title",
            value: "Сертифіковане горнятко",
            reason: "Довіра",
          },
        ],
      },
      listingRequest("Відредагуй опис горнятка ручної роботи.", {
        categorySlug: "keramika-i-posud",
      }),
    );
    expect(result.suggestions).toEqual([]);
    expect(result.reply).toContain("непідтверджені твердження");
    expect(result.reply).toContain("сертифікація");
    expect(result.reply).toContain("придатність для посудомийної машини");
    expect(result.reply).toContain("підтвердіть");
  });

  it("keeps the supported sentences of a description", () => {
    const result = validateAssistantResponse(
      {
        reply: "Готово.",
        suggestions: [
          {
            field: "description",
            value:
              "Горнятко ручної роботи. Можна мити в посудомийній машині. Об'єм 300 мл.",
            reason: "Структура",
          },
        ],
      },
      listingRequest("Горнятко ручної роботи, об'єм 300 мл.", {
        categorySlug: "keramika-i-posud",
      }),
    );
    expect(result.suggestions[0]?.value).toBe(
      "Горнятко ручної роботи. Об'єм 300 мл.",
    );
  });

  it("keeps a claim the artisan stated", () => {
    const result = validateAssistantResponse(
      {
        reply: "Готово.",
        suggestions: [
          {
            field: "description",
            value: "Горнятко можна мити в посудомийній машині.",
            reason: "Чіткіше",
          },
        ],
      },
      listingRequest("Горнятко, можна мити в посудомийній машині.", {
        categorySlug: "keramika-i-posud",
      }),
    );
    expect(result.suggestions).toHaveLength(1);
    expect(result.reply).toBe("Готово.");
  });

  it("strips invented claims from a draft description and warns", () => {
    const result = validateListingDraft(
      draft({
        title: "Мило з лавандою",
        category_slug: "krasa-i-dohliad",
        description:
          "Мило ручної роботи з лавандою. Гіпоалергенне та органічне.",
      }),
      {
        mode: "draft",
        note: "Мило з лавандою. Склад: олії. Наносити на вологу шкіру. Уникайте контакту з очима.",
      },
    );
    expect(result.description).toBe("Мило ручної роботи з лавандою.");
    expect(result.compliance_warnings).toEqual([
      expect.stringContaining("гіпоалергенність, органічність"),
    ]);
  });

  it("matches only the explicit claim list", () => {
    expect(
      findUnsupportedClaims("Натуральне мило ручної роботи.", "").map(
        ({ label }) => label,
      ),
    ).toEqual([]);
    const claims = findUnsupportedClaims("Безпечне для дітей.", "");
    expect(claims.map(({ label }) => label)).toEqual(["безпечність"]);
    expect(stripClaimSentences("А. Безпечне для дітей. Б.", claims)).toBe(
      "А. Б.",
    );
  });
});

describe("negated medical claims", () => {
  const product = (description: string) =>
    findHighRiskComplianceReasons({
      title: "Мило",
      description,
      price_variants: [],
      listing_type: "product",
    });

  it.each([
    "Мило не лікує дерматит.",
    "Це не ліки.",
    "Не замінює консультацію лікаря.",
    "Не замінює лікування.",
    "Не лікує дерматит; склад: олія та віск.",
    "Мило не є ліками.",
    "Не є лікувальним засобом.",
    "Наше мило не має лікувального ефекту!",
    "Чай не лікує захворювань.",
    "Не лікує хронічних шкірних захворювань.",
    "Це мило не лікує дерматит.",
    "Цей крем не лікує екзему.",
    "Цей засіб не є лікарським засобом.",
    "Цей чай не лікує алергію.",
    "Цей бальзам не замінює лікування.",
  ])("does not flag a plain disclaimer sentence: %s", (description) => {
    expect(product(description)).toEqual([]);
  });

  it.each([
    "Ніщо не лікує так, як наш чай.",
    "Жоден крем не лікує екзему краще.",
    "Хіба це не лікує?",
    "Це не лікує?!",
    "Не лікує, лише допомагає шкірі.",
    "Не лікує лише симптоми.",
    "Не лише лікує, а й доглядає.",
    "Не тільки заспокоює, а й лікує.",
    "Не лікує дерматит, а виліковує екзему.",
    "Не лікує, а зцілює шкіру.",
    "Не лікує дерматит, а позбавляє від нього.",
    "Мило не лікує дерматит і загоює рани.",
    "Мило не лікує дерматит та зцілює екзему.",
    "Догляд не замінює лікування, але лікує акне.",
    "Нічого не лікує краще за наш бальзам.",
    "Мило лікує дерматит.",
    "Мило не лікує швидше за ліки.",
    "Цей крем не лікує гірше.",
    "Крем не лікує гірше.",
    "Не лікує повільніше за таблетки.",
    "Наш супер-крем не лікує.",
    "Наша олія не лікує.",
    "Не лікує дерматит краще за мазь.",
    "Не лікує від хвороб — а запобігає.",
    "Не лікує дерматит екзему псоріаз акне.",
    "Мило не лікує дерматит-екзему.",
    "Мило  не лікує дерматит.",
    "Це мило лікує дерматит.",
    "Це мило не лікує, а виліковує дерматит.",
    "Ніщо не лікує так, як це мило.",
    "Це мило не лікує швидше за ліки.",
    "Це чудове мило не лікує дерматит.",
    "Це мило не лікує дерматит?",
    "Це наше мило не лікує дерматит.",
    "Цей супер-крем не лікує дерматит.",
  ])("flags a positive or ambiguous claim: %s", (description) => {
    expect(product(description)).toHaveLength(1);
  });

  it("flags a plain disclaimer followed by a separate positive claim", () => {
    expect(product("Мило не лікує дерматит. Лікує екзему.")).toHaveLength(1);
    expect(
      product("Це не ліки.\nДопомагає при артриті та мігрені."),
    ).toHaveLength(1);
  });

  it("removes only whole disclaimer sentences", () => {
    expect(stripNegatedMedicalClaims("Не лікує. Лікує.")).toBe("  Лікує.");
    expect(stripNegatedMedicalClaims("Не лікує, а лікує.")).toBe(
      "Не лікує, а лікує.",
    );
    expect(stripNegatedMedicalClaims("Хіба це не лікує?")).toBe(
      "Хіба це не лікує?",
    );
    for (const disclaimer of [
      "Це мило не лікує дерматит.",
      "Цей крем не лікує екзему.",
      "Цей засіб не є лікарським засобом.",
      "Ці мило не лікує акне.",
    ]) {
      expect(stripNegatedMedicalClaims(disclaimer)).toBe(" ");
    }
    for (const kept of [
      "Це чудове мило не лікує дерматит.",
      "Це мило не лікує дерматит?",
      "Це наше мило не лікує дерматит.",
      "Ця продукція не лікує дерматит.",
    ]) {
      expect(stripNegatedMedicalClaims(kept)).toBe(kept);
    }
  });

  it("accepts a draft disclaimer but still rejects a positive one", () => {
    expect(
      validateListingDraft(
        draft({ description: "Мило не лікує дерматит. Очищує шкіру." }),
        { mode: "draft" },
      ).description,
    ).toBe("Мило не лікує дерматит. Очищує шкіру.");
    expect(
      validateListingDraft(
        draft({ description: "Це мило не лікує дерматит. Очищує шкіру." }),
        { mode: "draft" },
      ).description,
    ).toBe("Це мило не лікує дерматит. Очищує шкіру.");
    for (const description of [
      "Мило не сушить шкіру й лікує дерматит.",
      "Не лікує від хвороб.",
      "Мило не лікує швидше за ліки.",
      "Ніщо не лікує так, як наше мило.",
      "Мило не лікує дерматит, лише очищує шкіру.",
      "Це мило лікує дерматит.",
      "Це мило не лікує, а виліковує дерматит.",
      "Ніщо не лікує так, як це мило.",
      "Це мило не лікує швидше за ліки.",
      "Це чудове мило не лікує дерматит.",
      "Це мило не лікує дерматит?",
    ]) {
      expect(() =>
        validateListingDraft(draft({ description }), { mode: "draft" }),
      ).toThrow("gemini_invalid_output");
    }
  });
});
