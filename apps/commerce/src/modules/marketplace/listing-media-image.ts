import sharp from "sharp";
import { ListingMediaError, listingMediaErrors } from "./listing-media.js";

const MAX_INPUT_PIXELS = 40_000_000;
const MAX_OUTPUT_EDGE_PX = 1600;
const WEBP_QUALITY = 82;
const RESIZED_WEBP_QUALITY = 78;
const RESIZED_CACHE_MAX_BYTES = 24 * 1024 * 1024;

/**
 * Widths a public photo URL may ask for with `?w=`. A short fixed list keeps
 * the number of resizes per photo bounded. Keep in sync with
 * `apps/storefront/src/lib/photo-sizes.ts`.
 */
export const PUBLIC_IMAGE_WIDTHS = [160, 480, 640, 1200] as const;
const PROCESSING_TIMEOUT_SECONDS = 30;

// The commerce container has 768 MB of RAM: one decode at a time, one libvips
// thread and no libvips operation cache.
sharp.concurrency(1);
sharp.cache(false);

type ListingImageFormat = "jpeg" | "png" | "webp";

export type ProcessedListingImage = {
  data: Buffer;
  mimeType: "image/webp";
  width: number;
  height: number;
  sizeBytes: number;
};

const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

/** Detects the format from magic bytes; the client MIME type is ignored. */
export function detectListingImageFormat(
  bytes: Buffer,
): ListingImageFormat | null {
  if (bytes.subarray(0, 3).equals(JPEG_SIGNATURE)) return "jpeg";
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

export function createSemaphore(limit: number) {
  let active = 0;
  const waiting: Array<() => void> = [];

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= limit) {
      // The finishing task hands its slot over, so `active` stays unchanged.
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      active += 1;
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}

const runImageProcessing = createSemaphore(1);

async function reencode(
  input: Buffer,
  format: ListingImageFormat,
): Promise<ProcessedListingImage> {
  try {
    const image = sharp(input, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: "error",
      animated: false,
    });
    if ((await image.metadata()).format !== format) {
      throw listingMediaErrors.unsupportedType();
    }

    // sharp drops EXIF/GPS/XMP/ICC unless told otherwise, so the orientation
    // tag has to be applied to the pixels first.
    const { data, info } = await image
      .autoOrient()
      .resize({
        width: MAX_OUTPUT_EDGE_PX,
        height: MAX_OUTPUT_EDGE_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: WEBP_QUALITY })
      .timeout({ seconds: PROCESSING_TIMEOUT_SECONDS })
      .toBuffer({ resolveWithObject: true });

    return {
      data,
      mimeType: "image/webp",
      width: info.width,
      height: info.height,
      sizeBytes: data.length,
    };
  } catch (error) {
    if (error instanceof ListingMediaError) throw error;
    if (error instanceof Error && /pixel limit/i.test(error.message)) {
      throw listingMediaErrors.tooLarge();
    }
    throw listingMediaErrors.corruptImage();
  }
}

/** Validates an untrusted upload and re-encodes it as metadata-free WebP. */
export async function processListingImage(
  input: Buffer,
): Promise<ProcessedListingImage> {
  const format = detectListingImageFormat(input);
  if (!format) throw listingMediaErrors.unsupportedType();
  return await runImageProcessing(() => reencode(input, format));
}

/** The requested width when it is on the list, otherwise `null` (full photo). */
export function parsePublicImageWidth(value: unknown): number | null {
  return (
    PUBLIC_IMAGE_WIDTHS.find((width) => String(width) === String(value)) ?? null
  );
}

/** Least recently used first. Keys contain the immutable storage key. */
const resizedImages = new Map<string, Buffer>();
const pendingResizes = new Map<string, Promise<Buffer>>();
let resizedBytes = 0;

function dropResizedImage(key: string): void {
  resizedBytes -= resizedImages.get(key)?.length ?? 0;
  resizedImages.delete(key);
}

function cacheResizedImage(key: string, data: Buffer): void {
  resizedImages.set(key, data);
  resizedBytes += data.length;
  for (const oldest of resizedImages.keys()) {
    if (resizedBytes <= RESIZED_CACHE_MAX_BYTES) break;
    dropResizedImage(oldest);
  }
}

/** Forgets the resized copies of a deleted photo. */
export function forgetResizedImages(storageKey: string): void {
  for (const width of PUBLIC_IMAGE_WIDTHS) {
    dropResizedImage(`${width}:${storageKey}`);
    // A resize still running for this photo must not be cached.
    pendingResizes.delete(`${width}:${storageKey}`);
  }
}

/**
 * WebP copy of a stored photo, at most `width` px wide. A small in-memory cache
 * saves both the storage read and the resize; the caller must authorize the
 * request before calling this.
 */
export async function getResizedImage(
  storageKey: string,
  width: number,
  readOriginal: () => Promise<Buffer>,
): Promise<Buffer> {
  const key = `${width}:${storageKey}`;
  const cached = resizedImages.get(key);
  if (cached) {
    resizedImages.delete(key);
    resizedImages.set(key, cached);
    return cached;
  }

  const pending = pendingResizes.get(key);
  if (pending) return await pending;

  const task = (async () => {
    const original = await readOriginal();
    return await runImageProcessing(() =>
      sharp(original, { limitInputPixels: MAX_INPUT_PIXELS, animated: false })
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: RESIZED_WEBP_QUALITY })
        .timeout({ seconds: PROCESSING_TIMEOUT_SECONDS })
        .toBuffer(),
    );
  })();
  pendingResizes.set(key, task);
  try {
    const data = await task;
    if (pendingResizes.get(key) === task) cacheResizedImage(key, data);
    return data;
  } finally {
    if (pendingResizes.get(key) === task) pendingResizes.delete(key);
  }
}

/** Leaves room in the cache for the widths visitors ask for themselves. */
const WARM_CACHE_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Makes the missing copies of a public photo before a visitor asks for them and
 * returns how many were made. The original is read at most once, and nothing is
 * made when the cache is already well filled, so copies in use stay cached.
 */
export async function warmResizedImages(
  storageKey: string,
  widths: readonly number[],
  readOriginal: () => Promise<Buffer>,
): Promise<number> {
  let original: Promise<Buffer> | undefined;
  let made = 0;
  for (const width of widths) {
    if (resizedImages.has(`${width}:${storageKey}`)) continue;
    if (resizedBytes >= WARM_CACHE_MAX_BYTES) break;
    await getResizedImage(
      storageKey,
      width,
      () => (original ??= readOriginal()),
    );
    made += 1;
  }
  return made;
}
