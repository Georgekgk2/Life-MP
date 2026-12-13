import { describe, expect, it } from "vitest";
import { buildShowcaseSitemap } from "../src/showcase/sitemap";

const listings = [
  { id: "lst_real", category_slug: "keramika-i-posud" as const },
  { id: "lst_service", category_slug: "tilesni-praktyky" as const },
];

describe("showcase sitemap", () => {
  it("uses the fixed canonical origin and only supplied real listings", () => {
    expect(buildShowcaseSitemap(listings)).toEqual([
      { url: "https://life-mp.pp.ua/", changeFrequency: "daily" },
      { url: "https://life-mp.pp.ua/catalog", changeFrequency: "daily" },
      {
        url: "https://life-mp.pp.ua/catalog/keramika-i-posud/lst_real",
        changeFrequency: "weekly",
      },
      {
        url: "https://life-mp.pp.ua/catalog/tilesni-praktyky/lst_service",
        changeFrequency: "weekly",
      },
    ]);
  });

  it("does not add demo URLs when no real listings are available", () => {
    expect(buildShowcaseSitemap([])).toEqual([
      { url: "https://life-mp.pp.ua/", changeFrequency: "daily" },
      { url: "https://life-mp.pp.ua/catalog", changeFrequency: "daily" },
    ]);
  });
});
