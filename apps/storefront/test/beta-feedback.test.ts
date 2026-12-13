import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BetaFeedback } from "../src/components/beta-feedback";

describe("beta feedback helper", () => {
  it("explains the manual, unsaved feedback path accessibly", () => {
    const html = renderToStaticMarkup(createElement(BetaFeedback));

    expect(html).toContain("Залишити відгук про бета-версію");
    expect(html).toMatch(/^<details class=/);
    expect(html).not.toContain("<details open");
    expect(html).toContain("не надсилається й не записується на сайт");
    expect(html).toContain("пам’яті цієї вкладки");
    expect(html).toContain("Не додавайте контакти");
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('maxLength="2000"');
    expect(html).toContain("Скопіювати відгук");
  });
});
