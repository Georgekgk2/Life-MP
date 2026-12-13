import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../../src/types/service-types.js";

medusaIntegrationTestRunner({
  inApp: true,
  env: { SHOWCASE_ENABLED: "true" },
  testSuite: ({ api, getContainer }) => {
    describe("public showcase", () => {
      it("serves only approved listings of active workshops", async () => {
        const service = getContainer().resolve(
          MARKETPLACE_MODULE,
        ) as MarketplaceServiceType;
        const createVendor = async (handle: string, status: string) =>
          (await service.createVendors({ handle, name: handle, status })) as {
            id: string;
          };
        const active = await createVendor("showcase-active", "active");
        const suspended = await createVendor("showcase-susp", "suspended");
        const createListing = (
          vendor: { id: string },
          title: string,
          state: string,
        ) =>
          service.createCatalogListings({
            vendor_id: vendor.id,
            title,
            description: "Опис",
            category_slug: "podarunky",
            state,
            price_uah: 100,
          });
        const shown = await createListing(active, "Схвалена", "approved");
        const hidden = await createListing(active, "Чернетка", "draft");
        await createListing(suspended, "Призупинена", "approved");

        const { data } = await api.get("/public/showcase/listings");
        expect(data.listings.map(({ id }: { id: string }) => id)).toEqual([
          shown["id"],
        ]);
        expect(JSON.stringify(data)).not.toContain(active.id);

        const inquiry = (id: unknown) =>
          api
            .post(`/public/showcase/listings/${String(id)}/inquiries`, {
              name: "Оксана",
              email: "buyer@example.ua",
              message: "Чи є в наявності?",
              accepted_privacy: true,
              quote: { variant_index: null, label: null, price_uah: 100 },
            })
            .catch((error: { response: { status: number } }) => error.response);
        expect((await inquiry(hidden["id"])).status).toBe(404);
        // Email is not configured in tests, so a valid inquiry is not sent.
        expect((await inquiry(shown["id"])).status).toBe(503);

        const alternateInquiry = await api
          .post(`/public/showcase/listings/${String(shown["id"])}/inquiries`, {
            name: "Оксана",
            message: "Чи можна замовити?",
            accepted_privacy: true,
            reply_contact: { channel: "telegram", value: "t.me/buyer_name" },
            quote: { variant_index: null, label: null, price_uah: 100 },
          })
          .catch((error: { response: { status: number } }) => error.response);
        // Valid alternate contacts reach delivery without an email field.
        expect(alternateInquiry.status).toBe(503);

        const ambiguousInquiry = await api
          .post(`/public/showcase/listings/${String(shown["id"])}/inquiries`, {
            name: "Оксана",
            email: "buyer@example.ua",
            message: "Чи можна замовити?",
            accepted_privacy: true,
            reply_contact: { channel: "telegram", value: "buyer_name" },
            quote: { variant_index: null, label: null, price_uah: 100 },
          })
          .catch((error: { response: { status: number } }) => error.response);
        expect(ambiguousInquiry.status).toBe(400);

        const media = await api
          .get(
            `/public/showcase/listings/${String(hidden["id"])}/media/x/content`,
          )
          .catch((error: { response: { status: number } }) => error.response);
        expect(media.status).toBe(404);
      });
    });
  },
});
