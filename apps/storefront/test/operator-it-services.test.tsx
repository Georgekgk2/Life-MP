import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import OperatorItServicesPage, { metadata } from "../app/it-services/page";
import { SiteFooter } from "../src/components/site-footer";
import { formatUah, operatorServices } from "../src/content/operator-services";

describe("OperatorItServicesPage (/it-services)", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("exports page metadata", () => {
    expect(metadata.title).toBe("IT-послуги ФОП");
    expect(metadata.description).toBeDefined();
  });

  it("lists at least three services, each with a unique id and a positive UAH price", () => {
    expect(operatorServices.length).toBeGreaterThanOrEqual(3);
    const ids = operatorServices.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const service of operatorServices) {
      expect(service.id).toMatch(/^[a-z0-9-]+$/);
      expect(service.name.trim()).not.toBe("");
      expect(service.description.trim()).not.toBe("");
      expect(service.unit.trim()).not.toBe("");
      expect(Number.isInteger(service.priceUah)).toBe(true);
      expect(service.priceUah).toBeGreaterThan(0);
    }
  });

  it("renders every service name, description and price in hryvnias", () => {
    const markup = renderToStaticMarkup(
      React.createElement(OperatorItServicesPage),
    );
    for (const service of operatorServices) {
      expect(markup).toContain(service.name);
      expect(markup).toContain(formatUah(service.priceUah));
    }
    expect(markup).toContain("ФОП Костяков Георгій Костянтинович");
  });

  it("renders a single h1, contacts and links to legal pages", () => {
    const markup = renderToStaticMarkup(
      React.createElement(OperatorItServicesPage),
    );
    expect(markup.match(/<h1\b/g)).toHaveLength(1);
    expect(markup).toContain("georgiykostyakov@gmail.com");
    expect(markup).toContain("+380632599229");
    expect(markup).toContain('href="/requisites"');
    expect(markup).toContain('href="/returns#it-services"');
    expect(markup).toContain('href="/privacy"');
  });

  it("does not claim that the site itself takes online payments", () => {
    const markup = renderToStaticMarkup(
      React.createElement(OperatorItServicesPage),
    );
    expect(markup).not.toContain("приймається онлайн");
    expect(markup).toContain("а не через каталог ЛАЙФ");
  });

  it("formats amounts as whole hryvnias with the ₴ sign", () => {
    expect(formatUah(12000)).toMatch(/^12\s000 ₴$/);
  });
});

describe("SiteFooter links the operator services page", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the link in the showcase footer", () => {
    const markup = renderToStaticMarkup(
      React.createElement(SiteFooter, { showcase: true }),
    );
    expect(markup).toContain('href="/it-services"');
    expect(markup).toContain("IT-послуги ФОП");
    expect(markup).toContain("ЛАЙФ не приймає оплату за позиції майстрів");
  });
});
