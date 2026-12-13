import { describe, expect, it } from "vitest";

import type { VendorListing } from "@/lib/artisan-api";
import {
  DEFAULT_LISTING_FILTERS,
  filterArtisanListings,
} from "@/lib/artisan-listing-filters";

function listing(
  id: string,
  title: string,
  type: VendorListing["listing_type"],
  category: string,
): VendorListing {
  return {
    id,
    vendor_id: "vendor_test",
    title,
    description: "Опис",
    listing_type: type,
    category_slug: category,
    price_uah: 100,
    duration: null,
    state: "approved",
    media: [],
    latest_decision: null,
    price_variants: null,
    service_format: null,
    service_formats: [],
    service_participation: null,
    min_participants: null,
    max_participants: null,
    price_unit: null,
  };
}

const listings = [
  listing("one", "Керамічна чашка", "product", "keramika-i-posud"),
  listing("two", "Курс гончарства", "service", "maisteria"),
  listing("three", "Масаж спини", "service", "tilesni-praktyky"),
];

describe("filterArtisanListings", () => {
  it("returns every listing for the default filters", () => {
    expect(filterArtisanListings(listings, DEFAULT_LISTING_FILTERS)).toEqual(
      listings,
    );
  });

  it("combines type, category and case-insensitive Ukrainian title search", () => {
    expect(
      filterArtisanListings(listings, {
        type: "service",
        category: "maisteria",
        query: "  ГОНЧАРСТВА ",
      }).map(({ id }) => id),
    ).toEqual(["two"]);
  });

  it("returns an empty list when selected filters do not match", () => {
    expect(
      filterArtisanListings(listings, {
        type: "product",
        category: "tilesni-praktyky",
        query: "чашка",
      }),
    ).toEqual([]);
  });
});
