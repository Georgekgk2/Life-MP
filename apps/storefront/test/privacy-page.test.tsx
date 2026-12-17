import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PrivacyPage, { metadata } from "../app/privacy/page";

describe("PrivacyPage (/privacy)", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exports correct page metadata", () => {
    expect(metadata.title).toBe("Політика конфіденційності");
    expect(metadata.description).toBeDefined();
    expect(metadata.description).toContain("Політика конфіденційності");
  });

  it("renders the document header, eyebrow with version, and closed beta legal notice", () => {
    const markup = renderToStaticMarkup(React.createElement(PrivacyPage));

    expect(markup).toContain("ДОКУМЕНТИ · ВЕРСІЯ 2026-12-14-v2");
    expect(markup).toContain("Політика конфіденційності та обробники даних");
    expect(markup).toContain("Закону України «Про захист персональних даних»");
    expect(markup).toContain("Правовий статус закритого бета-тестування");
  });

  it("renders all 5 AI processors, Cloudflare R2, Resend, and version 2026-12-14-v2", () => {
    const markup = renderToStaticMarkup(React.createElement(PrivacyPage));

    // AI Processors
    expect(markup).toContain("OpenAI");
    expect(markup).toContain("OpenRouter");
    expect(markup).toContain("Google Gemini");
    expect(markup).toContain("Nemotron");
    expect(markup).toContain("Cloudflare Workers AI");

    // Other infrastructure processors
    expect(markup).toContain("Cloudflare R2");
    expect(markup).toContain("Resend");

    // Version identifier
    expect(markup).toContain("2026-12-14-v2");
  });

  it("discloses consolidated cabinet metrics for artisan AI insights in the OpenAI and OpenRouter rows", () => {
    const markup = renderToStaticMarkup(React.createElement(PrivacyPage));
    const phrase =
      "зведені показники кабінету для порад майстру (за згодою, без контактів покупців)";

    // OpenAI, OpenRouter, and Google Gemini rows all mention the insights metrics.
    expect(markup.split(phrase)).toHaveLength(4);
  });

  it("renders detailed data collection categories for artisans, buyers, and technical data", () => {
    const markup = renderToStaticMarkup(React.createElement(PrivacyPage));

    expect(markup).toContain("Які дані ми збираємо");
    expect(markup).toContain("Майстри (заявка та кабінет)");
    expect(markup).toContain("Покупці (звернення до майстра)");
    expect(markup).toContain("Технічні дані та безпека");
    expect(markup).toContain("httpOnly cookies");
    expect(markup).toContain("онлайн-оплата у беті вимкнена");
  });

  it("discloses stored inquiry dialogues when the chat is enabled", () => {
    const markup = renderToStaticMarkup(React.createElement(PrivacyPage));

    // Stored dialogue (up to 12 months after archiving) behind the feature flag.
    expect(markup).toContain("коли діалог звернень активний");
    expect(markup).toContain("до 12 місяців після архівування");
    expect(markup).toContain("повідомлення діалогу зберігаються в базі даних");
    // httpOnly cookie used for fragment-link access to the dialogue.
    expect(markup).toContain("httpOnly cookie для доступу до діалогу");
    expect(markup).toContain("фрагментним посиланням");
    // Subsequent reply notifications via Resend exclude message text.
    expect(markup).toContain(
      "подальші службові сповіщення про відповідь без тексту повідомлення",
    );
    // The no-storage e-mail-only mode still applies when the chat is off.
    expect(markup).toContain("коли діалог звернень вимкнено");
    expect(markup).toContain("не зберігаються в базі даних ЛАЙФ");
  });

  it("discloses public marketplace AI assistant processing via Token Harbor when enabled", () => {
    const markup = renderToStaticMarkup(React.createElement(PrivacyPage));

    // Buyers card: visitor questions go through Token Harbor; per the owner's
    // decision the free-tier retention/training note and contact redaction
    // disclosure were removed from the page.
    expect(markup).toContain("публічний ШІ-помічник маркетплейсу активний");
    expect(markup).toContain(
      "Token Harbor (модель DeepSeek V4.1 Flash; резерв — OpenRouter, Gemini",
    );
    expect(markup).not.toContain("контакти автоматично приховуються");
    expect(markup).not.toContain("контакти в ній автоматично приховуються");
    expect(markup).not.toContain("навчання моделей");
    expect(markup).toContain("TH TECHNOLOGY PTE. LTD.");
    // OpenRouter processor row mentions the public assistant as well.
    expect(markup).toContain(
      "публічного ШІ-помічника маркетплейсу (коли активний)",
    );
  });

  it("discloses verified-contact service reviews behind their feature flag", () => {
    const markup = renderToStaticMarkup(React.createElement(PrivacyPage));

    // Collection: only after confirmed service delivery, moderated before
    // publication, contacts never published.
    expect(markup).toContain("Коли функція відгуків для послуг активна");
    expect(markup).toContain("після підтвердження надання послуги");
    expect(markup).toContain("публічне ім’я, оцінка від 1 до 5 і текст");
    expect(markup).toContain("проходять модерацію перед публікацією");
    expect(markup).toContain("контакти покупця не публікуються");
    // Retention: stored until deletion on request or by moderation decision.
    expect(markup).toContain("Відгуки про послуги");
    expect(markup).toContain("зберігаються до видалення");
    expect(markup).toContain("за запитом покупця чи рішенням модерації");
  });

  it("renders data retention timelines, user rights, and AI opt-out disclosure", () => {
    const markup = renderToStaticMarkup(React.createElement(PrivacyPage));

    expect(markup).toContain("Строки зберігання");
    expect(markup).toContain("Заявки на приєднання майстрів");
    expect(markup).toContain("Права користувача");
    expect(markup).toContain("Право на доступ");
    expect(markup).toContain("Право на виправлення");
    expect(markup).toContain("Право на видалення");
    expect(markup).toContain("Відкликання згоди на ШІ-обробку");
    expect(markup).toContain("Контакти та версія документа");
    expect(markup).toContain("14.12.2026");
  });

  it("renders responsive table structure with accessibility wrapper", () => {
    const markup = renderToStaticMarkup(React.createElement(PrivacyPage));

    expect(markup).toContain("privacy-page__table-wrapper");
    expect(markup).toContain("<table");
    expect(markup).toContain("Обробник");
    expect(markup).toContain("Країна / юрисдикція");
    expect(markup).toContain("Які дані передаються");
    expect(markup).toContain("Мета і політика");
  });
});
