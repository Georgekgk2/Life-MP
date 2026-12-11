import { formatHryvnia } from "@/formatters";
import {
  artisanServiceFormatLabels,
  artisanServiceParticipationLabels,
  artisanServicePriceUnitLabels,
  type ArtisanListingDetails,
  type ArtisanListingType,
} from "@/schema/artisan-cabinet";

type ListingMetadata = ArtisanListingDetails & {
  listing_type: ArtisanListingType;
  price_uah: number | null;
};

export function formatListingPrice(listing: ListingMetadata): string | null {
  const startingPrice = listing.price_variants?.length
    ? Math.min(...listing.price_variants.map(({ price_uah }) => price_uah))
    : null;
  const amount = startingPrice ?? listing.price_uah;
  if (amount === null) return null;

  const price = `${startingPrice === null ? "" : "від "}${formatHryvnia(amount)}`;
  return listing.listing_type === "service" && listing.price_unit
    ? `${price} / ${artisanServicePriceUnitLabels[listing.price_unit].toLocaleLowerCase("uk-UA")}`
    : price;
}

export function formatListingVariantItems(listing: ListingMetadata): string[] {
  return (
    listing.price_variants?.map(
      ({ label, price_uah }) => `${label} — ${formatHryvnia(price_uah)}`,
    ) ?? []
  );
}

export function formatListingVariants(listing: ListingMetadata): string {
  return formatListingVariantItems(listing).join(" · ");
}

export function formatListingVariantDetails(
  listing: ListingMetadata,
): Array<{ label: string; priceText: string; description: string | null }> {
  return (
    listing.price_variants?.map(({ label, price_uah, description }) => ({
      label,
      priceText: `${label} — ${formatHryvnia(price_uah)}`,
      description: description?.trim() ? description.trim() : null,
    })) ?? []
  );
}

export function formatListingServiceFormats(listing: ListingMetadata): string {
  return listing.listing_type === "service"
    ? listing.service_formats
        .map((format) => artisanServiceFormatLabels[format])
        .join(" · ")
    : "";
}

export function formatListingParticipation(listing: ListingMetadata): string {
  if (listing.listing_type !== "service") return "";

  const { min_participants: min, max_participants: max } = listing;
  const count =
    min !== null && max !== null
      ? min === max
        ? String(min)
        : `${min}–${max}`
      : min !== null
        ? `від ${min}`
        : max !== null
          ? `до ${max}`
          : "";

  return (
    listing.service_participation
      ?.map((participation) => {
        const label = artisanServiceParticipationLabels[participation];
        return participation === "group" && count
          ? `${label} (${count} ${count === "1" ? "особа" : "осіб"})`
          : label;
      })
      .join(" · ") ?? ""
  );
}
