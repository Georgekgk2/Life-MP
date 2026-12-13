import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import seedCatalogProviderCore from "../../src/scripts/seed-catalog-provider-core";
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace/constants";
import jwt from "jsonwebtoken";

type ErrorWithResponse = {
  response: {
    status: number;
    data?: Record<string, unknown>;
  };
};

type VendorRecord = {
  id: string;
  handle: string;
};

type ListingRecord = {
  id: string;
  vendor_id: string;
  state: string;
  visibility: string;
  synthetic: boolean;
};

type MarketplaceServiceType = {
  listVendors(filters: Record<string, unknown>): Promise<VendorRecord[]>;
  listCatalogListings(
    filters: Record<string, unknown>,
  ): Promise<ListingRecord[]>;
};

medusaIntegrationTestRunner({
  inApp: true,
  env: {
    ALLOW_SYNTHETIC_CATALOG: "true",
    OPENAI_API_KEY: "test-key-only",
    OPENAI_ASSISTANT_ENABLED: "true",
  },
  testSuite: ({ api, getContainer, dbConfig }) => {
    let vendorA: VendorRecord;
    let vendorB: VendorRecord;
    let listingB: ListingRecord;
    let vendorAToken = "";

    const authHeaders = (token: string) => ({
      Authorization: `Bearer ${token}`,
    });

    const createVendorToken = (authIdentityId: string) =>
      jwt.sign(
        {
          actor_id: `actor_${authIdentityId}`,
          actor_type: "vendor",
          auth_identity_id: authIdentityId,
        },
        process.env.JWT_SECRET || "local_jwt_secret_change_me_in_production",
      );

    const createDraftListing = async (token: string, title: string) => {
      const response = await api.post(
        "/vendor/marketplace/listings",
        {
          title,
          description: "Опис тестового виробу для authenticated vendor flow.",
          price_uah: 250,
        },
        { headers: authHeaders(token) },
      );
      expect(response.status).toBe(201);
      return response.data.listing as ListingRecord;
    };

    beforeAll(async () => {
      const container = getContainer();
      await seedCatalogProviderCore({ container } as never);

      const marketplaceService = container.resolve(
        MARKETPLACE_MODULE,
      ) as unknown as MarketplaceServiceType;
      [vendorA] = await marketplaceService.listVendors({
        handle: "etno-studio",
      });
      [vendorB] = await marketplaceService.listVendors({
        handle: "polissia-craft",
      });

      [listingB] = await marketplaceService.listCatalogListings({
        vendor_id: vendorB.id,
      });

      vendorAToken = createVendorToken("auth_identity_vendor_a_owner");
    });

    describe("Authenticated vendor tenant isolation", () => {
      it("lists only listings owned by the authenticated vendor", async () => {
        const response = await api.get("/vendor/marketplace/listings", {
          headers: authHeaders(vendorAToken),
        });

        expect(response.status).toBe(200);
        expect(response.data.listings.length).toBeGreaterThan(0);
        expect(
          response.data.listings.every(
            (listing: ListingRecord) => listing.vendor_id === vendorA.id,
          ),
        ).toBe(true);
        expect(
          response.data.listings.some(
            (listing: ListingRecord) => listing.vendor_id === vendorB.id,
          ),
        ).toBe(false);
      });

      it("rejects cross-tenant listing reads, updates, and submits", async () => {
        const readResponse = await api
          .get(`/vendor/marketplace/listings/${listingB.id}`, {
            headers: authHeaders(vendorAToken),
          })
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        const updateResponse = await api
          .patch(
            `/vendor/marketplace/listings/${listingB.id}`,
            { title: "Спроба змінити чужий виріб" },
            { headers: authHeaders(vendorAToken) },
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        const submitResponse = await api
          .post(
            `/vendor/marketplace/listings/${listingB.id}/submit`,
            {},
            { headers: authHeaders(vendorAToken) },
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);

        expect(readResponse.status).toBe(404);
        expect(updateResponse.status).toBe(404);
        expect(submitResponse.status).toBe(404);
      });

      it("creates and submits a draft under the authenticated vendor tenant", async () => {
        const created = await createDraftListing(
          vendorAToken,
          `Authenticated vendor ${Date.now()}`,
        );

        expect(created.vendor_id).toBe(vendorA.id);
        expect(created.state).toBe("draft");
        expect(created.visibility).toBe("internal");
        expect(created.synthetic).toBe(false);

        const submittedResponse = await api.post(
          `/vendor/marketplace/listings/${created.id}/submit`,
          {},
          { headers: authHeaders(vendorAToken) },
        );

        expect(submittedResponse.status).toBe(200);
        expect(submittedResponse.data.listing).toMatchObject({
          id: created.id,
          vendor_id: vendorA.id,
          state: "submitted",
        });

        const expectedUpdatedAt = new Date(
          submittedResponse.data.listing.updated_at,
        ).toISOString();
        const listingUrl = "/vendor/marketplace/listings/" + created.id;
        const staleResponse = await api
          .delete(listingUrl, {
            data: {
              expected_updated_at: new Date(
                new Date(expectedUpdatedAt).getTime() - 1000,
              ).toISOString(),
            },
            headers: authHeaders(vendorAToken),
          })
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(staleResponse.status).toBe(409);

        const deleteResponse = await api.delete(listingUrl, {
          data: { expected_updated_at: expectedUpdatedAt },
          headers: authHeaders(vendorAToken),
        });
        expect(deleteResponse.status).toBe(200);
        expect(deleteResponse.data).toEqual({ deleted: true, id: created.id });
      });

      it("does not accept a client-supplied vendor identity during creation", async () => {
        const response = await api
          .post(
            "/vendor/marketplace/listings",
            {
              title: "Чужий vendor identity",
              description: "Це поле не повинно бути прийнято сервером.",
              price_uah: 250,
              vendor_id: vendorB.id,
            },
            { headers: authHeaders(vendorAToken) },
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);

        expect([400, 422]).toContain(response.status);
      });

      it("requires authentication and explicit consent for the assistant", async () => {
        const body = {
          scope: "listing",
          mode: "chat",
          messages: [{ role: "user", text: "Допоможи з описом." }],
          consent: true,
          fields: {
            type: "service",
            categorySlug: "tilesni-praktyky",
            serviceFormat: "",
            serviceFormats: [],
            duration: "",
            title: "Масаж для розслаблення",
            description: "Опис послуги.",
            priceUah: "",
            priceVariants: [],
            serviceParticipation: [],
            minParticipants: "",
            maxParticipants: "",
            priceUnit: "",
          },
        };

        const unauthenticated = await api
          .post("/vendor/marketplace/ai/assistant", body)
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        const withoutConsent = await api
          .post(
            "/vendor/marketplace/ai/assistant",
            { ...body, consent: false },
            { headers: authHeaders(vendorAToken) },
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);

        expect(unauthenticated.status).toBe(401);
        expect(withoutConsent.status).toBe(400);
      });

      it("returns a structured assistant reply for the authenticated vendor", async () => {
        const previousFetch = globalThis.fetch;
        const previousDatabaseUrl = process.env.DATABASE_URL;
        if (!dbConfig.clientUrl) {
          throw new Error(
            "Could not resolve the isolated integration database.",
          );
        }
        process.env.DATABASE_URL = dbConfig.clientUrl;
        globalThis.fetch = (async () =>
          new Response(
            JSON.stringify({
              status: "completed",
              usage: { total_tokens: 100 },
              output: [
                {
                  content: [
                    {
                      type: "output_text",
                      text: JSON.stringify({
                        reply: "Який формат проведення послуги?",
                        suggestions: [],
                      }),
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          )) as typeof globalThis.fetch;

        try {
          const response = await api.post(
            "/vendor/marketplace/ai/assistant",
            {
              scope: "listing",
              mode: "chat",
              messages: [{ role: "user", text: "Допоможи з описом." }],
              consent: true,
              fields: {
                type: "service",
                categorySlug: "tilesni-praktyky",
                serviceFormat: "",
                serviceFormats: [],
                duration: "",
                title: "Масаж для розслаблення",
                description: "Опис послуги.",
                priceUah: "",
                priceVariants: [],
                serviceParticipation: [],
                minParticipants: "",
                maxParticipants: "",
                priceUnit: "",
              },
            },
            { headers: authHeaders(vendorAToken) },
          );

          expect(response.status).toBe(200);
          expect(response.data).toEqual({
            reply: "Який формат проведення послуги?",
            suggestions: [],
          });
        } finally {
          globalThis.fetch = previousFetch;
          if (previousDatabaseUrl) {
            process.env.DATABASE_URL = previousDatabaseUrl;
          } else {
            delete process.env.DATABASE_URL;
          }
        }
      });
    });
  },
});
