import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import RequisitesPage, {
  metadata as requisitesMetadata,
} from "../app/requisites/page";
import ReturnsPage, { metadata as returnsMetadata } from "../app/returns/page";
import { SiteFooter } from "../src/components/site-footer";

describe("RequisitesPage (/requisites)", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exports correct page metadata", () => {
    expect(requisitesMetadata.title).toBe("Реквізити");
    expect(requisitesMetadata.description).toBeDefined();
  });

  it("states the operator entity name, tax id, legal address, phone and email", () => {
    const markup = renderToStaticMarkup(React.createElement(RequisitesPage));

    expect(markup).toContain("ФОП Костяков Георгій Костянтинович");
    expect(markup).toContain(
      "Реєстраційний номер облікової картки платника податків",
    );
    expect(markup).toContain("2931501594");
    expect(markup).toContain(
      "54029, Україна, обл. Миколаївська, м. Миколаїв, просп. Центральний, б. 16, кв. 34",
    );
    expect(markup).toContain("+380632599229");
    expect(markup).toContain("georgiykostyakov@gmail.com");
  });

  it("renders a single h1 and links to the returns and privacy pages", () => {
    const markup = renderToStaticMarkup(React.createElement(RequisitesPage));

    expect(markup.match(/<h1\b/g)).toHaveLength(1);
    expect(markup).toContain('href="/returns"');
    expect(markup).toContain('href="/privacy"');
  });
});

describe("ReturnsPage (/returns)", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exports correct page metadata", () => {
    expect(returnsMetadata.title).toBe("Обмін і повернення");
    expect(returnsMetadata.description).toBeDefined();
  });

  it("states the 14-day return window and 7-day refund window", () => {
    const markup = renderToStaticMarkup(React.createElement(ReturnsPage));

    expect(markup).toContain("протягом 14 днів");
    expect(markup).toContain("протягом 7 днів");
    expect(markup).toContain("14");
    expect(markup).toContain("7");
  });

  it("states refund terms for the operator's IT services", () => {
    const markup = renderToStaticMarkup(React.createElement(ReturnsPage));

    expect(markup).toContain('id="it-services"');
    expect(markup).toContain("До початку робіт від послуги можна відмовитися");
    expect(markup).toContain("фактично наданих послуг");
    expect(markup).toContain("не обмежують прав споживача");
  });

  it("explains how to start a return with the operator contact details", () => {
    const markup = renderToStaticMarkup(React.createElement(ReturnsPage));

    expect(markup).toContain("georgiykostyakov@gmail.com");
    expect(markup).toContain("+380632599229");
    expect(markup).toContain("номер замовлення");
    expect(markup).toContain(
      "Витрати на зворотну доставку товару несе покупець",
    );
    expect(markup).toContain("відповідно до законодавства України");
  });

  it("renders a single h1 and links to the requisites and privacy pages", () => {
    const markup = renderToStaticMarkup(React.createElement(ReturnsPage));

    expect(markup.match(/<h1\b/g)).toHaveLength(1);
    expect(markup).toContain('href="/requisites"');
    expect(markup).toContain('href="/privacy"');
  });
});

describe("SiteFooter showcase variant", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("links to the requisites and returns pages", () => {
    const markup = renderToStaticMarkup(
      React.createElement(SiteFooter, { showcase: true }),
    );

    expect(markup).toContain('href="/requisites"');
    expect(markup).toContain('href="/returns"');
    expect(markup).toContain("Реквізити");
    expect(markup).toContain("Обмін і повернення");
  });
});
