import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  isArtisanEmailTemplate,
  renderArtisanEmail,
  renderPasswordResetEmail,
} from "../src/modules/resend-notification/templates.js";

describe("email templates & escaping", () => {
  describe("escapeHtml", () => {
    it("escapes all HTML special characters", () => {
      expect(escapeHtml("<script>alert('xss')</script>")).toBe(
        "&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;",
      );
      expect(escapeHtml('Tom & "Jerry"')).toBe("Tom &amp; &quot;Jerry&quot;");
    });

    it("leaves safe text unchanged", () => {
      expect(escapeHtml("Майстерня Карпатського Меду")).toBe(
        "Майстерня Карпатського Меду",
      );
    });
  });

  describe("renderPasswordResetEmail", () => {
    it("renders Ukrainian password reset email with action button and text fallback", () => {
      const resetUrl =
        "https://life-mp.pp.ua/artisan/reset-password#token=test-reset-token-123";
      const result = renderPasswordResetEmail(resetUrl);

      expect(result.subject).toBe("ЛАЙФ: відновлення пароля");
      expect(result.html).toContain("Задати новий пароль");
      expect(result.html).toContain(
        'href="https://life-mp.pp.ua/artisan/reset-password#token=test-reset-token-123"',
      );
      expect(result.html).toContain(
        '<!doctype html><html lang="uk"><head><meta charset="utf-8"></head>',
      );
      expect(result.text).toContain(resetUrl);
      expect(result.text).toContain("15 хвилин");
    });

    it("escapes special characters in the reset URL", () => {
      const dangerousUrl =
        "https://life-mp.pp.ua/artisan/reset-password?foo=<bar>&token=123";
      const result = renderPasswordResetEmail(dangerousUrl);

      expect(result.html).not.toContain("<bar>");
      expect(result.html).toContain("&lt;bar&gt;");
    });
  });

  describe("renderArtisanEmail", () => {
    const contextWithInvite = {
      storefrontUrl: "https://life-mp.pp.ua",
      inviteCode: "BETA-2026-INVITE",
    };
    const contextWithoutInvite = {
      storefrontUrl: "https://life-mp.pp.ua",
      inviteCode: null,
    };

    it("renders artisan-application-approved with invite code in body, not in URL", () => {
      const result = renderArtisanEmail(
        "artisan-application-approved",
        {},
        contextWithInvite,
      );

      expect(result.subject).toBe("ЛАЙФ: вашу заявку майстра схвалено");
      expect(result.html).toContain("BETA-2026-INVITE");
      expect(result.html).toContain("https://life-mp.pp.ua/artisan/register");
      expect(result.html).not.toContain("/artisan/register?code=");
      expect(result.html).not.toContain("/artisan/register?invite=");
      expect(result.text).toContain("BETA-2026-INVITE");
    });

    it("renders artisan-application-approved fallback when invite code is not set", () => {
      const result = renderArtisanEmail(
        "artisan-application-approved",
        {},
        contextWithoutInvite,
      );

      expect(result.subject).toBe("ЛАЙФ: вашу заявку майстра схвалено");
      expect(result.html).toContain("Команда ЛАЙФ зв’яжеться з вами");
      expect(result.html).not.toContain("Код запрошення");
    });

    it("renders artisan-application-rejected with neutral tone and no internal notes", () => {
      const result = renderArtisanEmail(
        "artisan-application-rejected",
        { internal_note: "SECRET_REVIEWER_NOTE_SHOULD_NEVER_APPEAR" },
        contextWithInvite,
      );

      expect(result.subject).toBe("ЛАЙФ: рішення щодо вашої заявки майстра");
      expect(result.html).toContain("Дякуємо за інтерес до ЛАЙФ");
      expect(result.html).not.toContain(
        "SECRET_REVIEWER_NOTE_SHOULD_NEVER_APPEAR",
      );
      expect(result.text).not.toContain(
        "SECRET_REVIEWER_NOTE_SHOULD_NEVER_APPEAR",
      );
    });

    it("renders artisan-listing-approved with cabinet link", () => {
      const result = renderArtisanEmail(
        "artisan-listing-approved",
        { listing_title: "Глиняний глечик <ручної роботи>" },
        contextWithInvite,
      );

      expect(result.subject).toBe("ЛАЙФ: позицію схвалено модерацією");
      expect(result.html).toContain("&lt;ручної роботи&gt;");
      expect(result.html).toContain("https://life-mp.pp.ua/artisan/cabinet");
      expect(result.text).toContain("Глиняний глечик <ручної роботи>");
    });

    it("renders artisan-listing-changes-requested with escaped rationale", () => {
      const result = renderArtisanEmail(
        "artisan-listing-changes-requested",
        {
          listing_title: "Мед травневий",
          rationale: "Будь ласка, вкажіть дату збору та об'єм <пакування>.",
        },
        contextWithInvite,
      );

      expect(result.subject).toBe("ЛАЙФ: потрібні зміни у вашій позиції");
      expect(result.html).toContain("Коментар модератора");
      expect(result.html).toContain("&lt;пакування&gt;");
      expect(result.html).toContain("&#39;єм");
      expect(result.text).toContain(
        "Будь ласка, вкажіть дату збору та об'єм <пакування>.",
      );
    });

    it("renders artisan-listing-rejected with rationale", () => {
      const result = renderArtisanEmail(
        "artisan-listing-rejected",
        {
          listing_title: "Трав'яний чай",
          rationale: "Товар не відповідає критеріям ремісничого виробництва.",
        },
        contextWithInvite,
      );

      expect(result.subject).toBe("ЛАЙФ: позицію не схвалено");
      expect(result.html).toContain(
        "Товар не відповідає критеріям ремісничого виробництва.",
      );
    });
  });

  describe("isArtisanEmailTemplate", () => {
    it("recognizes allowed templates", () => {
      expect(isArtisanEmailTemplate("artisan-application-approved")).toBe(true);
      expect(isArtisanEmailTemplate("artisan-application-rejected")).toBe(true);
      expect(isArtisanEmailTemplate("artisan-listing-approved")).toBe(true);
      expect(isArtisanEmailTemplate("artisan-listing-changes-requested")).toBe(
        true,
      );
      expect(isArtisanEmailTemplate("artisan-listing-rejected")).toBe(true);
    });

    it("rejects unknown or invalid template names", () => {
      expect(isArtisanEmailTemplate("unknown-template")).toBe(false);
      expect(isArtisanEmailTemplate("password-reset")).toBe(false); // password reset bypasses this
      expect(isArtisanEmailTemplate(null)).toBe(false);
      expect(isArtisanEmailTemplate(123)).toBe(false);
    });
  });
});
