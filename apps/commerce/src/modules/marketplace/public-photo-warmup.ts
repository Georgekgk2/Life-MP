import type { MarketplaceServiceType } from "../../types/service-types.js";
import { toPublicVendorProfilePhoto } from "./listing-media.js";
import { warmResizedImages } from "./listing-media-image.js";
import { listShowcaseListings } from "./showcase.js";

/** What the catalog cards ask for on phones and ordinary screens. */
const COVER_WIDTHS = [640, 480] as const;
/** The artisan's round photo on the offer page. */
const ARTISAN_PHOTO_WIDTHS = [160] as const;

export type PhotoWarmupResult = { made: number; failed: number };

/**
 * Prepares reduced copies of the photos the public catalog shows first. Only
 * photos of listings visible to everyone are read.
 */
export async function warmPublicPhotos(
  service: MarketplaceServiceType,
  readStoredFile: (storageKey: string) => Promise<Buffer>,
): Promise<PhotoWarmupResult> {
  const result: PhotoWarmupResult = { made: 0, failed: 0 };

  async function warm(
    findStorageKey: () => Promise<unknown>,
    widths: readonly number[],
  ): Promise<void> {
    try {
      const storageKey = await findStorageKey();
      if (typeof storageKey !== "string" || storageKey === "") return;
      result.made += await warmResizedImages(storageKey, widths, () =>
        readStoredFile(storageKey),
      );
    } catch {
      // One broken photo must not leave the others without copies.
      result.failed += 1;
    }
  }

  const visible = await listShowcaseListings(service);
  for (const { listing } of visible) {
    const cover = listing.media[0];
    if (!cover) continue;
    await warm(async () => {
      const media = await service.getPublicListingMedia({
        listingId: listing.id,
        mediaId: cover.id,
      });
      return media?.storage_key;
    }, COVER_WIDTHS);
  }

  const vendorIds = [...new Set(visible.map(({ vendorId }) => vendorId))];
  const profiles = vendorIds.length
    ? await service.listVendorProfiles({ vendor_id: vendorIds })
    : [];
  for (const profile of profiles) {
    if (!toPublicVendorProfilePhoto(profile)) continue;
    await warm(async () => profile["photo_storage_key"], ARTISAN_PHOTO_WIDTHS);
  }
  return result;
}
