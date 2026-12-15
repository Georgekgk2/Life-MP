"use client";

import { useEffect, useState } from "react";
import type { ShowcaseListing } from "./server";

type GalleryListing = Pick<ShowcaseListing, "id" | "title" | "media">;
type GalleryPhoto = Pick<GalleryListing["media"][number], "id">;

function photoSrc(listing: GalleryListing, photoId: string) {
  return `/showcase/api/listings/${listing.id}/media/${photoId}`;
}

export function resolveGallerySelection<T extends GalleryPhoto>(
  selectedPhotoId: string | null,
  media: readonly T[],
) {
  const selectedIndex = selectedPhotoId
    ? media.findIndex((photo) => photo.id === selectedPhotoId)
    : -1;
  const activeIndex = selectedIndex >= 0 ? selectedIndex : 0;
  return {
    active: media[activeIndex] ?? null,
    activeIndex,
    selectedPhotoId: media[activeIndex]?.id ?? null,
  };
}

export function ListingGallery({ listing }: { listing: GalleryListing }) {
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const {
    active,
    activeIndex,
    selectedPhotoId: resolvedPhotoId,
  } = resolveGallerySelection(selectedPhotoId, listing.media);

  useEffect(() => {
    if (selectedPhotoId !== resolvedPhotoId)
      setSelectedPhotoId(resolvedPhotoId);
  }, [resolvedPhotoId, selectedPhotoId]);

  return (
    <div className="product-detail-media showcase-gallery">
      {/* No width/height attributes on the active photo: with both
          present, browsers pin the intrinsic height and the CSS
          aspect-ratio (fill-crop) never applies. */}
      {active ? (
        <img
          className="showcase-gallery__active"
          src={photoSrc(listing, active.id)}
          alt={`${listing.title}, фото ${activeIndex + 1} з ${listing.media.length}`}
          fetchPriority="high"
        />
      ) : (
        <div className="card__image-fallback">Фото ще немає</div>
      )}
      {listing.media.length > 1 ? (
        <div
          className="showcase-gallery__choices"
          role="group"
          aria-label="Фотографії позиції"
        >
          {listing.media.map((photo, index) => (
            <button
              type="button"
              className="showcase-gallery__choice"
              key={photo.id}
              onClick={() => setSelectedPhotoId(photo.id)}
              aria-label={`Показати фото ${index + 1} з ${listing.media.length}`}
              aria-pressed={index === activeIndex}
            >
              <img
                src={photoSrc(listing, photo.id)}
                alt=""
                width={photo.width ?? undefined}
                height={photo.height ?? undefined}
                loading="lazy"
              />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
