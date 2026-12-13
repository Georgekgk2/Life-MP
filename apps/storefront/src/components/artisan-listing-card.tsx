"use client";

import { useState, type MouseEvent } from "react";

import {
  ArtisanListingPhotos,
  ListingPhoto,
} from "@/components/artisan-listing-photos";
import type { VendorListing } from "@/lib/artisan-api";
import {
  moderationVariantIndex,
  parseModerationRationale,
} from "@/lib/moderation-variant";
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

export function canRestorePublished(
  state: ArtisanListingState,
  hasPublishedVersion: boolean,
): boolean {
  return (
    hasPublishedVersion && (state === "draft" || state === "changes_requested")
  );
}

export function getModerationVariantMessage(
  rationale: string | null | undefined,
  variants: readonly { label: string }[],
): string | null {
  const parsed = parseModerationRationale(rationale);
  if (!parsed) return null;
  const index = moderationVariantIndex(rationale, variants);
  if (index === null) {
    return "Варіант, до якого є зауваження, змінено або видалено.";
  }
  return `Стосується варіанта: ${variants[index]?.label ?? parsed.label}`;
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

function ModerationFeedback({
  listing,
  onJumpToVariant,
}: {
  listing: VendorListing;
  onJumpToVariant?: (index: number) => void;
}) {
  if (listing.state !== "changes_requested" && listing.state !== "rejected") {
    return null;
  }

  const decision =
    listing.latest_decision?.to_state === listing.state
      ? listing.latest_decision
      : null;
  const rationale = decision?.rationale?.trim();
  const parsedRationale = parseModerationRationale(rationale);
  const date = formatDecisionDate(decision?.created_at ?? null);
  const variantMessage = getModerationVariantMessage(
    rationale,
    listing.price_variants ?? [],
  );
  const variantIndex = moderationVariantIndex(
    rationale,
    listing.price_variants ?? [],
  );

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
      {variantMessage ? (
        <p className="artisan-feedback__variant" role="status">
          {variantMessage}
        </p>
      ) : null}
      <p className="artisan-feedback__rationale">
        {parsedRationale
          ? parsedRationale.body || "Модератор не залишив пояснення."
          : rationale || "Модератор не залишив пояснення."}
      </p>
      {listing.state === "changes_requested" &&
      variantIndex !== null &&
      onJumpToVariant ? (
        <button
          type="button"
          className="artisan-feedback__jump"
          onClick={() => onJumpToVariant(variantIndex)}
        >
          Перейти до варіанта {variantIndex + 1}
        </button>
      ) : null}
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
  onWithdraw?: (listing: VendorListing) => void;
  onRestorePublished?: (listing: VendorListing) => void;
  onJumpToVariant?: (listing: VendorListing, index: number) => void;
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
  onWithdraw,
  onRestorePublished,
  onJumpToVariant,
  onDelete,
  onTogglePhotos,
  onPhotoAdded,
  onPhotoRemoved,
  onPhotosBusyChange,
  onSessionExpired,
}: ArtisanListingCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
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
  const hasPublishedVersion = !!listing.published_version;
  const canRestore = canRestorePublished(listing.state, hasPublishedVersion);
  const canWithdraw =
    !!onWithdraw &&
    (listing.state === "submitted" || listing.state === "under_review");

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
            {hasPublishedVersion ? (
              <span className="artisan-cabinet__status-pill artisan-cabinet__status-pill--approved">
                Опубліковано на вітрині
              </span>
            ) : null}
          </div>

          {listing.published_version ? (
            <p className="artisan-cabinet__published-version" role="status">
              На вітрині: {listing.published_version.title}
            </p>
          ) : null}

          <ModerationFeedback
            listing={listing}
            onJumpToVariant={(index) => onJumpToVariant?.(listing, index)}
          />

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

          <p className="artisan-cabinet__inquiries">
            Звернень: {listing.inquiry_count ?? 0}
          </p>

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
          {canRestore && onRestorePublished ? (
            <button
              type="button"
              className="button button--secondary button--sm"
              onClick={() => setConfirmRestore(true)}
              disabled={isSubmitting || isDeleting || photosBusy}
              aria-label={`Повернути опубліковану версію: ${listing.title}`}
            >
              Повернути опубліковану
            </button>
          ) : null}
          {confirmRestore && canRestore && onRestorePublished ? (
            <div
              className="artisan-cabinet__withdraw-confirm"
              role="group"
              aria-label="Підтвердження відновлення опублікованої версії"
            >
              <span>
                Замінити поточну редакцію опублікованою версією? Зміни в
                чернетці буде втрачено.
              </span>
              <button
                type="button"
                className="button button--secondary button--sm"
                onClick={() => {
                  setConfirmRestore(false);
                  onRestorePublished(listing);
                }}
                disabled={isSubmitting || isDeleting || photosBusy}
                aria-label={`Підтвердити відновлення опублікованої версії: ${listing.title}`}
              >
                Так, відновити
              </button>
              <button
                type="button"
                className="button button--secondary button--sm"
                onClick={() => setConfirmRestore(false)}
                disabled={isSubmitting}
              >
                Скасувати
              </button>
            </div>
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
          {canWithdraw ? (
            confirmWithdraw ? (
              <div
                className="artisan-cabinet__withdraw-confirm"
                role="group"
                aria-label="Підтвердження відкликання"
              >
                <span>Повернути позицію в чернетки?</span>
                <button
                  type="button"
                  className="button button--secondary button--sm"
                  onClick={() => {
                    setConfirmWithdraw(false);
                    onWithdraw?.(listing);
                  }}
                  disabled={isSubmitting || isDeleting || photosBusy}
                  aria-label={`Підтвердити відкликання: ${listing.title}`}
                >
                  Так, відкликати
                </button>
                <button
                  type="button"
                  className="button button--secondary button--sm"
                  onClick={() => setConfirmWithdraw(false)}
                  disabled={isSubmitting}
                >
                  Скасувати
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="button button--secondary button--sm"
                onClick={() => setConfirmWithdraw(true)}
                disabled={isSubmitting || isDeleting || photosBusy}
                aria-label={`Відкликати з модерації: ${listing.title}`}
              >
                Відкликати з перевірки
              </button>
            )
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
                  {hasPublishedVersion
                    ? "Позицію буде знято з вітрини. Якщо хочете лише скасувати зміни — скористайтеся «Повернути опубліковану»."
                    : "Видалити цю позицію?"}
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
                  {isDeleting
                    ? "Видаляємо..."
                    : hasPublishedVersion
                      ? "Так, зняти й архівувати"
                      : "Так, видалити"}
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
