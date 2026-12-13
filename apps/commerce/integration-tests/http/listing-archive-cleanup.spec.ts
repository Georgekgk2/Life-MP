import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import {
  cleanupArchivedListing,
  findLinkedProductIds,
} from "../../src/modules/marketplace/listing-archive-cleanup.js";
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../../src/types/service-types.js";

type ArchiveService = MarketplaceServiceType & {
  createVendors(
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  createCatalogListings(
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  createListingMedias(
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  listListingMedias(
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Promise<Record<string, unknown>[]>;
  retrieveCatalogListing(id: string): Promise<Record<string, unknown> | null>;
};

medusaIntegrationTestRunner({
  inApp: true,
  testSuite: ({ getContainer }) => {
    it("returns every unshared photo key and retires media rows on archive", async () => {
      const service = getContainer().resolve(
        MARKETPLACE_MODULE,
      ) as ArchiveService;
      const vendor = await service.createVendors({
        handle: "archive-cleanup-" + Date.now(),
        name: "Архів",
        status: "active",
      });
      const vendorId = String(vendor["id"]);
      const snapshotMedia = (key: string, id: string) => ({
        id,
        storage_key: key,
        mime_type: "image/webp",
        width: 10,
        height: 10,
        size_bytes: 10,
        position: 0,
        created_at: new Date().toISOString(),
      });

      const listing = await service.createCatalogListings({
        vendor_id: vendorId,
        title: "Позиція для видалення",
        description: "Опис",
        listing_type: "product",
        category_slug: "podarunky",
        state: "approved",
        price_uah: 100,
        price_variants: [{ label: "Стандарт", price_uah: 100 }],
        approved_snapshot: {
          title: "Позиція для видалення",
          media: [
            snapshotMedia("test/published-only.webp", "published-only"),
            snapshotMedia("test/shared.webp", "published-shared"),
          ],
        },
      });
      const listingId = String(listing["id"]);
      for (const [index, key] of [
        "test/draft.webp",
        "test/shared.webp",
      ].entries()) {
        await service.createListingMedias({
          listing_id: listingId,
          vendor_id: vendorId,
          storage_key: key,
          mime_type: "image/webp",
          width: 10,
          height: 10,
          size_bytes: 10,
          position: index,
        });
      }

      // Another live listing still shows `test/shared.webp`.
      const other = await service.createCatalogListings({
        vendor_id: vendorId,
        title: "Інша позиція",
        description: "Опис",
        listing_type: "product",
        category_slug: "podarunky",
        state: "approved",
        price_uah: 100,
        price_variants: [{ label: "Стандарт", price_uah: 100 }],
        approved_snapshot: {
          title: "Інша позиція",
          media: [snapshotMedia("test/shared.webp", "other-shared")],
        },
      });

      const row = await service.retrieveCatalogListing(listingId);
      const updatedAt = row?.["updated_at"];
      const result = await service.archiveVendorCatalogListing({
        listingId,
        vendorId,
        actorId: "test-artisan",
        expectedUpdatedAt:
          updatedAt instanceof Date
            ? updatedAt.toISOString()
            : String(updatedAt),
      });

      expect(result.storageKeys.sort()).toEqual([
        "test/draft.webp",
        "test/published-only.webp",
      ]);
      expect(
        await service.listListingMedias({ listing_id: listingId }),
      ).toEqual([]);
      expect(
        await service.retrieveCatalogListing(String(other["id"])),
      ).toMatchObject({ state: "approved" });
    });

    it("finds the linked product and retires it with the stored photo", async () => {
      const container = getContainer();
      const service = container.resolve(MARKETPLACE_MODULE) as ArchiveService;
      const products = container.resolve(Modules.PRODUCT) as unknown as {
        createProducts(data: Record<string, unknown>): Promise<{ id: string }>;
        listProducts(query: Record<string, unknown>): Promise<unknown[]>;
      };
      const files = container.resolve(Modules.FILE) as unknown as {
        createFiles(data: Record<string, unknown>): Promise<{ id: string }>;
        retrieveFile(id: string): Promise<unknown>;
      };
      const remoteLink = container.resolve("remoteLink") as unknown as {
        create(links: Record<string, Record<string, unknown>>): Promise<void>;
      };

      const vendor = await service.createVendors({
        handle: "archive-product-" + Date.now(),
        name: "Товар",
        status: "active",
      });
      const listing = await service.createCatalogListings({
        vendor_id: String(vendor["id"]),
        title: "Позиція з товаром",
        description: "Опис",
        listing_type: "product",
        category_slug: "podarunky",
        state: "draft",
      });
      const listingId = String(listing["id"]);
      const product = await products.createProducts({
        title: "Позиція з товаром",
        handle: "archive-product-" + Date.now(),
        status: "draft",
      });
      await remoteLink.create({
        [MARKETPLACE_MODULE]: { catalog_listing_id: listingId },
        [Modules.PRODUCT]: { product_id: product.id },
      });
      const stored = await files.createFiles({
        filename: "archive-test.webp",
        mimeType: "image/webp",
        content: Buffer.from("webp").toString("base64"),
        access: "private",
      });

      const productIds = await findLinkedProductIds(
        container as never,
        listingId,
      );
      expect(productIds).toEqual([product.id]);

      const result = await cleanupArchivedListing(container as never, {
        listingId,
        storageKeys: [stored.id],
        productIds,
      });
      expect(result).toEqual({
        removedObjects: 1,
        failedObjects: 0,
        archivedProducts: 1,
      });
      expect(await products.listProducts({ id: product.id })).toEqual([]);
    });
  },
});
