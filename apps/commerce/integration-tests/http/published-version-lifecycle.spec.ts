import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../../src/types/service-types.js";

type LifecycleService = MarketplaceServiceType & {
  createVendors(
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  createCatalogListings(
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  createListingMedias(
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  updateListingMedias(data: Record<string, unknown>): Promise<unknown>;
  retrieveCatalogListing(id: string): Promise<Record<string, unknown> | null>;
  updateVendors(data: Record<string, unknown>): Promise<unknown>;
};

medusaIntegrationTestRunner({
  inApp: true,
  env: { SHOWCASE_ENABLED: "true" },
  testSuite: ({ api, getContainer }) => {
    it("preserves published data through edits, explicit withdrawal, moderation, and archive", async () => {
      const service = getContainer().resolve(
        MARKETPLACE_MODULE,
      ) as LifecycleService;
      const vendor = await service.createVendors({
        handle: "versions-" + Date.now(),
        name: "Версії",
        status: "active",
      });
      const vendorId = String(vendor["id"]);
      const listing = await service.createCatalogListings({
        vendor_id: vendorId,
        title: "Схвалене горнятко",
        description: "Початковий опис",
        listing_type: "product",
        category_slug: "podarunky",
        state: "approved",
        price_uah: 250,
        price_variants: [{ label: "Стандарт", price_uah: 250 }],
      });
      const listingId = String(listing["id"]);
      const media = await service.createListingMedias({
        listing_id: listingId,
        vendor_id: vendorId,
        storage_key: "test/published.jpg",
        mime_type: "image/jpeg",
        width: 320,
        height: 240,
        size_bytes: 100,
        position: 0,
      });
      const mediaId = String(media["id"]);
      const stamp = async () => {
        const row = await service.retrieveCatalogListing(listingId);
        if (!row) throw new Error("Missing test listing");
        const value = row["updated_at"];
        return value instanceof Date
          ? value.toISOString()
          : new Date(String(value)).toISOString();
      };
      const publicRows = async () =>
        (await api.get("/public/showcase/listings")).data.listings as Record<
          string,
          unknown
        >[];
      const identity = { listingId, vendorId, actorId: "synthetic-owner" };

      await service.updateVendorCatalogListing({
        ...identity,
        expectedUpdatedAt: await stamp(),
        updates: {
          title: "Приватна редакція",
          description: "Новий текст на перевірці",
          price_uah: 450,
          price_variants: [{ label: "Стандарт", price_uah: 450 }],
        },
      });
      const published = await publicRows();
      expect(published).toEqual([
        expect.objectContaining({
          id: listingId,
          title: "Схвалене горнятко",
          description: "Початковий опис",
          price_uah: 250,
          media: [expect.objectContaining({ id: mediaId })],
        }),
      ]);
      expect(
        await service.getPublicListingMedia({ listingId, mediaId }),
      ).toMatchObject({ storage_key: "test/published.jpg" });

      await expect(
        service.withdrawVendorCatalogListing({
          ...identity,
          expectedUpdatedAt: await stamp(),
        }),
      ).rejects.toThrow();

      await service.submitCatalogListing(identity);
      await service.withdrawVendorCatalogListing({
        ...identity,
        expectedUpdatedAt: await stamp(),
      });
      expect(await service.retrieveCatalogListing(listingId)).toMatchObject({
        state: "draft",
        title: "Приватна редакція",
      });
      expect(await publicRows()).toEqual(published);

      await service.submitCatalogListing(identity);
      await service.decideCatalogListing({
        listingId,
        reviewerId: "synthetic-reviewer",
        reviewerRole: "compliance_reviewer",
        targetState: "under_review",
        expectedState: "submitted",
        expectedUpdatedAt: await stamp(),
      });
      const withdrawnReviewTimestamp = await stamp();
      await service.withdrawVendorCatalogListing({
        ...identity,
        expectedUpdatedAt: withdrawnReviewTimestamp,
      });
      await expect(
        service.decideCatalogListing({
          listingId,
          reviewerId: "synthetic-reviewer",
          reviewerRole: "compliance_reviewer",
          targetState: "approved",
          expectedState: "under_review",
          expectedUpdatedAt: withdrawnReviewTimestamp,
        }),
      ).rejects.toThrow();
      expect(await publicRows()).toEqual(published);

      await service.submitCatalogListing(identity);
      await service.decideCatalogListing({
        listingId,
        reviewerId: "synthetic-reviewer",
        reviewerRole: "compliance_reviewer",
        targetState: "approved",
        expectedState: "submitted",
        expectedUpdatedAt: await stamp(),
      });
      expect(await publicRows()).toEqual([
        expect.objectContaining({
          id: listingId,
          title: "Приватна редакція",
          price_uah: 450,
        }),
      ]);

      const approvedRow = await service.retrieveCatalogListing(listingId);
      const staleSnapshot = approvedRow?.["approved_snapshot"];
      expect(staleSnapshot).toBeTruthy();
      await service.updateListingMedias({
        id: mediaId,
        deleted_at: new Date(),
      });
      const currentMedia = await service.createListingMedias({
        listing_id: listingId,
        vendor_id: vendorId,
        storage_key: "test/current-approved.jpg",
        mime_type: "image/jpeg",
        width: 640,
        height: 480,
        size_bytes: 200,
        position: 0,
      });
      const currentMediaId = String(currentMedia["id"]);
      await service.updateCatalogListings({
        id: listingId,
        title: "Актуальне схвалене горнятко",
        description: "Оновлений схвалений опис",
        price_uah: 475,
        price_variants: [{ label: "Актуальна ціна", price_uah: 475 }],
        approved_snapshot: staleSnapshot,
      });
      expect(await publicRows()).toEqual([
        expect.objectContaining({
          id: listingId,
          title: "Актуальне схвалене горнятко",
          description: "Оновлений схвалений опис",
          price_uah: 475,
          media: [expect.objectContaining({ id: currentMediaId })],
        }),
      ]);
      expect(
        await service.getPublicListingMedia({ listingId, mediaId }),
      ).toBeNull();
      expect(
        await service.getPublicListingMedia({
          listingId,
          mediaId: currentMediaId,
        }),
      ).toMatchObject({ storage_key: "test/current-approved.jpg" });

      await service.decideCatalogListing({
        listingId,
        reviewerId: "synthetic-reviewer",
        reviewerRole: "compliance_reviewer",
        targetState: "rejected",
        expectedState: "approved",
        expectedUpdatedAt: await stamp(),
      });
      expect(await publicRows()).toEqual([]);
      expect(
        await service.getPublicListingMedia({ listingId, mediaId }),
      ).toBeNull();
      expect(await service.retrieveCatalogListing(listingId)).toMatchObject({
        state: "rejected",
        approved_snapshot: null,
      });
      await expect(
        service.restorePublishedVendorCatalogListing({
          ...identity,
          expectedUpdatedAt: await stamp(),
        }),
      ).rejects.toThrow();

      await service.archiveVendorCatalogListing({
        ...identity,
        expectedUpdatedAt: await stamp(),
      });
      expect(await publicRows()).toEqual([]);
      expect(
        await service.getPublicListingMedia({ listingId, mediaId }),
      ).toBeNull();

      await service.updateVendors({ id: vendorId, status: "suspended" });
    });

    it("serializes approval against a concurrent explicit withdrawal", async () => {
      const service = getContainer().resolve(
        MARKETPLACE_MODULE,
      ) as LifecycleService;
      const vendor = await service.createVendors({
        handle: "withdraw-race-" + Date.now(),
        name: "Перевірка гонки",
        status: "active",
      });
      const vendorId = String(vendor["id"]);
      const listing = await service.createCatalogListings({
        vendor_id: vendorId,
        title: "Тестова позиція",
        description: "Позиція для перевірки транзакцій.",
        listing_type: "product",
        category_slug: "podarunky",
        state: "submitted",
        price_uah: 100,
      });
      const listingId = String(listing["id"]);
      const row = await service.retrieveCatalogListing(listingId);
      if (!row) throw new Error("Missing test listing");
      const updatedAt =
        row["updated_at"] instanceof Date
          ? row["updated_at"].toISOString()
          : new Date(String(row["updated_at"])).toISOString();
      const identity = {
        listingId,
        vendorId,
        actorId: "synthetic-owner",
        expectedUpdatedAt: updatedAt,
      };

      const outcomes = await Promise.allSettled([
        service.withdrawVendorCatalogListing(identity),
        service.decideCatalogListing({
          listingId,
          reviewerId: "synthetic-reviewer",
          reviewerRole: "compliance_reviewer",
          targetState: "approved",
          expectedState: "submitted",
          expectedUpdatedAt: updatedAt,
        }),
      ]);
      expect(
        outcomes.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      expect(await service.retrieveCatalogListing(listingId)).toMatchObject({
        state: expect.stringMatching(/^(draft|approved)$/),
      });
    });
  },
});
