import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ArtisanAiAssistant } from "@/components/artisan-ai-assistant";
import {
  ARTISAN_AI_ASSISTANT_LISTING_CONSENT,
  ARTISAN_AI_ASSISTANT_PRIVACY,
  ARTISAN_AI_ASSISTANT_PROFILE_CONSENT,
  ARTISAN_AI_DRAFT_CONSENT,
  ARTISAN_AI_DRAFT_PRIVACY,
} from "@/components/artisan-ai-disclosure";
import type { ArtisanListingDraft } from "@/lib/artisan-draft-storage";

const emptyDraft: ArtisanListingDraft = {
  type: "service",
  title: "",
  categorySlug: "",
  description: "",
  priceUah: "",
  priceVariants: [],
  serviceFormats: [],
  duration: "",
  serviceParticipation: [],
  minParticipants: "",
  maxParticipants: "",
  priceUnit: "",
};

describe("artisan AI provider disclosures", () => {
  it("renders the assistant consent and explains fallback, parallel moderation, and Nemotron terms", () => {
    vi.stubGlobal("React", React);
    const markup = renderToStaticMarkup(
      React.createElement(ArtisanAiAssistant, {
        fields: emptyDraft,
        enabled: true,
        onAccept: () => undefined,
      }),
    );
    vi.unstubAllGlobals();

    expect(markup).toContain("OpenAI для GPT-5.4");
    expect(markup).toContain("OpenRouter або Google Gemini");
    expect(markup).toContain(
      "OpenAI та OpenRouter перевіряють текст паралельно",
    );
    expect(markup).toContain("Nemotron фото не отримує");
    expect(markup).toContain("за стандартною політикою свого провайдера");
    expect(markup).toContain(ARTISAN_AI_ASSISTANT_LISTING_CONSENT);
    expect(markup).toContain(ARTISAN_AI_ASSISTANT_PRIVACY);
    expect(ARTISAN_AI_ASSISTANT_PROFILE_CONSENT).toContain(
      "Дозволяю передавати цей текст",
    );
  });

  it("discloses provider fallback and photo limits for generated drafts", () => {
    expect(ARTISAN_AI_DRAFT_CONSENT).toContain("OpenAI");
    expect(ARTISAN_AI_DRAFT_CONSENT).toContain("OpenRouter і Google Gemini");
    expect(ARTISAN_AI_DRAFT_CONSENT).toContain("Nemotron");
    expect(ARTISAN_AI_DRAFT_PRIVACY).toContain("GPT-5.4");
    expect(ARTISAN_AI_DRAFT_PRIVACY).toContain(
      "Фото можуть отримувати лише моделі з підтримкою зображень",
    );
    expect(ARTISAN_AI_DRAFT_PRIVACY).toContain(
      "Чернетка не публікується автоматично",
    );
  });
});
