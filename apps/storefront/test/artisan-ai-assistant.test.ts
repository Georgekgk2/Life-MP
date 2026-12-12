import { describe, expect, it } from "vitest";
import { applyAssistantSuggestion } from "@/components/artisan-ai-assistant";
import type { ArtisanListingDraft } from "@/lib/artisan-draft-storage";

const fields: ArtisanListingDraft = {
  type: "service",
  title: "Масаж",
  categorySlug: "",
  description: "Опис",
  priceUah: "",
  priceVariants: [{ label: "30 хв", priceUah: "500", description: "" }],
  serviceFormats: [],
  duration: "",
  serviceParticipation: [],
  minParticipants: "",
  maxParticipants: "",
  priceUnit: "",
};

describe("apply artisan assistant suggestions", () => {
  it("returns a new draft for an existing safe variant field", () => {
    const next = applyAssistantSuggestion(fields, {
      field: "priceVariants.0.description",
      value: "Тривалість — 30 хвилин.",
    });

    expect(next?.priceVariants[0]?.description).toBe("Тривалість — 30 хвилин.");
    expect(fields.priceVariants[0]?.description).toBe("");
  });

  it("rejects arbitrary paths, invalid prices, and nonexistent variants", () => {
    expect(
      applyAssistantSuggestion(fields, { field: "type", value: "product" }),
    ).toBeNull();
    expect(
      applyAssistantSuggestion(fields, { field: "priceUah", value: "1000000" }),
    ).toBeNull();
    expect(
      applyAssistantSuggestion(fields, {
        field: "priceVariants.1.label",
        value: "Додатковий",
      }),
    ).toBeNull();
  });
});
