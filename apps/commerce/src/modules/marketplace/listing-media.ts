import type { MedusaResponse } from "@medusajs/framework/http";
import { imageGenerationEnabled } from "../image-generation/config.js";
import { getMediaStorageStatus } from "./media-storage.js";

export const LISTING_MEDIA_MAX_FILES = 5;
export const LISTING_MEDIA_MAX_BYTES = 8 * 1024 * 1024;
const listingMediaMimeTypes = ["image/jpeg", "image/png", "image/webp"];

/** Listing states in which the vendor may add or remove photos. */
const editableListingStates = ["draft", "changes_requested", "approved"];

export type PublicListingMedia = {
  id: string;
  position: number;
  mime_type: string;
  width: number;
  height: number;
  size_bytes: number;
  created_at: string | Date;
};

export type VendorListingMedia = PublicListingMedia & {
  source: string;
  moderation_status: string;
  moderation_advisory: string | null;
};

export type AdminListingMedia = VendorListingMedia & {
  generation_model: string | null;
  moderation_categories: unknown;
  moderated_at: string | Date | null;
};

export type PublicVendorProfilePhoto = {
  id: string;
  width: number | null;
  height: number | null;
};

export type VendorProfilePhoto = {
  id: string;
  mime_type: string;
  width: number | null;
  height: number | null;
  size_bytes: number | null;
  moderation_status: string;
  moderation_advisory: string | null;
  updated_at: string | Date | null;
};

export type MediaUploadInfo = {
  enabled: boolean;
  image_generation_enabled: boolean;
  max_files: number;
  max_bytes: number;
  mime_types: string[];
};

/**
 * Carries an exact HTTP status: `MedusaError` cannot express 413/415/502/503
 * and Medusa's error handler replaces the message of every 409.
 */
export class ListingMediaError extends Error {
  readonly status: number;
  readonly type: string;

  constructor(status: number, type: string, message: string) {
    super(message);
    this.name = "ListingMediaError";
    this.status = status;
    this.type = type;
  }
}

export const listingMediaErrors = {
  notMultipart: () =>
    new ListingMediaError(
      400,
      "invalid_data",
      "Очікується multipart-запит з одним файлом у полі file.",
    ),
  corruptImage: () =>
    new ListingMediaError(
      400,
      "invalid_image",
      "Не вдалося прочитати зображення. Можливо, файл пошкоджено.",
    ),
  listingNotFound: () =>
    new ListingMediaError(
      404,
      "not_found",
      "Виріб каталогу не знайдено для поточної майстерні.",
    ),
  mediaNotFound: () =>
    new ListingMediaError(404, "not_found", "Фото не знайдено."),
  listingNotEditable: () =>
    new ListingMediaError(
      409,
      "listing_not_editable",
      "Змінювати фото можна лише в чернетці, після запиту на зміни або у схваленій позиції (після зміни вона повернеться в чернетку).",
    ),
  limitReached: () =>
    new ListingMediaError(
      409,
      "media_limit_reached",
      `До виробу можна додати не більше ${LISTING_MEDIA_MAX_FILES} фото.`,
    ),
  tooLarge: () =>
    new ListingMediaError(
      413,
      "media_too_large",
      "Фото завелике: дозволено до 8 МБ і до 40 мегапікселів.",
    ),
  unsupportedType: () =>
    new ListingMediaError(
      415,
      "unsupported_media_type",
      "Підтримуються лише фото у форматах JPEG, PNG або WebP.",
    ),
  busy: () =>
    new ListingMediaError(
      429,
      "rate_limit_exceeded",
      "Зараз завантажується забагато фото. Спробуйте за кілька секунд.",
    ),
  storageFailed: () =>
    new ListingMediaError(
      502,
      "media_storage_error",
      "Сховище фото тимчасово недоступне. Спробуйте пізніше.",
    ),
  storageUnavailable: () =>
    new ListingMediaError(
      503,
      "media_storage_unavailable",
      "Завантаження фото поки що недоступне.",
    ),
} as const;

/** Runs a route body and renders `ListingMediaError`; other errors bubble up. */
export async function withListingMediaErrors(
  res: MedusaResponse,
  handler: () => Promise<void>,
): Promise<void> {
  try {
    await handler();
  } catch (error) {
    if (!(error instanceof ListingMediaError)) throw error;
    if (error.status === 429) res.setHeader("Retry-After", "5");
    res.status(error.status).json({ type: error.type, message: error.message });
  }
}

export function assertListingMediaEditable(state: unknown): void {
  if (!editableListingStates.includes(String(state))) {
    throw listingMediaErrors.listingNotEditable();
  }
}

export function assertMediaStorageAvailable(): void {
  if (!getMediaStorageStatus().enabled) {
    throw listingMediaErrors.storageUnavailable();
  }
}

/** Allow-list projection: storage keys and tenant ids never leave the API. */
export function toPublicListingMedia(
  media: Record<string, unknown>,
): PublicListingMedia {
  return {
    id: media["id"] as string,
    position: media["position"] as number,
    mime_type: media["mime_type"] as string,
    width: media["width"] as number,
    height: media["height"] as number,
    size_bytes: media["size_bytes"] as number,
    created_at:
      (media["created_at"] as string | Date) ?? new Date().toISOString(),
  };
}

/** Vendor cabinet projection: origin and advisory moderation outcome only. */
export function toVendorListingMedia(
  media: Record<string, unknown>,
): VendorListingMedia {
  return {
    ...toPublicListingMedia(media),
    source: (media["source"] as string) ?? "upload",
    moderation_status: (media["moderation_status"] as string) ?? "ok",
    moderation_advisory:
      (media["moderation_advisory"] as string | null) ?? null,
  };
}

/** Admin projection: vendor fields plus generation and moderation detail. */
export function toAdminListingMedia(
  media: Record<string, unknown>,
): AdminListingMedia {
  return {
    ...toVendorListingMedia(media),
    generation_model: (media["generation_model"] as string | null) ?? null,
    moderation_categories: media["moderation_categories"] ?? null,
    moderated_at: (media["moderated_at"] as string | Date | null) ?? null,
  };
}

/**
 * Only automatically checked photos are public: `ok`, or `flagged` (advisory,
 * not a hard block). `hard`, `unavailable` and missing status stay private.
 */
export function isPublicVendorProfilePhotoAllowed(
  profile: Record<string, unknown> | null | undefined,
): boolean {
  const status = profile?.["photo_moderation_status"];
  return status === "ok" || status === "flagged";
}

/** Public showcase projection for a workshop profile photo; never leaks storage keys. */
export function toPublicVendorProfilePhoto(
  profile: Record<string, unknown> | null | undefined,
): PublicVendorProfilePhoto | null {
  const id = profile?.["photo_id"];
  if (typeof id !== "string" || id.length === 0) return null;
  if (!isPublicVendorProfilePhotoAllowed(profile)) return null;
  return {
    id,
    width:
      typeof profile?.["photo_width"] === "number"
        ? (profile["photo_width"] as number)
        : null,
    height:
      typeof profile?.["photo_height"] === "number"
        ? (profile["photo_height"] as number)
        : null,
  };
}

/** Vendor cabinet projection for the artisan's profile photo. */
export function toVendorProfilePhoto(
  profile: Record<string, unknown> | null | undefined,
): VendorProfilePhoto | null {
  const pub = toPublicVendorProfilePhoto(profile);
  if (!pub || !profile) return null;
  return {
    ...pub,
    mime_type:
      typeof profile["photo_mime_type"] === "string"
        ? profile["photo_mime_type"]
        : "image/webp",
    size_bytes:
      typeof profile["photo_size_bytes"] === "number"
        ? profile["photo_size_bytes"]
        : null,
    moderation_status:
      typeof profile["photo_moderation_status"] === "string"
        ? profile["photo_moderation_status"]
        : "ok",
    moderation_advisory:
      typeof profile["photo_moderation_advisory"] === "string"
        ? profile["photo_moderation_advisory"]
        : null,
    updated_at: (profile["photo_updated_at"] as string | Date | null) ?? null,
  };
}

export function getMediaUploadInfo(): MediaUploadInfo {
  return {
    enabled: getMediaStorageStatus().enabled,
    image_generation_enabled: imageGenerationEnabled(),
    max_files: LISTING_MEDIA_MAX_FILES,
    max_bytes: LISTING_MEDIA_MAX_BYTES,
    mime_types: [...listingMediaMimeTypes],
  };
}
