import sharp from "sharp";
import { ListingMediaError, listingMediaErrors } from "./listing-media.js";

const MAX_INPUT_PIXELS = 40_000_000;
const MAX_OUTPUT_EDGE_PX = 1600;
const WEBP_QUALITY = 82;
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
