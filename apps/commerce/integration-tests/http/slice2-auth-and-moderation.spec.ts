import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { generateResetPasswordTokenWorkflow } from "@medusajs/core-flows";
import createStaffUser from "../../src/scripts/create-staff-user";
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace/constants";
import {
  passwordResetRequestRateLimiter,
  passwordResetUpdateRateLimiter,
  staffLoginRateLimiter,
} from "../../src/modules/marketplace/auth-hardening-middleware";

type ErrorWithResponse = {
  response: {
    status: number;
    data?: Record<string, unknown>;
  };
};

const BETA_INVITE_CODE = "beta-secret-2026";
const STAFF_EMAIL = "staff.reviewer@life.ua";
const STAFF_PASSWORD = "StaffPassword2026!";
const STAFF_ROLE = "compliance_reviewer";

medusaIntegrationTestRunner({
  inApp: true,
  env: {
    ARTISAN_CABINET_MODE: "closed-beta",
    ARTISAN_BETA_INVITE_CODE: BETA_INVITE_CODE,
    ALLOW_SYNTHETIC_CATALOG: "true",
  },
  testSuite: ({ api, getContainer }) => {
    const authHeaders = (token: string) => ({
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    beforeAll(async () => {
      const container = getContainer();
      process.env["STAFF_EMAIL"] = STAFF_EMAIL;
      process.env["STAFF_ROLE"] = STAFF_ROLE;
      process.env["STAFF_PASSWORD"] = STAFF_PASSWORD;
      await createStaffUser({ container } as never);
    });

    beforeEach(() => {
      passwordResetRequestRateLimiter.reset();
      passwordResetUpdateRateLimiter.reset();
      staffLoginRateLimiter.reset();
    });

    describe("Slice 2: Vendor Password Reset Flow", () => {
      it("handles full reset flow: request -> token -> update -> verify login -> reject reuse", async () => {
        const container = getContainer();
        const suffix = Date.now();
        const vendorEmail = `artisan-reset-${suffix}@example.ua`;
        const initialPassword = "OldPassword123!";
        const updatedPassword = "BrandNewPassword2026!";

        // 1. Register vendor auth
        const authReg = await api.post("/auth/vendor/emailpass/register", {
          email: vendorEmail,
          password: initialPassword,
          invite_code: BETA_INVITE_CODE,
        });
        expect(authReg.status).toBe(200);
        const initialToken = authReg.data.token as string;

        // 2. Complete vendor registration
        const vendorReg = await api.post(
          "/vendor/marketplace/register",
          {
            workshop_name: `Майстерня Скидання ${suffix}`,
            display_name: "Майстер Скидання",
            invite_code: BETA_INVITE_CODE,
            accepted_terms: true,
            accepted_privacy_policy: true,
          },
          authHeaders(initialToken),
        );
        expect(vendorReg.status).toBe(201);

        // 3. Request password reset with valid email -> always 201
        const resetReq = await api.post(
          "/auth/vendor/emailpass/reset-password",
          {
            identifier: vendorEmail,
          },
        );
        expect(resetReq.status).toBe(201);

        // 4. Unknown email request -> also 201 (no account enumeration leak)
        const unknownResetReq = await api.post(
          "/auth/vendor/emailpass/reset-password",
          {
            identifier: `unknown-${suffix}@example.ua`,
          },
        );
        expect(unknownResetReq.status).toBe(201);

        // 5. Invalid email shape -> 400
        const badEmailReq = await api
          .post("/auth/vendor/emailpass/reset-password", {
            identifier: "not-an-email",
          })
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(badEmailReq.status).toBe(400);

        // 6. Rate limiting on reset-password (max 5 per window)
        // Requests so far: resetReq (1), unknownResetReq (2), badEmailReq (3)
        // Send 2 more to hit limit of 5:
        await api.post("/auth/vendor/emailpass/reset-password", {
          identifier: `flood-1-${suffix}@example.ua`,
        });
        await api.post("/auth/vendor/emailpass/reset-password", {
          identifier: `flood-2-${suffix}@example.ua`,
        });

        // 6th request triggers rate limit (429)
        const rateLimitedReq = await api
          .post("/auth/vendor/emailpass/reset-password", {
            identifier: `flood-blocked-${suffix}@example.ua`,
          })
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(rateLimitedReq.status).toBe(429);
        expect(rateLimitedReq.data).toMatchObject({
          type: "rate_limit_exceeded",
        });

        // 7. Obtain reset token via workflow for the registered vendor
        const configModule = container.resolve("configModule") as {
          projectConfig: { http: { jwtSecret: string } };
        };
        const jwtSecret = configModule.projectConfig.http.jwtSecret;

        const { result: resetToken } = await generateResetPasswordTokenWorkflow(
          container,
        ).run({
          input: {
            entityId: vendorEmail,
            actorType: "vendor",
            provider: "emailpass",
            secret: jwtSecret,
          },
        });
        expect(typeof resetToken).toBe("string");

        // 8. Strict body validation on /update: reject extra keys
        const extraKeyUpdate = await api
          .post(
            "/auth/vendor/emailpass/update",
            {
              password: updatedPassword,
              extra_property: "forbidden_value",
            },
            authHeaders(resetToken),
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(extraKeyUpdate.status).toBe(400);

        // 9. Short password rejection on /update
        const shortPasswordUpdate = await api
          .post(
            "/auth/vendor/emailpass/update",
            { password: "short" },
            authHeaders(resetToken),
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(shortPasswordUpdate.status).toBe(400);

        // 10. Successful password update with reset token
        const successfulUpdate = await api.post(
          "/auth/vendor/emailpass/update",
          { password: updatedPassword },
          authHeaders(resetToken),
        );
        expect(successfulUpdate.status).toBe(200);
        expect(successfulUpdate.data).toEqual({ success: true });

        // 11. Old password fails authentication
        const oldAuthFail = await api
          .post("/auth/vendor/emailpass", {
            email: vendorEmail,
            password: initialPassword,
          })
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(oldAuthFail.status).toBe(401);

        // 12. New password succeeds authentication
        const newAuthSuccess = await api.post("/auth/vendor/emailpass", {
          email: vendorEmail,
          password: updatedPassword,
        });
        expect(newAuthSuccess.status).toBe(200);
        expect(typeof newAuthSuccess.data.token).toBe("string");

        // 13. Token re-use fails (single-use reset token)
        const reuseTokenFail = await api
          .post(
            "/auth/vendor/emailpass/update",
            { password: "AnotherPassword123!" },
            authHeaders(resetToken),
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect([401, 400]).toContain(reuseTokenFail.status);
      });
    });

    describe("Slice 2: Staff Moderation API & Bootstrap Flow", () => {
      async function loginStaff(): Promise<string> {
        const staffLogin = await api.post("/auth/user/emailpass", {
          email: STAFF_EMAIL,
          password: STAFF_PASSWORD,
        });
        expect(staffLogin.status).toBe(200);
        return staffLogin.data.token as string;
      }

      it("GET /admin/marketplace/me returns authenticated staff user and role", async () => {
        const staffToken = await loginStaff();
        const meRes = await api.get(
          "/admin/marketplace/me",
          authHeaders(staffToken),
        );
        expect(meRes.status).toBe(200);
        expect(meRes.data.user.email).toBe(STAFF_EMAIL);
        expect(meRes.data.role).toBe(STAFF_ROLE);
      });

      it("rejects non-staff user with 403 on /admin/marketplace/me", async () => {
        const container = getContainer();
        const suffix = Date.now();
        const nonStaffEmail = `non-staff-${suffix}@life.ua`;
        const nonStaffPassword = "NonStaffPassword2026!";

        const userModule = container.resolve(Modules.USER) as unknown as {
          createUsers: (
            data: Record<string, unknown>,
          ) => Promise<{ id: string }>;
        };
        const nonStaffUser = await userModule.createUsers({
          email: nonStaffEmail,
        });

        const authService = container.resolve(Modules.AUTH) as unknown as {
          register: (
            provider: string,
            data: { body: Record<string, string> },
          ) => Promise<{
            success: boolean;
            authIdentity?: { id: string };
          }>;
          updateAuthIdentities: (data: {
            id: string;
            app_metadata: Record<string, unknown>;
          }) => Promise<unknown>;
        };

        const registration = await authService.register("emailpass", {
          body: { email: nonStaffEmail, password: nonStaffPassword },
        });
        if (registration.authIdentity) {
          await authService.updateAuthIdentities({
            id: registration.authIdentity.id,
            app_metadata: { user_id: nonStaffUser.id },
          });
        }

        const nonStaffLogin = await api.post("/auth/user/emailpass", {
          email: nonStaffEmail,
          password: nonStaffPassword,
        });
        expect(nonStaffLogin.status).toBe(200);
        const nonStaffToken = nonStaffLogin.data.token as string;

        const res = await api
          .get("/admin/marketplace/me", authHeaders(nonStaffToken))
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(res.status).toBe(403);
      });

      it("rejects vendor token on admin routes with 401", async () => {
        const vendorAuth = await api.post("/auth/vendor/emailpass/register", {
          email: `vendor-unauth-${Date.now()}@example.ua`,
          password: "VendorPassword2026!",
          invite_code: BETA_INVITE_CODE,
        });
        const vendorToken = vendorAuth.data.token as string;

        const adminMeRes = await api
          .get("/admin/marketplace/me", authHeaders(vendorToken))
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect([401, 403]).toContain(adminMeRes.status);

        const adminListingsRes = await api
          .get("/admin/marketplace/listings", authHeaders(vendorToken))
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect([401, 403]).toContain(adminListingsRes.status);
      });

      it("manages artisan applications: submit -> list with status/pagination -> review -> 409 conflict on double review", async () => {
        const staffToken = await loginStaff();
        const suffix = Date.now();
        const appPayload = {
          name: "Іван Гончар",
          workshop_name: `Гончарня ${suffix}`,
          category: "ceramics",
          description: "Виготовлення традиційного керамічного посуду.",
          email: `ivan-${suffix}@ceramics.ua`,
          phone: "+380 50 111 22 33",
          accepted_terms: true,
          accepted_privacy_policy: true,
        };

        // 1. Submit application via public intake
        const submitRes = await api.post(
          "/public/artisan-applications",
          appPayload,
        );
        expect(submitRes.status).toBe(201);
        const appId = submitRes.data.artisan_application.id as string;
        expect(appId).toBeDefined();

        // 2. Staff lists applications with query filters and pagination
        const listRes = await api.get(
          "/admin/marketplace/artisan-applications?status=pending&limit=10&offset=0",
          authHeaders(staffToken),
        );
        expect(listRes.status).toBe(200);
        expect(Array.isArray(listRes.data.artisan_applications)).toBe(true);
        expect(typeof listRes.data.count).toBe("number");
        const found = listRes.data.artisan_applications.some(
          (app: { id: string }) => app.id === appId,
        );
        expect(found).toBe(true);

        // 3. Staff reviews application: transition to under_review
        const reviewUnderReview = await api.post(
          `/admin/marketplace/artisan-applications/${appId}/review`,
          {
            status: "under_review",
            reviewer_notes: "Розглядаємо портфоліо майстра.",
          },
          authHeaders(staffToken),
        );
        expect(reviewUnderReview.status).toBe(200);
        expect(reviewUnderReview.data.artisan_application.status).toBe(
          "under_review",
        );
        expect(["queued", "skipped"]).toContain(
          reviewUnderReview.data.notification,
        );

        // 4. Staff approves application from under_review
        const reviewApprove = await api.post(
          `/admin/marketplace/artisan-applications/${appId}/review`,
          {
            status: "approved",
          },
          authHeaders(staffToken),
        );
        expect(reviewApprove.status).toBe(200);
        expect(reviewApprove.data.artisan_application.status).toBe("approved");

        // 5. Precondition failure (409): cannot review already approved application
        const conflictReview = await api
          .post(
            `/admin/marketplace/artisan-applications/${appId}/review`,
            {
              status: "rejected",
            },
            authHeaders(staffToken),
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(conflictReview.status).toBe(409);
      });

      it("manages listings moderation: list with presenter -> require rationale for changes_requested/rejected -> extended transitions", async () => {
        const staffToken = await loginStaff();
        const container = getContainer();
        const suffix = Date.now();
        const marketplaceService = container.resolve(MARKETPLACE_MODULE) as {
          createVendors: (
            data: Record<string, unknown>,
          ) => Promise<{ id: string; name: string }>;
          createCatalogListings: (
            data: Record<string, unknown>,
          ) => Promise<{ id: string; state: string }>;
          updateCatalogListings: (
            data: Record<string, unknown>,
          ) => Promise<{ id: string; state: string }>;
        };

        // 1. Create a vendor fixture
        const vendor = await marketplaceService.createVendors({
          handle: `mod-vendor-${suffix}`,
          name: `Майстерня Модерації ${suffix}`,
          status: "active",
        });

        // 2. Create a catalog listing in 'submitted' state
        const listing = await marketplaceService.createCatalogListings({
          vendor_id: vendor.id,
          title: "Свічка з вощини",
          description: "Натуральний бджолиний віск",
          state: "submitted",
          submitted_at: new Date(),
        });

        // 3. Staff lists listings: checks vendor, latest_decision, media
        const listRes = await api.get(
          "/admin/marketplace/listings?state=submitted&limit=10&offset=0",
          authHeaders(staffToken),
        );
        expect(listRes.status).toBe(200);
        expect(Array.isArray(listRes.data.listings)).toBe(true);
        const listedItem = listRes.data.listings.find(
          (l: { id: string }) => l.id === listing.id,
        );
        expect(listedItem).toBeDefined();
        expect(listedItem.vendor).toEqual({
          id: vendor.id,
          name: `Майстерня Модерації ${suffix}`,
        });
        expect(Array.isArray(listedItem.media)).toBe(true);

        // 4. Moderation decision requires rationale for changes_requested -> 400
        const noRationaleRes = await api
          .post(
            `/admin/marketplace/listings/${listing.id}/moderation`,
            {
              target_state: "changes_requested",
              expected_updated_at: listedItem.updated_at,
            },
            authHeaders(staffToken),
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(noRationaleRes.status).toBe(400);

        // 5. Empty/whitespace rationale -> 400
        const emptyRationaleRes = await api
          .post(
            `/admin/marketplace/listings/${listing.id}/moderation`,
            {
              target_state: "rejected",
              rationale: "   ",
              expected_updated_at: listedItem.updated_at,
            },
            authHeaders(staffToken),
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(emptyRationaleRes.status).toBe(400);

        // 6. Valid changes_requested with rationale
        const changesRequestedRes = await api.post(
          `/admin/marketplace/listings/${listing.id}/moderation`,
          {
            target_state: "changes_requested",
            rationale: "Будь ласка, вкажіть розмір та вагу виробу.",
            expected_updated_at: listedItem.updated_at,
          },
          authHeaders(staffToken),
        );
        expect(changesRequestedRes.status).toBe(200);
        expect(changesRequestedRes.data.listing.state).toBe(
          "changes_requested",
        );
        expect(changesRequestedRes.data.decision.rationale).toBe(
          "Будь ласка, вкажіть розмір та вагу виробу.",
        );
        expect(["queued", "skipped"]).toContain(
          changesRequestedRes.data.notification,
        );

        // 7. Extended transition: resubmit, then go straight from 'submitted' to 'approved'
        const resubmittedListing =
          await marketplaceService.updateCatalogListings({
            id: listing.id,
            state: "submitted",
            submitted_at: new Date(),
          });

        const staleDecision = await api
          .post(
            "/admin/marketplace/listings/" + listing.id + "/moderation",
            {
              target_state: "approved",
              expected_updated_at: listedItem.updated_at,
            },
            authHeaders(staffToken),
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(staleDecision.status).toBe(409);

        const directApproveRes = await api.post(
          `/admin/marketplace/listings/${listing.id}/moderation`,
          {
            target_state: "approved",
            expected_updated_at: (
              resubmittedListing as unknown as { updated_at: Date }
            ).updated_at,
          },
          authHeaders(staffToken),
        );
        expect(directApproveRes.status).toBe(200);
        expect(directApproveRes.data.listing.state).toBe("approved");

        // 8. Transition from approved to rejected with rationale
        const rejectApprovedRes = await api.post(
          `/admin/marketplace/listings/${listing.id}/moderation`,
          {
            target_state: "rejected",
            rationale: "Невідповідність стандартам безпеки.",
            expected_updated_at: directApproveRes.data.listing.updated_at,
          },
          authHeaders(staffToken),
        );
        expect(rejectApprovedRes.status).toBe(200);
        expect(rejectApprovedRes.data.listing.state).toBe("rejected");

        // 9. Invalid transition: cannot transition from rejected to approved
        const invalidTransition = await api
          .post(
            "/admin/marketplace/listings/" + listing.id + "/moderation",
            {
              target_state: "approved",
              expected_updated_at: rejectApprovedRes.data.listing.updated_at,
            },
            authHeaders(staffToken),
          )
          .catch((err: unknown) => (err as ErrorWithResponse).response);
        expect(invalidTransition.status).toBe(409);
      });
    });
  },
});
