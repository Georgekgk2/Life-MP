import type { VendorListing } from "@/lib/artisan-api";

export type ListingTypeFilter = "all" | "product" | "service";

export type ListingFilters = {
  type: ListingTypeFilter;
  category: string;
  query: string;
};

export const DEFAULT_LISTING_FILTERS: ListingFilters = {
  type: "all",
  category: "all",
  query: "",
};

export function filterArtisanListings(
  listings: VendorListing[],
  filters: ListingFilters,
): VendorListing[] {
  const query = filters.query.trim().toLocaleLowerCase("uk-UA");

  return listings.filter((listing) => {
    if (filters.type !== "all" && listing.listing_type !== filters.type)
      return false;
    if (
      filters.category !== "all" &&
      listing.category_slug !== filters.category
    )
      return false;
    if (query && !listing.title.toLocaleLowerCase("uk-UA").includes(query))
      return false;
    return true;
  });
}
