import { medusaIntegrationTestRunner } from "@medusajs/test-utils";

type ErrorWithResponse = {
  response: {
    status: number;
    data?: Record<string, unknown>;
  };
};

type ListingRecord = {
  id: string;
  vendor_id: string;
  state: string;
  listing_type: string;
  visibility: string;
  synthetic: boolean;
};

const BETA_INVITE_CODE = "beta-secret-2026";

medusaIntegrationTestRunner({
  inApp: true,
  env: {
    ARTISAN_CABINET_MODE: "closed-beta",
    ARTISAN_BETA_INVITE_CODE: BETA_INVITE_CODE,
  },
  testSuite: ({ api }) => {
    const authHeaders = (token: string) => ({
      Authorization: `Bearer ${token}`,
    });

    describe("Artisan cabinet closed-beta HTTP hardening", () => {
      it("rejects short password on /auth/vendor/emailpass/register with 400", async () => {
        const response = await api
          .post("/auth/vendor/emailpass/register", {
            email: `short-pass-${Date.now()}@example.ua`,
            password: "short7!",
            invite_code: BETA_INVITE_CODE,
          })
          .catch((err: unknown) => (err as ErrorWithResponse).response);

        expect(response.status).toBe(400);
        expect(response.data).toMatchObject({
          type: "invalid_data",
          message: "Пароль має містити від 8 до 128 символів.",
        });
      });

      it("rejects missing or wrong invite code on auth register and /vendor/marketplace/register with 403", async () => {
        const email = `invite-check-${Date.now()}@example.ua`;
        const password = "ValidPassword2026!";

        const missingAuthInvite = await api
          .post("/auth/vendor/emailpass/register", {
            email,
            password,
          })
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(missingAuthInvite.status).toBe(403);
        expect(missingAuthInvite.data).toMatchObject({
          type: "invalid_invite_code",
        });

        const authRegister = await api.post("/auth/vendor/emailpass/register", {
          email,
          password,
          invite_code: BETA_INVITE_CODE,
        });
        expect(authRegister.status).toBe(200);
        const regToken = authRegister.data.token as string;
        expect(typeof regToken).toBe("string");

        const missingInviteRes = await api
          .post(
            "/vendor/marketplace/register",
            {
              workshop_name: "Майстерня Без Коду",
              display_name: "Без Коду",
              accepted_terms: true,
              accepted_privacy_policy: true,
            },
            { headers: authHeaders(regToken) },
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(missingInviteRes.status).toBe(403);
        expect(missingInviteRes.data).toMatchObject({
          type: "invalid_invite_code",
        });

        const wrongInviteRes = await api
          .post(
            "/vendor/marketplace/register",
            {
              workshop_name: "Майстерня Невірний Код",
              display_name: "Невірний Код",
              invite_code: "wrong-invite-code",
              accepted_terms: true,
              accepted_privacy_policy: true,
            },
            { headers: authHeaders(regToken) },
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(wrongInviteRes.status).toBe(403);
        expect(wrongInviteRes.data).toMatchObject({
          type: "invalid_invite_code",
        });
      });

      it("runs full closed-beta happy path, duplicate handle 409, and cross-tenant 404 isolation", async () => {
        const suffix = Date.now();
        const emailA = `artisan-a-${suffix}@example.ua`;
        const passwordA = "ArtisanPassA2026!";
        const sharedHandle = `beta-workshop-${suffix}`;

        // 1. Register auth for vendor A
        const authRegA = await api.post("/auth/vendor/emailpass/register", {
          email: emailA,
          password: passwordA,
          invite_code: BETA_INVITE_CODE,
        });
        expect(authRegA.status).toBe(200);
        const regTokenA = authRegA.data.token as string;

        // 2. Register vendor A with valid invite code
        const vendorRegA = await api.post(
          "/vendor/marketplace/register",
          {
            workshop_name: "Кераміка Карпат",
            display_name: "Оксана Кераміст",
            handle: sharedHandle,
            location: "Івано-Франківськ",
            summary: "Авторська кераміка ручної роботи.",
            invite_code: BETA_INVITE_CODE,
            accepted_terms: true,
            accepted_privacy_policy: true,
          },
          { headers: authHeaders(regTokenA) },
        );
        expect(vendorRegA.status).toBe(201);
        const vendorAId = vendorRegA.data.vendor.id as string;
        expect(vendorRegA.data.vendor.handle).toBe(sharedHandle);

        // 3. Login vendor A
        const loginA = await api.post("/auth/vendor/emailpass", {
          email: emailA,
          password: passwordA,
        });
        expect(loginA.status).toBe(200);
        const tokenA = loginA.data.token as string;

        // 4. GET & PATCH profile
        const getProfileRes = await api.get("/vendor/marketplace/profile", {
          headers: authHeaders(tokenA),
        });
        expect(getProfileRes.status).toBe(200);
        expect(getProfileRes.data.vendor.id).toBe(vendorAId);
        expect(getProfileRes.data.profile.display_name).toBe("Оксана Кераміст");
        expect(getProfileRes.data.profile.public_contacts).toBeUndefined();

        const patchProfileRes = await api.patch(
          "/vendor/marketplace/profile",
          {
            location: "Львів",
            public_contacts: { primary: "telegram", telegram: "craft_ua" },
            summary: "Оновлений опис майстерні для закритої бети.",
          },
          { headers: authHeaders(tokenA) },
        );
        expect(patchProfileRes.status).toBe(200);
        expect(patchProfileRes.data.profile).toMatchObject({
          public_contacts: { primary: "telegram", telegram: "craft_ua" },
          location: "Львів",
          summary: "Оновлений опис майстерні для закритої бети.",
        });

        // 5. POST product & service listings
        const productRes = await api.post(
          "/vendor/marketplace/listings",
          {
            title: "Глиняний глечик",
            description: "Ручна робота, випал у дров'яній печі.",
            listing_type: "product",
            category_slug: "podarunky",
            price_uah: 650,
          },
          { headers: authHeaders(tokenA) },
        );
        expect(productRes.status).toBe(201);
        const productListing = productRes.data.listing as ListingRecord;
        expect(productListing).toMatchObject({
          vendor_id: vendorAId,
          listing_type: "product",
          state: "draft",
          visibility: "internal",
          synthetic: false,
        });

        const serviceRes = await api.post(
          "/vendor/marketplace/listings",
          {
            title: "Індивідуальний майстер-клас із гончарства",
            description: "Онлайн-консультація та практика ліплення.",
            listing_type: "service",
            service_format: "online",
            duration: "60 хвилин",
            price_uah: 900,
          },
          { headers: authHeaders(tokenA) },
        );
        expect(serviceRes.status).toBe(201);
        const serviceListing = serviceRes.data.listing as ListingRecord;
        expect(serviceListing).toMatchObject({
          vendor_id: vendorAId,
          listing_type: "service",
          state: "draft",
        });

        // 6. POST submit product listing
        const submitRes = await api.post(
          `/vendor/marketplace/listings/${productListing.id}/submit`,
          {},
          { headers: authHeaders(tokenA) },
        );
        expect(submitRes.status).toBe(200);
        expect(submitRes.data.listing).toMatchObject({
          id: productListing.id,
          state: "submitted",
        });

        // 7. Duplicate handle 409 for vendor B
        const emailB = `artisan-b-${suffix}@example.ua`;
        const passwordB = "ArtisanPassB2026!";
        const authRegB = await api.post("/auth/vendor/emailpass/register", {
          email: emailB,
          password: passwordB,
          invite_code: BETA_INVITE_CODE,
        });
        expect(authRegB.status).toBe(200);
        const regTokenB = authRegB.data.token as string;

        const dupHandleRes = await api
          .post(
            "/vendor/marketplace/register",
            {
              workshop_name: "Інша Майстерня",
              display_name: "Тарас",
              handle: sharedHandle,
              invite_code: BETA_INVITE_CODE,
              accepted_terms: true,
              accepted_privacy_policy: true,
            },
            { headers: authHeaders(regTokenB) },
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(dupHandleRes.status).toBe(409);

        // 8. Register vendor B with distinct handle, login, verify cross-tenant 404 on PATCH & submit
        const vendorRegB = await api.post(
          "/vendor/marketplace/register",
          {
            workshop_name: "Інша Майстерня",
            display_name: "Тарас",
            handle: `beta-other-${suffix}`,
            invite_code: BETA_INVITE_CODE,
            accepted_terms: true,
            accepted_privacy_policy: true,
          },
          { headers: authHeaders(regTokenB) },
        );
        expect(vendorRegB.status).toBe(201);

        const loginB = await api.post("/auth/vendor/emailpass", {
          email: emailB,
          password: passwordB,
        });
        expect(loginB.status).toBe(200);
        const tokenB = loginB.data.token as string;

        const crossPatchRes = await api
          .patch(
            `/vendor/marketplace/listings/${serviceListing.id}`,
            { title: "Чужа спроба редагування" },
            { headers: authHeaders(tokenB) },
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(crossPatchRes.status).toBe(404);

        const crossSubmitRes = await api
          .post(
            `/vendor/marketplace/listings/${serviceListing.id}/submit`,
            {},
            { headers: authHeaders(tokenB) },
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(crossSubmitRes.status).toBe(404);
      });
    });
  },
});
