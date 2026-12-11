import type { ArtisanMediaUpload } from "@/schema/artisan-cabinet";

/** Larger originals are not worth decoding in a phone browser. */
const MAX_DOWNSCALE_SOURCE_BYTES = 40 * 1024 * 1024;
const DOWNSCALE_MAX_SIDE = 2560;
const DOWNSCALE_QUALITY = 0.85;

export const HEIC_MESSAGE =
  "Це фото у форматі HEIC з iPhone — він поки не підтримується. Збережіть фото як JPEG або ввімкніть на iPhone: «Параметри» → «Камера» → «Формати» → «Найсумісніший».";
export const UNSUPPORTED_TYPE_MESSAGE =
  "Цей формат не підтримується. Оберіть фото у форматі JPEG, PNG або WebP.";

export function formatMegabytes(bytes: number): string {
  const megabytes = Math.round((bytes / (1024 * 1024)) * 10) / 10;
  return `${String(megabytes).replace(".", ",")}\u00a0МБ`;
}

export function tooLargeMessage(maxBytes: number): string {
  return `Фото завелике — дозволено до ${formatMegabytes(maxBytes)}. Зменште його та спробуйте ще раз.`;
}

function isHeic(file: File): boolean {
  return (
    /^image\/hei[cf]/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)
  );
}

/** Returns a message for the artisan, or `null` when the file can be sent. */
export function getPhotoTypeError(
  file: File,
  limits: Pick<ArtisanMediaUpload, "mime_types">,
): string | null {
  if (isHeic(file)) return HEIC_MESSAGE;
  if (!limits.mime_types.includes(file.type)) return UNSUPPORTED_TYPE_MESSAGE;
  return null;
}

async function downscalePhoto(file: File): Promise<File | null> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(
      1,
      DOWNSCALE_MAX_SIDE / Math.max(bitmap.width, bitmap.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));

    const context = canvas.getContext("2d");
    if (!context) return null;
    // JPEG has no transparency: without this, clear areas would turn black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", DOWNSCALE_QUALITY),
    );
    return blob ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : null;
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

/**
 * Returns the file to upload, shrinking oversized photos in the browser.
 * `null` means the photo is too large and could not be reduced.
 */
export async function fitPhotoToLimit(
  file: File,
  maxBytes: number,
): Promise<File | null> {
  if (file.size <= maxBytes) return file;
  if (file.size > MAX_DOWNSCALE_SOURCE_BYTES) return null;

  const smaller = await downscalePhoto(file);
  return smaller && smaller.size <= maxBytes ? smaller : null;
}
