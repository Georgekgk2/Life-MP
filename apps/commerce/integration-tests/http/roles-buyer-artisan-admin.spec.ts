import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import jwt from "jsonwebtoken";
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace/constants.js";

type ApiError = { response: { status: number; data?: unknown } };
type Listing = {
  id: string;
  vendor_id: string;
  title: string;
  state: string;
  updated_at: string;
};
type Thread = {
  id: string;
};

medusaIntegrationTestRunner({
  inApp: true,
  env: {
    ALLOW_SYNTHETIC_CATALOG: "true",
    INQUIRY_CHAT_ENABLED: "true",
    SHOWCASE_ENABLED: "true",
  },
  testSuite: ({ api, getContainer }) => {
    const suffix = `roles-${Date.now()}`;
    const vendorAIdentity = `auth_identity_${suffix}_artisan_a`;
    const vendorBIdentity = `auth_identity_${suffix}_artisan_b`;
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      throw new Error("JWT_SECRET must be set for the roles integration test");
    }
    const authHeaders = (token: string) => ({
      Authorization: `Bearer ${token}`,
    });
    const vendorToken = (identity: string) =>
      jwt.sign(
        {
          actor_id: `actor_${identity}`,
          actor_type: "vendor",
          auth_identity_id: identity,
        },
        jwtSecret,
      );

    let vendorAId = "";
    let vendorBId = "";
    let vendorAToken = "";
    let vendorBToken = "";
    let reviewerToken = "";
    let listingA: Listing;
    let listingB: Listing;

    beforeAll(async () => {
      const container = getContainer();
      const marketplace = container.resolve(MARKETPLACE_MODULE) as {
        createVendors(data: Record<string, unknown>): Promise<{ id: string }>;
        createVendorMembers(
          data: Record<string, unknown>,
        ): Promise<{ id: string }>;
        createStaffRoleAssignments(
          data: Record<string, unknown>,
        ): Promise<unknown>;
      };
      const [vendorA, vendorB] = await Promise.all([
        marketplace.createVendors({
          handle: `artisan-a-${suffix}`,
          name: "Майстерня А",
          status: "active",
        }),
        marketplace.createVendors({
          handle: `artisan-b-${suffix}`,
          name: "Майстерня Б",
          status: "active",
        }),
      ]);
      vendorAId = vendorA.id;
      vendorBId = vendorB.id;
      await Promise.all([
        marketplace.createVendorMembers({
          vendor_id: vendorAId,
          auth_identity_id: vendorAIdentity,
          role: "owner",
          active: true,
        }),
        marketplace.createVendorMembers({
          vendor_id: vendorBId,
          auth_identity_id: vendorBIdentity,
          role: "owner",
          active: true,
        }),
      ]);
      vendorAToken = vendorToken(vendorAIdentity);
      vendorBToken = vendorToken(vendorBIdentity);

      const userModule = container.resolve(Modules.USER) as unknown as {
        createUsers(data: Record<string, unknown>): Promise<{ id: string }>;
      };
      const reviewer = await userModule.createUsers({
        email: `reviewer-${suffix}@example.invalid`,
      });
      await marketplace.createStaffRoleAssignments({
        user_id: reviewer.id,
        role: "compliance_reviewer",
      });
      reviewerToken = jwt.sign(
        {
          actor_id: reviewer.id,
          actor_type: "user",
          auth_identity_id: `auth_identity_${suffix}_reviewer`,
        },
        jwtSecret,
      );

      const createListing = async (token: string, title: string) => {
        const response = await api.post(
          "/vendor/marketplace/listings",
          {
            title,
            description: "Синтетичний опис виробу для перевірки ролей.",
            category_slug: "podarunky",
            price_uah: 250,
          },
          { headers: authHeaders(token) },
        );
        expect(response.status).toBe(201);
        return response.data.listing as Listing;
      };
      const listings = await Promise.all([
        createListing(vendorAToken, `Виріб А ${suffix}`),
        createListing(vendorBToken, `Виріб Б ${suffix}`),
      ]);
      [listingA, listingB] = listings;
      const submitted = await api.post(
        `/vendor/marketplace/listings/${listingA.id}/submit`,
        {},
        { headers: authHeaders(vendorAToken) },
      );
      expect(submitted.data.listing.state).toBe("submitted");
      listingA = submitted.data.listing as Listing;
    });

    it("completes a tenant-safe buyer, artisan, and admin listing inquiry flow", async () => {
      const hiddenBeforeApproval = await api.get("/public/showcase/listings");
      expect(
        hiddenBeforeApproval.data.listings.some(
          (item: Listing) => item.id === listingA.id,
        ),
      ).toBe(false);

      const [aListings, bListings, crossTenantRead] = await Promise.all([
        api.get("/vendor/marketplace/listings", {
          headers: authHeaders(vendorAToken),
        }),
        api.get("/vendor/marketplace/listings", {
          headers: authHeaders(vendorBToken),
        }),
        api
          .get(`/vendor/marketplace/listings/${listingB.id}`, {
            headers: authHeaders(vendorAToken),
          })
          .catch((error: unknown) => (error as ApiError).response),
      ]);

      expect(aListings.data.listings.map((item: Listing) => item.id)).toContain(
        listingA.id,
      );
      expect(
        aListings.data.listings.map((item: Listing) => item.vendor_id),
      ).toEqual(expect.arrayContaining([vendorAId]));
      expect(
        aListings.data.listings.some(
          (item: Listing) => item.id === listingB.id,
        ),
      ).toBe(false);
      expect(bListings.data.listings.map((item: Listing) => item.id)).toContain(
        listingB.id,
      );
      expect(crossTenantRead.status).toBe(404);

      const unauthenticatedDecision = await api
        .post(`/admin/marketplace/listings/${listingA.id}/moderation`, {
          target_state: "approved",
          expected_updated_at: new Date(listingA.updated_at).toISOString(),
        })
        .catch((error: unknown) => (error as ApiError).response);
      expect(unauthenticatedDecision.status).toBe(401);

      const decision = await api.post(
        `/admin/marketplace/listings/${listingA.id}/moderation`,
        {
          target_state: "approved",
          expected_updated_at: new Date(listingA.updated_at).toISOString(),
        },
        { headers: authHeaders(reviewerToken) },
      );

      expect(decision.status).toBe(200);
      expect(decision.data.listing).toMatchObject({
        id: listingA.id,
        vendor_id: vendorAId,
        state: "approved",
      });
      listingA = decision.data.listing as Listing;
      const catalog = await api.get("/public/showcase/listings");
      const publicListing = catalog.data.listings.find(
        (item: Listing) => item.id === listingA.id,
      );
      expect(publicListing).toMatchObject({
        id: listingA.id,
        title: listingA.title,
        category_slug: "podarunky",
        price_uah: 250,
      });
      expect(publicListing).not.toHaveProperty("vendor_id");

      const inquiry = await api.post(
        `/public/showcase/listings/${listingA.id}/inquiries`,
        {
          name: "Синтетичний покупець",
          email: "buyer@example.invalid",
          message: "Чи можна отримати цей виріб у синьому кольорі?",
          accepted_privacy: true,
          quote: { variant_index: null, label: null, price_uah: 250 },
        },
      );

      expect(inquiry.status).toBe(202);
      expect(inquiry.data.status).toBe("sent");
      const rawToken = new URL(
        inquiry.data.thread_url,
        "http://local.test",
      ).hash.slice(3);
      expect(rawToken).not.toBe("");
      const buyerThread = await api.post("/public/inquiry/exchange", {
        token: rawToken,
      });
      expect(buyerThread.status).toBe(200);
      expect(buyerThread.data.thread).toMatchObject({
        listing_id: listingA.id,
      });
      const inquiryId = buyerThread.data.thread.id as string;

      const bThreads = await api.get("/vendor/marketplace/inquiries", {
        headers: authHeaders(vendorBToken),
      });
      expect(
        bThreads.data.inquiries.some((item: Thread) => item.id === inquiryId),
      ).toBe(false);

      const crossTenantReply = await api
        .post(
          `/vendor/marketplace/inquiries/${inquiryId}/messages`,
          { body: "Це відповідь чужої майстерні." },
          { headers: authHeaders(vendorBToken) },
        )
        .catch((error: unknown) => (error as ApiError).response);
      expect(crossTenantReply.status).toBe(404);

      const reply = await api.post(
        `/vendor/marketplace/inquiries/${inquiryId}/messages`,
        { body: "Так, можемо виготовити синій варіант." },
        { headers: authHeaders(vendorAToken) },
      );
      expect(reply.status).toBe(201);
      expect(reply.data.message).toMatchObject({
        sender: "vendor",
        body: "Так, можемо виготовити синій варіант.",
      });

      const buyerReplyThread = await api.get("/public/inquiry/thread", {
        headers: { "x-buyer-thread-token": rawToken },
      });
      expect(buyerReplyThread.data.thread.messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            sender: "vendor",
            body: "Так, можемо виготовити синій варіант.",
          }),
        ]),
      );
    });
  },
});
