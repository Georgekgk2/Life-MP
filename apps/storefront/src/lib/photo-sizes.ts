/**
 * Reduced copies of public photos. Keep the widths in sync with
 * `PUBLIC_IMAGE_WIDTHS` in the commerce module `listing-media-image.ts`.
 */
export const PHOTO_WIDTHS = [160, 480, 640, 1200] as const;
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number];

export function photoUrlWithWidth(url: string, width: PhotoWidth): string {
  return `${url}?w=${width}`;
}

/**
 * Reduced copies plus the original for `srcSet`. Copies are never enlarged, so
 * widths the original does not reach are left out. Without a known original
 * width the browser cannot compare candidates and only `src` is used.
 */
export function photoSrcSet(
  url: string,
  originalWidth: number | null | undefined,
): string | undefined {
  if (!originalWidth) return undefined;
  return [
    ...PHOTO_WIDTHS.filter((width) => width < originalWidth).map(
      (width) => `${photoUrlWithWidth(url, width)} ${width}w`,
    ),
    `${url} ${originalWidth}w`,
  ].join(", ");
}

/** The query to forward to commerce: only a listed width, nothing else. */
export function forwardedPhotoWidth(requestUrl: string): string {
  const requested = new URL(requestUrl).searchParams.get("w");
  const width = PHOTO_WIDTHS.find((item) => String(item) === requested);
  return width ? `?w=${width}` : "";
}
