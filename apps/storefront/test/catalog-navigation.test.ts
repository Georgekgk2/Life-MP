import { describe, expect, it } from "vitest";
import {
  catalogCategoryHref,
  catalogReturnHref,
  normalizeCatalogSearchTerm,
} from "../src/showcase/catalog-navigation";

describe("catalog navigation", () => {
  it("preserves a root search when opening a listing and returning", () => {
    const rootHref = catalogCategoryHref(undefined, "кераміка і чашки");
    expect(rootHref).toBe(
      "/catalog?q=%D0%BA%D0%B5%D1%80%D0%B0%D0%BC%D1%96%D0%BA%D0%B0%20%D1%96%20%D1%87%D0%B0%D1%88%D0%BA%D0%B8",
    );
    expect(catalogReturnHref(rootHref, "keramika-i-posud")).toBe(rootHref);
  });

  it("preserves the search while changing category and returning", () => {
    const categoryHref = catalogCategoryHref("keramika-i-posud", "чашки");
    expect(catalogReturnHref(categoryHref, "keramika-i-posud")).toBe(
      categoryHref,
    );
    expect(catalogCategoryHref("krasa-i-dohliad", "чашки")).toBe(
      "/catalog/krasa-i-dohliad?q=%D1%87%D0%B0%D1%88%D0%BA%D0%B8",
    );
  });

  it("rejects unknown paths and keeps only the known search parameter", () => {
    expect(catalogReturnHref("https://example.test", "craft")).toBe(
      "/catalog/craft",
    );
    expect(catalogReturnHref("/catalog/other", "craft")).toBe("/catalog/craft");
    expect(
      catalogReturnHref("/catalog/craft?next=//elsewhere&q=чашки", "craft"),
    ).toBe("/catalog/craft?q=%D1%87%D0%B0%D1%88%D0%BA%D0%B8");
  });

  it("matches Ukrainian apostrophe variants consistently", () => {
    expect(normalizeCatalogSearchTerm("пʼять чашок")).toBe(
      normalizeCatalogSearchTerm("п'ять чашок"),
    );
  });
});
