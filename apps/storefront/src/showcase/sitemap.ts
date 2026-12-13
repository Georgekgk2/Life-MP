import type { MetadataRoute } from "next";
import type { ShowcaseListing } from "./server";

const CANONICAL_ORIGIN = "https://life-mp.pp.ua";

export function buildShowcaseSitemap(
  listings: readonly Pick<ShowcaseListing, "id" | "category_slug">[],
): MetadataRoute.Sitemap {
  return [
    { url: `${CANONICAL_ORIGIN}/`, changeFrequency: "daily" },
    { url: `${CANONICAL_ORIGIN}/catalog`, changeFrequency: "daily" },
    ...listings.map((listing) => ({
      url: `${CANONICAL_ORIGIN}/catalog/${listing.category_slug}/${listing.id}`,
      changeFrequency: "weekly" as const,
    })),
  ];
}
