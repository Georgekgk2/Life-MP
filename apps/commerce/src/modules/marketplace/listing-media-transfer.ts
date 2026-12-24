import crypto from "node:crypto";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { IFileModuleService, Logger } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import multer from "multer";
import type { MarketplaceServiceType } from "../../types/service-types.js";
import { assertVendorListingAccess } from "./authorization.js";
import { MARKETPLACE_MODULE } from "./constants.js";
import {
  moderateListingImage,
  type ImageModerationResult,
} from "../image-generation/image-moderation.js";
import {
  assertListingMediaEditable,
  assertMediaStorageAvailable,
  LISTING_MEDIA_MAX_BYTES,
  LISTING_MEDIA_MAX_FILES,
  ListingMediaError,
  listingMediaErrors,
  toVendorListingMedia,
  toVendorProfilePhoto,
  type VendorListingMedia,
  type VendorProfilePhoto,
} from "./listing-media.js";
import {
  forgetResizedImages,
  getResizedImage,
  processListingImage,
} from "./listing-media-image.js";

type Scope = MedusaRequest["scope"];
type VendorMembership = Parameters<typeof assertVendorListingAccess>[0];

/** Room for the boundary and part headers around the single file part. */
const MULTIPART_OVERHEAD_BYTES = 16 * 1024;

/** Bounds the memory held by buffered uploads (each up to 8 MiB). */
const MAX_CONCURRENT_UPLOADS = 10;
let activeUploads = 0;

const parseSingleFile = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: LISTING_MEDIA_MAX_BYTES,
    files: 1,
    fields: 0,
    parts: 1,
  },
}).single("file");

async function readUploadedFile(
  req: MedusaRequest,
  res: MedusaResponse,
): Promise<Buffer> {
  // A connection that dropped during the earlier checks emits no more events,
  // so multer would wait for the body forever.
  if (req.destroyed) throw listingMediaErrors.notMultipart();

  await new Promise<void>((resolve, reject) => {
    parseSingleFile(
      req as unknown as Parameters<typeof parseSingleFile>[0],
      res as unknown as Parameters<typeof parseSingleFile>[1],
      (error: unknown) => {
        if (!error) return resolve();
        const tooLarge =
          error instanceof multer.MulterError &&
          error.code === "LIMIT_FILE_SIZE";
        reject(
          tooLarge
            ? listingMediaErrors.tooLarge()
            : listingMediaErrors.notMultipart(),
        );
      },
    );
  });

  const file = (req as unknown as { file?: { buffer?: Buffer } }).file;
  if (!file?.buffer?.length) throw listingMediaErrors.notMultipart();
  return file.buffer;
}

function resolveMarketplaceService(scope: Scope): MarketplaceServiceType {
  return scope.resolve(MARKETPLACE_MODULE) as MarketplaceServiceType;
}

function resolveFileService(scope: Scope): IFileModuleService {
  return scope.resolve(Modules.FILE) as IFileModuleService;
}

/** Logs the error class only: provider messages may contain storage details. */
function logStorageFailure(
  scope: Scope,
  operation: "upload" | "delete" | "read" | "resize",
  listingId: string,
  error: unknown,
): void {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER) as Logger;
  const errorName = error instanceof Error ? error.name : "UnknownError";
  logger.warn(
    `[listing-media] storage ${operation} failed for listing ${listingId} (${errorName})`,
  );
}

async function removeStoredObject(
  scope: Scope,
  listingId: string,
  storageKey: string,
): Promise<void> {
  forgetResizedImages(storageKey);
  try {
    await resolveFileService(scope).deleteFiles(storageKey);
  } catch (error) {
    logStorageFailure(scope, "delete", listingId, error);
  }
}

async function processModerateAndStoreImage(
  scope: Scope,
  logSubject: string,
  upload: Buffer,
  options?: {
    moderateImage?: typeof moderateListingImage;
  },
) {
  const image = await processListingImage(upload);
  // `processListingImage` exposes the WebP bytes as `data` (some callers
  // describe the same field as `buffer`); accept either shape.
  const processedBuffer =
    (image as unknown as { buffer?: Buffer }).buffer ?? image.data;

  let moderation: ImageModerationResult;
  try {
    moderation = await (options?.moderateImage ?? moderateListingImage)(
      processedBuffer,
      image.mimeType,
    );
  } catch {
    moderation = {
      status: "unavailable",
      model: null,
      categories: [],
      advisoryMessage: null,
      moderatedAt: new Date().toISOString(),
    };
  }

  let storageKey: string;
  try {
    const stored = await resolveFileService(scope).createFiles({
      filename: `${crypto.randomUUID()}.webp`,
      mimeType: image.mimeType,
      content: processedBuffer.toString("base64"),
      access: "private",
    });
    storageKey = stored.id;
  } catch (error) {
    logStorageFailure(scope, "upload", logSubject, error);
    throw listingMediaErrors.storageFailed();
  }

  return { storageKey, image, moderation };
}

async function runBufferedUpload<T>(
  req: MedusaRequest,
  res: MedusaResponse,
  task: (upload: Buffer) => Promise<T>,
): Promise<T> {
  if (!req.is("multipart/form-data")) throw listingMediaErrors.notMultipart();
  if (
    Number(req.headers["content-length"] ?? 0) >
    LISTING_MEDIA_MAX_BYTES + MULTIPART_OVERHEAD_BYTES
  ) {
    throw listingMediaErrors.tooLarge();
  }
  if (activeUploads >= MAX_CONCURRENT_UPLOADS) throw listingMediaErrors.busy();

  activeUploads += 1;
  try {
    const upload = await readUploadedFile(req, res);
    return await task(upload);
  } finally {
    activeUploads -= 1;
  }
}

/**
 * Single pipeline for manual uploads and generated previews: re-encode to
 * metadata-free WebP, run advisory `omni-moderation-latest` on those bytes,
 * store privately, then attach. Moderation is fail-open and never blocks.
 */
export async function storeAndAttach(
  scope: Scope,
  owner: { listingId: string; vendorId: string; actorId: string },
  upload: Buffer,
  options?: {
    source?: "upload" | "generated";
    generationModel?: string | null;
    moderateImage?: typeof moderateListingImage;
  },
): Promise<VendorListingMedia> {
  const { storageKey, image, moderation } = await processModerateAndStoreImage(
    scope,
    owner.listingId,
    upload,
    { moderateImage: options?.moderateImage },
  );

  try {
    const media = await resolveMarketplaceService(scope).attachListingMedia({
      ...owner,
      storageKey,
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
      sizeBytes: image.sizeBytes,
      source: options?.source ?? "upload",
      generationModel: options?.generationModel ?? null,
      moderationStatus: moderation.status,
      moderationCategories: moderation.categories,
      moderationAdvisory: moderation.advisoryMessage,
      moderatedAt: moderation.moderatedAt,
    });
    return toVendorListingMedia(media);
  } catch (error) {
    await removeStoredObject(scope, owner.listingId, storageKey);
    throw error;
  }
}

/**
 * Vendor photo upload. Every cheap check runs before the request body is
 * buffered; `attachListingMedia` repeats the ones that can race under a lock.
 */
export async function uploadListingMedia(
  req: MedusaRequest,
  res: MedusaResponse,
  membership: VendorMembership,
  actorId: string,
): Promise<VendorListingMedia> {
  const listing = await assertVendorListingAccess(
    membership,
    req.params["listing_id"] as string,
    req.scope,
  );
  assertMediaStorageAvailable();
  assertListingMediaEditable(listing.state);

  const existing = await resolveMarketplaceService(req.scope).listListingMedias(
    { listing_id: listing.id },
  );
  if (existing.length >= LISTING_MEDIA_MAX_FILES) {
    throw listingMediaErrors.limitReached();
  }
  return await runBufferedUpload(req, res, (upload) =>
    storeAndAttach(
      req.scope,
      { listingId: listing.id, vendorId: membership.vendor_id, actorId },
      upload,
    ),
  );
}

/**
 * Uploads or replaces the workshop profile photo on R2. Previous stored object
 * is deleted best-effort after the profile row commits.
 */
export async function uploadVendorProfilePhoto(
  req: MedusaRequest,
  res: MedusaResponse,
  membership: VendorMembership,
  actorId: string,
  options?: { moderateImage?: typeof moderateListingImage },
): Promise<VendorProfilePhoto | null> {
  assertMediaStorageAvailable();
  return await runBufferedUpload(req, res, async (upload) => {
    const vendorId = membership.vendor_id;
    const { storageKey, image, moderation } =
      await processModerateAndStoreImage(
        req.scope,
        `profile:${vendorId}`,
        upload,
        options,
      );

    try {
      const result = await resolveMarketplaceService(
        req.scope,
      ).setVendorProfilePhoto({
        vendorId,
        actorId,
        photoId: crypto.randomUUID(),
        storageKey,
        mimeType: image.mimeType,
        width: image.width,
        height: image.height,
        sizeBytes: image.sizeBytes,
        moderationStatus: moderation.status,
        moderationAdvisory: moderation.advisoryMessage,
      });
      if (result.previousStorageKey) {
        await removeStoredObject(
          req.scope,
          `profile:${vendorId}`,
          result.previousStorageKey,
        );
      }
      return toVendorProfilePhoto(result.profile);
    } catch (error) {
      await removeStoredObject(req.scope, `profile:${vendorId}`, storageKey);
      throw error;
    }
  });
}

/** Clears the workshop profile photo first; removes R2 object best-effort. */
export async function deleteVendorProfilePhoto(
  scope: Scope,
  membership: VendorMembership,
  actorId: string,
): Promise<void> {
  const vendorId = membership.vendor_id;
  const { previousStorageKey } = await resolveMarketplaceService(
    scope,
  ).clearVendorProfilePhoto({ vendorId, actorId });
  if (previousStorageKey) {
    await removeStoredObject(scope, `profile:${vendorId}`, previousStorageKey);
  }
}

/** Deletes the database row first; the stored object is removed best-effort. */
export async function deleteListingMedia(
  req: MedusaRequest,
  membership: VendorMembership,
  actorId: string,
): Promise<string> {
  const listingId = req.params["listing_id"] as string;
  const mediaId = req.params["media_id"] as string;
  const { storageKey } = await resolveMarketplaceService(
    req.scope,
  ).detachListingMedia({
    listingId,
    mediaId,
    vendorId: membership.vendor_id,
    actorId,
  });
  if (storageKey) await removeStoredObject(req.scope, listingId, storageKey);
  return mediaId;
}

export async function sendStoredImageContent(
  req: MedusaRequest,
  res: MedusaResponse,
  params: {
    storageKey: string;
    mimeType: string;
    logSubject: string;
    /** Already validated with `parsePublicImageWidth`. */
    width?: number | null;
  },
): Promise<void> {
  assertMediaStorageAvailable();

  const readOriginal = async (): Promise<Buffer> => {
    try {
      return await resolveFileService(req.scope).getAsBuffer(params.storageKey);
    } catch (error) {
      logStorageFailure(req.scope, "read", params.logSubject, error);
      throw listingMediaErrors.storageFailed();
    }
  };

  let content: Buffer | null = null;
  let mimeType = params.mimeType;
  if (params.width) {
    try {
      content = await getResizedImage(
        params.storageKey,
        params.width,
        readOriginal,
      );
      mimeType = "image/webp";
    } catch (error) {
      if (error instanceof ListingMediaError) throw error;
      // A photo that cannot be resized is still served in full size.
      logStorageFailure(req.scope, "resize", params.logSubject, error);
    }
  }
  content ??= await readOriginal();

  res
    .status(200)
    .set({
      "Content-Type": mimeType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": "inline",
    })
    .send(content);
}

/**
 * Sends the photo bytes. The caller authorizes the request; `vendorId` scopes
 * the lookup to one workshop.
 */
export async function sendListingMediaContent(
  req: MedusaRequest,
  res: MedusaResponse,
  scope: {
    vendorId?: string;
    media?: { storage_key: string; mime_type: string };
    width?: number | null;
  } = {},
): Promise<void> {
  const listingId = req.params["listing_id"] as string;
  const [foundMedia] = scope.media
    ? []
    : await resolveMarketplaceService(req.scope).listListingMedias({
        id: req.params["media_id"],
        listing_id: listingId,
        ...(scope.vendorId ? { vendor_id: scope.vendorId } : {}),
      });
  const media = scope.media ?? foundMedia;
  if (!media) throw listingMediaErrors.mediaNotFound();
  await sendStoredImageContent(req, res, {
    storageKey: media["storage_key"] as string,
    mimeType: media["mime_type"] as string,
    logSubject: listingId,
    width: scope.width ?? null,
  });
}
