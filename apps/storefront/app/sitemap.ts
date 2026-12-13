import type { MetadataRoute } from "next";

import { isShowcaseEnabled, getShowcaseListings } from "@/showcase/server";
import { buildShowcaseSitemap } from "@/showcase/sitemap";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!isShowcaseEnabled()) return [];

  const listings = await getShowcaseListings();
  return buildShowcaseSitemap(listings ?? []);
}
