import { Modules } from "@medusajs/framework/utils";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../src/types/service-types.js";

const photo = await sharp({
  create: { width: 900, height: 600, channels: 3, background: "#336699" },
})
  .webp()
  .toBuffer();

const listing = (id: string, vendorId: string, mediaIds: string[]) => ({
  id,
  vendor_id: vendorId,
  title: "Чашка",
  description: "Глиняна чашка",
  listing_type: "product",
  category_slug: "keramika-i-posud",
  state: "approved",
  synthetic: false,
  price_uah: 500,
  current_approved_media: mediaIds.map((mediaId, position) => ({
    id: mediaId,
    storage_key: `key-${mediaId}`,
    mime_type: "image/webp",
    width: 900,
    height: 600,
    position,
  })),
});

function fakeService() {
  return {
    listPublicShowcaseCatalogListings: vi.fn(async () => [
      listing("lst_1", "vnd_1", ["a", "b"]),
      listing("lst_2", "vnd_2", ["hidden"]),
      listing("lst_3", "vnd_1", []),
      listing("lst_4", "vnd_3", ["c"]),
    ]),
    // vnd_2 is not active, so its listings are not public.
    listVendors: vi.fn(async () => [
      { id: "vnd_1", handle: "hlyna", name: "Глина" },
      { id: "vnd_3", handle: "derevo", name: "Дерево" },
    ]),
    listVendorProfiles: vi.fn(async () => [
      {
        vendor_id: "vnd_1",
        photo_id: "photo-1",
        photo_storage_key: "key-avatar",
        photo_moderation_status: "ok",
      },
      {
        vendor_id: "vnd_3",
        photo_id: "photo-3",
        photo_storage_key: "key-blocked",
        photo_moderation_status: "hard",
      },
    ]),
    listListingMedias: vi.fn(async () => []),
    listModerationDecisions: vi.fn(async () => []),
    getPublicListingMedia: vi.fn(async ({ mediaId }: { mediaId: string }) => ({
      storage_key: `key-${mediaId}`,
      mime_type: "image/webp",
    })),
  };
}

const asService = (value: unknown) => value as MarketplaceServiceType;

// Every test starts with an empty cache and a job that has not run yet.
beforeEach(() => vi.resetModules());

describe("warmResizedImages", () => {
  it("reads the original once and skips copies that already exist", async () => {
    const { getResizedImage, warmResizedImages } =
      await import("../src/modules/marketplace/listing-media-image.js");
    const read = vi.fn(async () => photo);
    await getResizedImage("warm", 480, read);
    read.mockClear();

    expect(await warmResizedImages("warm", [640, 480, 160], read)).toBe(2);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await warmResizedImages("warm", [640, 480, 160], read)).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("stops when the cache is already well filled", async () => {
    const { getResizedImage, warmResizedImages } =
      await import("../src/modules/marketplace/listing-media-image.js");
    // Noise does not compress, so a few copies are enough to fill the cache.
    const noise = await sharp({
      create: {
        width: 1200,
        height: 1200,
        channels: 3,
        background: "#808080",
        noise: { type: "gaussian", mean: 128, sigma: 90 },
      },
    })
      .png({ compressionLevel: 0 })
      .toBuffer();
    let bytes = 0;
    for (let index = 0; bytes < 16 * 1024 * 1024; index += 1) {
      expect(index).toBeLessThan(60);
      const copy = await getResizedImage(
        `noise-${index}`,
        1200,
        async () => noise,
      );
      bytes += copy.length;
    }

    const read = vi.fn(async () => photo);
    expect(await warmResizedImages("late", [640], read)).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("warmPublicPhotos", () => {
  it("prepares covers and artisan photos of public listings only", async () => {
    const { warmPublicPhotos } =
      await import("../src/modules/marketplace/public-photo-warmup.js");
    const read = vi.fn<(storageKey: string) => Promise<Buffer>>(
      async () => photo,
    );

    // Two covers in two widths and one artisan photo.
    expect(await warmPublicPhotos(asService(fakeService()), read)).toEqual({
      made: 5,
      failed: 0,
    });
    expect(read.mock.calls.map(([key]) => key)).toEqual([
      "key-a",
      "key-c",
      "key-avatar",
    ]);

    // The public routes ask for the same copies and find them ready.
    const { getResizedImage } =
      await import("../src/modules/marketplace/listing-media-image.js");
    read.mockClear();
    for (const [key, width] of [
      ["key-a", 640],
      ["key-c", 480],
      ["key-avatar", 160],
    ] as const) {
      await getResizedImage(key, width, () => read(key));
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("goes on after a photo that cannot be read", async () => {
    const { warmPublicPhotos } =
      await import("../src/modules/marketplace/public-photo-warmup.js");
    const read = async (storageKey: string) => {
      if (storageKey === "key-a") throw new Error("storage is down");
      return photo;
    };

    expect(await warmPublicPhotos(asService(fakeService()), read)).toEqual({
      made: 3,
      failed: 1,
    });
  });
});

describe("photo warm-up job", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  function container(service: unknown) {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const entries: Record<string, unknown> = {
      logger,
      [MARKETPLACE_MODULE]: service,
      [Modules.FILE]: { getAsBuffer: async () => photo },
    };
    return {
      logger,
      scope: { resolve: (key: string) => entries[key] } as never,
    };
  }

  it("runs soon after the start and then keeps a pause", async () => {
    const { default: job, config } =
      await import("../src/jobs/warm-public-photos.js");
    const service = fakeService();
    const { scope, logger } = container(service);
    expect(config.schedule).toEqual({ interval: 60_000 });

    await job(scope);
    await job(scope);
    expect(service.listPublicShowcaseCatalogListings).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith("[public-photo-warmup] made=5");

    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    await job(scope);
    expect(service.listPublicShowcaseCatalogListings).toHaveBeenCalledTimes(2);
    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it("does not start a second pass while a slow one is running", async () => {
    const { default: job } = await import("../src/jobs/warm-public-photos.js");
    const service = fakeService();
    let finish = () => {};
    service.listPublicShowcaseCatalogListings.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve([]))),
    );
    const { scope } = container(service);

    const slow = job(scope);
    vi.setSystemTime(Date.now() + 30 * 60 * 1000);
    await job(scope);
    expect(service.listPublicShowcaseCatalogListings).toHaveBeenCalledTimes(1);

    finish();
    await slow;
    await job(scope);
    expect(service.listPublicShowcaseCatalogListings).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    await job(scope);
    expect(service.listPublicShowcaseCatalogListings).toHaveBeenCalledTimes(2);
  });

  it("does nothing without photo storage", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { default: job } = await import("../src/jobs/warm-public-photos.js");
    const service = fakeService();
    await job(container(service).scope);
    expect(service.listPublicShowcaseCatalogListings).not.toHaveBeenCalled();
  });

  it("reports a failure without its details and does not throw", async () => {
    const { default: job } = await import("../src/jobs/warm-public-photos.js");
    const { scope, logger } = container({
      listPublicShowcaseCatalogListings: async () => {
        throw new Error("database details with private values");
      },
    });
    await expect(job(scope)).resolves.toBeUndefined();
    // A failed pass keeps the pause too.
    await job(scope);
    expect(logger.warn.mock.calls).toEqual([
      ["[public-photo-warmup] pass failed"],
    ]);
  });
});
