/** Pure helpers for the workshop profile photo (cabinet and public pages). */

export type ProfilePhotoRef = {
  id: string;
  width?: number | null;
  height?: number | null;
};

/** Public image URL served by the storefront showcase proxy. */
export function getPublicArtisanPhotoUrl(
  handle: string,
  photoId: string,
): string {
  return `/showcase/api/artisans/${encodeURIComponent(handle)}/photo/${encodeURIComponent(photoId)}`;
}

/**
 * Private cabinet preview URL. The photo id is a cache-buster: the proxy
 * caches the image, and a replaced photo gets a new id.
 */
export function getCabinetProfilePhotoUrl(
  apiBase: string,
  photoId: string,
): string {
  return `${apiBase}/profile/photo/content?v=${encodeURIComponent(photoId)}`;
}

/** Up to two capital initials for the placeholder, or "" when none. */
export function getArtisanInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0]!.toLocaleUpperCase("uk-UA"))
    .join("");
}
