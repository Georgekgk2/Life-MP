import type {
  IFileModuleService,
  MedusaContainer,
} from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { MARKETPLACE_MODULE } from "../modules/marketplace/constants.js";
import { getMediaStorageStatus } from "../modules/marketplace/media-storage.js";
import { warmPublicPhotos } from "../modules/marketplace/public-photo-warmup.js";
import type { MarketplaceServiceType } from "../types/service-types.js";

const JOB_NAME = "public-photo-warmup";
const PAUSE_BETWEEN_PASSES_MS = 10 * 60 * 1000;

type Logger = {
  info: (message: string) => void;
  warn: (message: string) => void;
};

let nextPassAt = 0;

/**
 * Reduced photo copies live in memory and disappear with a restart. An interval
 * job first runs one interval after the start, so the interval is short and
 * most runs only check whether the next pass is due.
 */
export default async function warmPublicPhotosJob(
  container: MedusaContainer,
): Promise<void> {
  if (Date.now() < nextPassAt || !getMediaStorageStatus().enabled) return;
  const logger = container.resolve("logger") as Logger;
  // A slow pass must end before another one may begin.
  nextPassAt = Infinity;
  try {
    const files = container.resolve(Modules.FILE) as IFileModuleService;
    const { made, failed } = await warmPublicPhotos(
      container.resolve(MARKETPLACE_MODULE) as MarketplaceServiceType,
      (storageKey) => files.getAsBuffer(storageKey),
    );
    if (made > 0) logger.info(`[${JOB_NAME}] made=${made}`);
    if (failed > 0) logger.warn(`[${JOB_NAME}] failed=${failed}`);
  } catch {
    // Visitors still get their copies on request, so a pass may be skipped.
    logger.warn(`[${JOB_NAME}] pass failed`);
  } finally {
    nextPassAt = Date.now() + PAUSE_BETWEEN_PASSES_MS;
  }
}

export const config = {
  name: JOB_NAME,
  schedule: { interval: 60_000 },
};
