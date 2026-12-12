"use client";

import { useState, type MouseEvent } from "react";

import {
  ArtisanListingPhotos,
  ListingPhoto,
} from "@/components/artisan-listing-photos";
import type { VendorListing } from "@/lib/artisan-api";
import {
  formatListingParticipation,
  formatListingPrice,
  formatListingServiceFormats,
  formatListingVariantDetails,
} from "@/lib/artisan-listing-display";
import {
  artisanListingStateLabels,
  artisanListingTypeLabels,
  type ArtisanListingMedia,
  type ArtisanListingState,
  type ArtisanMediaUpload,
} from "@/schema/artisan-cabinet";
import { vendorCategoryOptions } from "@/schema/vendor-product";

export function canEdit(state: ArtisanListingState): boolean {
  return (
    state === "draft" || state === "changes_requested" || state === "approved"
  );
}

export function canSubmit(state: ArtisanListingState): boolean {
  return state === "draft" || state === "changes_requested";
}

export function canDelete(state: ArtisanListingState): boolean {
  return (
    state === "draft" ||
    state === "changes_requested" ||
    state === "submitted" ||
    state === "approved" ||
    state === "rejected"
  );
}

export function canEditOrSubmit(state: ArtisanListingState): boolean {
  return canEdit(state);
}

function getStateBadgeModifier(state: ArtisanListingState): string {
  switch (state) {
    case "draft":
      return "draft";
    case "submitted":
    case "under_review":
      return "review";
    case "changes_requested":
      return "changes";
    case "approved":
    case "published":
      return "approved";
    case "rejected":
    case "archived":
      return "muted";
  }
}

function getCategoryLabel(categorySlug: string | null): string {
  if (!categorySlug) return "Категорію не вказано";
  return (
    vendorCategoryOptions.find((option) => option.value === categorySlug)
      ?.label ?? "Категорію не вказано"
  );
}

function formatDecisionDate(createdAt: string | null): string | null {
  const date = createdAt ? new Date(createdAt) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("uk-UA", {
    day: "numeric",
    month: "long",
    timeZone: "Europe/Kyiv",
  }).format(date);
}

function ModerationFeedback({ listing }: { listing: VendorListing }) {
  if (listing.state !== "changes_requested" && listing.state !== "rejected") {
    return null;
  }

  const decision =
    listing.latest_decision?.to_state === listing.state
      ? listing.latest_decision
      : null;
  const rationale = decision?.rationale?.trim();
  const date = formatDecisionDate(decision?.created_at ?? null);

  return (
    <div
      className={`artisan-feedback artisan-feedback--${listing.state === "rejected" ? "rejected" : "changes"}`}
    >
      <p className="artisan-feedback__title">
        Коментар модератора
        {date ? (
          <span className="artisan-feedback__date"> · {date}</span>
        ) : null}
      </p>
      <p className="artisan-feedback__rationale">
        {rationale || "Модератор не залишив пояснення."}
      </p>
      <p className="artisan-feedback__next">
        <strong>Що далі:</strong>{" "}
        {listing.state === "changes_requested"
          ? "відредагуйте позицію та знову надішліть її на модерацію."
          : "цю позицію вже не можна змінити. Створіть нову з урахуванням коментаря."}
      </p>
    </div>
  );
}

function getPhotosLabel(
  photoCount: number,
  editable: boolean,
  limits: ArtisanMediaUpload,
): string | null {
  if (editable) {
    return photoCount === 0
      ? "Додати фото"
      : `Фото: ${photoCount} з ${limits.max_files}`;
  }
  return photoCount > 1 ? `Усі фото (${photoCount})` : null;
}

type ArtisanListingCardProps = {
  listing: VendorListing;
  mediaUpload: ArtisanMediaUpload;
  isSubmitting: boolean;
  photosOpen: boolean;
  photosBusy: boolean;
  justCreated: boolean;
  isDeleting?: boolean;
  onEdit: (
    listing: VendorListing,
    event: MouseEvent<HTMLButtonElement>,
  ) => void;
  onDuplicate?: (listing: VendorListing) => void;
  onSubmit: (listing: VendorListing) => void;
  onDelete?: (listing: VendorListing) => void;
  onTogglePhotos: (listingId: string) => void;
  onPhotoAdded: (listingId: string, photo: ArtisanListingMedia) => void;
  onPhotoRemoved: (listingId: string, photoId: string) => void;
  onPhotosBusyChange: (listingId: string, busy: boolean) => void;
  onSessionExpired: () => void;
};

export function ArtisanListingCard({
  listing,
  mediaUpload,
  isSubmitting,
  photosOpen,
  photosBusy,
  justCreated,
  isDeleting = false,
  onEdit,
  onDuplicate,
  onSubmit,
  onDelete,
  onTogglePhotos,
  onPhotoAdded,
  onPhotoRemoved,
  onPhotosBusyChange,
  onSessionExpired,
}: ArtisanListingCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const editable = canEdit(listing.state);
  const submittable = canSubmit(listing.state);
  const deletable = canDelete(listing.state);
  const photosEditable = canEdit(listing.state) && mediaUpload.enabled;
  const photosLabel = getPhotosLabel(
    listing.media.length,
    photosEditable,
    mediaUpload,
  );
  const photosPanelId = `artisan-photos-${listing.id}`;
  const cover = listing.media[0];
  const formats = formatListingServiceFormats(listing);
  const participation = formatListingParticipation(listing);
  const variants = formatListingVariantDetails(listing);

  return (
    <article>
      <div
        className={`artisan-cabinet__listing${cover ? " artisan-cabinet__listing--with-cover" : ""}`}
      >
        {cover ? (
          <div className="artisan-cabinet__listing-cover">
            <ListingPhoto
              key={cover.id}
              listingId={listing.id}
              photo={cover}
              alt={`Обкладинка: ${listing.title}`}
            />
          </div>
        ) : null}

        <div className="artisan-cabinet__listing-content">
          <div className="artisan-cabinet__listing-heading">
            <h3>{listing.title}</h3>
            <span
              className={`artisan-cabinet__type-badge artisan-cabinet__type-badge--${listing.listing_type}`}
            >
              {artisanListingTypeLabels[listing.listing_type]}
            </span>
            <span
              className={`artisan-cabinet__status-pill artisan-cabinet__status-pill--${getStateBadgeModifier(listing.state)}`}
            >
              {artisanListingStateLabels[listing.state]}
            </span>
          </div>

          <ModerationFeedback listing={listing} />

          <p className="artisan-cabinet__category">
            <span>{getCategoryLabel(listing.category_slug)}</span>
            {formats ? <span> · {formats}</span> : null}
            {listing.listing_type === "service" && listing.duration ? (
              <span> · {listing.duration}</span>
            ) : null}
          </p>
          {participation ? (
            <p className="artisan-cabinet__category">{participation}</p>
          ) : null}

          <p className="artisan-cabinet__description">{listing.description}</p>
          <p className="artisan-cabinet__price">
            {formatListingPrice(listing) ?? "Ціну не вказано"}
          </p>
          {variants.length > 0 ? (
            <ul
              className="artisan-cabinet__variants"
              aria-label="Варіанти та ціни"
            >
              {variants.map((variant, index) => (
                <li key={`${index}-${variant.priceText}`}>
                  {variant.priceText}
                  {variant.description ? (
                    <span className="artisan-cabinet__variant-description">
                      {variant.description}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="artisan-cabinet__listing-actions">
          {photosLabel ? (
            <button
              type="button"
              className="button button--secondary button--sm"
              aria-expanded={photosOpen}
              aria-controls={photosOpen ? photosPanelId : undefined}
              aria-label={`${photosLabel}: ${listing.title}`}
              onClick={() => onTogglePhotos(listing.id)}
            >
              {photosLabel}
            </button>
          ) : null}
          {onDuplicate ? (
            <button
              type="button"
              className="button button--secondary button--sm"
              onClick={() => onDuplicate(listing)}
              aria-label={`Дублювати: ${listing.title}`}
            >
              Дублювати
            </button>
          ) : null}
          {editable ? (
            <button
              type="button"
              className="button button--secondary button--sm"
              onClick={(event) => onEdit(listing, event)}
              aria-label={`Редагувати: ${listing.title}`}
            >
              Редагувати
            </button>
          ) : null}
          {submittable ? (
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={() => onSubmit(listing)}
              disabled={isSubmitting || photosBusy}
              aria-busy={isSubmitting || undefined}
              aria-label={`Надіслати на модерацію: ${listing.title}`}
            >
              {isSubmitting ? "Надсилаємо..." : "Надіслати на модерацію"}
            </button>
          ) : null}
          {!editable && !submittable ? (
            <span className="artisan-cabinet__readonly">
              {listing.state === "submitted" || listing.state === "under_review"
                ? "Позицію передано команді на перевірку. Повторно надсилати не потрібно."
                : "Редагування недоступне для цього статусу"}
            </span>
          ) : null}
          {deletable && onDelete ? (
            confirmDelete ? (
              <div className="artisan-cabinet__delete-confirm" role="alert">
                <span className="artisan-cabinet__delete-label">
                  Видалити цю позицію?
                </span>
                <button
                  type="button"
                  className="button button--danger button--sm"
                  onClick={() => {
                    setConfirmDelete(false);
                    onDelete(listing);
                  }}
                  disabled={isDeleting}
                  aria-label={`Підтвердити видалення: ${listing.title}`}
                >
                  {isDeleting ? "Видаляємо..." : "Так, видалити"}
                </button>
                <button
                  type="button"
                  className="button button--secondary button--sm"
                  onClick={() => setConfirmDelete(false)}
                  disabled={isDeleting}
                >
                  Скасувати
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="button button--secondary button--sm"
                onClick={() => setConfirmDelete(true)}
                disabled={isDeleting}
                aria-label={`Видалити: ${listing.title}`}
              >
                Видалити
              </button>
            )
          ) : null}
        </div>
      </div>

      {photosLabel ? (
        <ArtisanListingPhotos
          id={photosPanelId}
          listing={listing}
          limits={mediaUpload}
          editable={photosEditable}
          open={photosOpen}
          justCreated={justCreated}
          onPhotoAdded={onPhotoAdded}
          onPhotoRemoved={onPhotoRemoved}
          onBusyChange={onPhotosBusyChange}
          onSessionExpired={onSessionExpired}
        />
      ) : null}
    </article>
  );
}
