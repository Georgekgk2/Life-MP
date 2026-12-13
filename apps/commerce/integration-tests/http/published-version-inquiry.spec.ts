import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../../src/types/service-types.js";

medusaIntegrationTestRunner({
  inApp: true,
  env: { SHOWCASE_ENABLED: "true" },
  testSuite: ({ api, getContainer }) => {
    it("quotes only the approved version and restricts restore to the owner and current revision", async () => {
      const service = getContainer().resolve(
        MARKETPLACE_MODULE,
      ) as MarketplaceServiceType & {
        createListingMedias(
          data: Record<string, unknown>,
        ): Promise<Record<string, unknown>>;
        updateVendors(data: {
          id: string;
          status: "suspended";
        }): Promise<unknown>;
      };
      const vendor = await service.createVendors({
        handle: "quote-workshop",
        name: "Тест",
        status: "active",
      });
      const vendorId = String(vendor["id"]);
      const variants = [
        { label: "Мала", price_uah: 120 },
        { label: "Велика", price_uah: 230 },
      ];
      const listing = await service.createCatalogListings({
        vendor_id: vendorId,
        title: "Чашка",
        description: "Кераміка",
        category_slug: "podarunky",
        state: "approved",
        price_uah: 120,
        price_variants: variants,
      });
      const listingId = String(listing["id"]);
      const identity = { vendorId, listingId, actorId: "synthetic-owner" };
      const stamp = async () => {
        const row = await service.retrieveCatalogListing(listingId);
        if (!row) throw new Error("Missing test listing");
        return new Date(row["updated_at"] as string).toISOString();
      };
      const photo = await service.createListingMedias({
        listing_id: listingId,
        vendor_id: vendorId,
        storage_key: "test/approved.jpg",
        mime_type: "image/jpeg",
        width: 300,
        height: 300,
        size_bytes: 100,
        position: 0,
      });
      const mediaId = String(photo["id"]);
      const counts = () =>
        service.getVendorListingInquiryCounts({
          vendorId,
          listingIds: [listingId],
        });
      expect(await counts()).toEqual([]);
      for (const tenant_id of [vendorId, vendorId, "another-workshop"]) {
        await service.createAuditEvents({
          actor_id: "public",
          actor_type: "public_visitor",
          action: "listing_inquiry.sent",
          tenant_id,
          listing_id: listingId,
          payload: {},
        });
      }
      expect(await counts()).toEqual([
        { listing_id: listingId, inquiry_count: 2 },
      ]);
      const original = await stamp();
      const edit = () =>
        service.updateVendorCatalogListing({
          ...identity,
          expectedUpdatedAt: original,
          updates: {
            title: "Приватна редакція",
            price_uah: 150,
            price_variants: [
              { label: "Мала", price_uah: 150 },
              { label: "Велика", price_uah: 300 },
            ],
          },
        });
      const writes = await Promise.allSettled([edit(), edit()]);
      expect(writes.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const publicRows = async () =>
        (await api.get("/public/showcase/listings")).data.listings;
      const published = await publicRows();
      expect(published).toEqual([
        expect.objectContaining({
          id: listingId,
          title: "Чашка",
          price_uah: 120,
          price_variants: variants.map((v) => ({
            ...v,
            description: null,
            free: false,
          })),
        }),
      ]);
      expect(JSON.stringify(published)).not.toMatch(
        /Приватна редакція|approved_snapshot|storage_key/,
      );
      const quote = async (price: number) =>
        api
          .post(`/public/showcase/listings/${listingId}/inquiries`, {
            name: "Тест",
            email: "synthetic@example.invalid",
            message: "Уточніть, будь ласка, розмір.",
            accepted_privacy: true,
            quote: { variant_index: 1, label: "Велика", price_uah: price },
          })
          .catch(
            (e: { response: { status: number; data: unknown } }) => e.response,
          );
      const stale = await quote(300);
      expect(stale.status).toBe(409);
      expect(stale.data).toMatchObject({
        type: "quote_changed",
        current_quote: { variant_index: 1, label: "Велика", price_uah: 230 },
      });
      // No mail transport is configured in the isolated test environment.
      expect((await quote(230)).status).toBe(503);
      expect(
        await service.detachListingMedia({ ...identity, mediaId }),
      ).toMatchObject({ storageKey: null });
      const replacement = await service.attachListingMedia({
        ...identity,
        storageKey: "test/private.jpg",
        mimeType: "image/jpeg",
        width: 300,
        height: 300,
        sizeBytes: 100,
      });
      const oldPhoto = () =>
        service.getPublicListingMedia({ listingId, mediaId });
      expect(await oldPhoto()).toMatchObject({
        storage_key: "test/approved.jpg",
      });
      expect(
        await service.getPublicListingMedia({
          listingId,
          mediaId: String(replacement["id"]),
        }),
      ).toBeNull();
      expect(await publicRows()).toEqual(published);
      await service.submitCatalogListing(identity);
      const revision = await stamp();
      const approval = {
        listingId,
        reviewerId: "synthetic-reviewer",
        reviewerRole: "compliance_reviewer" as const,
        targetState: "approved" as const,
        expectedState: "submitted",
        expectedUpdatedAt: revision,
      };
      await expect(
        service.restorePublishedVendorCatalogListing({
          ...identity,
          expectedUpdatedAt: revision,
        }),
      ).rejects.toThrow();
      await expect(
        service.withdrawVendorCatalogListing({
          ...identity,
          vendorId: "other-vendor",
          expectedUpdatedAt: revision,
        }),
      ).rejects.toThrow();
      expect(
        await service.withdrawVendorCatalogListing({
          ...identity,
          expectedUpdatedAt: revision,
        }),
      ).toMatchObject({ state: "draft" });
      await expect(service.decideCatalogListing(approval)).rejects.toThrow();
      expect(await publicRows()).toEqual(published);
      expect(await counts()).toEqual([
        { listing_id: listingId, inquiry_count: 2 },
      ]);
      const restore = { ...identity, expectedUpdatedAt: await stamp() };
      await expect(
        service.restorePublishedVendorCatalogListing({
          ...restore,
          vendorId: "other-vendor",
        }),
      ).rejects.toThrow();
      await expect(
        service.restorePublishedVendorCatalogListing({
          ...restore,
          expectedUpdatedAt: original,
        }),
      ).rejects.toThrow();
      expect(
        (await service.restorePublishedVendorCatalogListing(restore))
          .orphanedMediaCount,
      ).toBe(1);
      expect(await oldPhoto()).toMatchObject({
        storage_key: "test/approved.jpg",
      });
      expect(await service.retrieveCatalogListing(listingId)).toMatchObject({
        state: "approved",
        title: "Чашка",
        price_uah: 120,
      });
      expect(await publicRows()).toEqual(published);
      await expect(
        service.archiveVendorCatalogListing({
          ...identity,
          expectedUpdatedAt: original,
        }),
      ).rejects.toThrow("Позицію змінено паралельно");
      expect(await publicRows()).toEqual(published);
      await service.updateVendors({ id: vendorId, status: "suspended" });
      expect(await publicRows()).toEqual([]);
      expect((await quote(230)).status).toBe(404);
      await service.archiveVendorCatalogListing({
        ...identity,
        expectedUpdatedAt: await stamp(),
      });
      expect(await oldPhoto()).toBeNull();
    });
  },
});
