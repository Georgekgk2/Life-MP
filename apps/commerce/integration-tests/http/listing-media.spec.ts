import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import jwt from "jsonwebtoken";
import sharp from "sharp";
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace/constants.js";
import { listingMediaUploadRateLimiter } from "../../src/modules/marketplace/listing-media-middleware.js";

type ErrorWithResponse = {
  response: {
    status: number;
    data?: Record<string, unknown>;
    headers?: Record<string, string>;
  };
};

const catchResponse = (err: unknown) => (err as ErrorWithResponse).response;

const BETA_INVITE_CODE = "beta-secret-2026";

medusaIntegrationTestRunner({
  inApp: true,
  env: {
    ARTISAN_CABINET_MODE: "closed-beta",
    ARTISAN_BETA_INVITE_CODE: BETA_INVITE_CODE,
  },
  testSuite: ({ api, getContainer }) => {
    const authHeaders = (token?: string) =>
      token ? { Authorization: `Bearer ${token}` } : {};

    const createMediaFormData = (
      content: Buffer,
      filename = "photo.jpg",
      contentType = "image/jpeg",
    ) => {
      const form = new FormData();
      form.append(
        "file",
        new Blob([new Uint8Array(content)], { type: contentType }),
        filename,
      );
      return form;
    };

    let sampleImageBuffer: Buffer;

    const setupVendor = async (label: string) => {
      const suffix = `${label}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const email = `artisan-${suffix}@example.ua`;
      const password = "ArtisanMediaPass2026!";

      const authReg = await api.post("/auth/vendor/emailpass/register", {
        email,
        password,
        invite_code: BETA_INVITE_CODE,
      });
      const regToken = authReg.data.token as string;

      const vendorReg = await api.post(
        "/vendor/marketplace/register",
        {
          workshop_name: `Майстерня ${suffix}`,
          display_name: `Майстер ${label}`,
          handle: `handle-${suffix}`,
          invite_code: BETA_INVITE_CODE,
          accepted_terms: true,
          accepted_privacy_policy: true,
        },
        { headers: authHeaders(regToken) },
      );
      const vendorId = vendorReg.data.vendor.id as string;

      const login = await api.post("/auth/vendor/emailpass", {
        email,
        password,
      });
      const token = login.data.token as string;

      const createListing = async (
        title = "Керамічне горнятко",
        type: "product" | "service" = "product",
      ) => {
        const payload: Record<string, unknown> = {
          title,
          description: "Опис виробу для тестування медіа.",
          listing_type: type,
          category_slug: "podarunky",
          price_uah: 500,
        };
        if (type === "service") {
          payload.service_format = "online";
          payload.duration = "60 хвилин";
        }
        const res = await api.post("/vendor/marketplace/listings", payload, {
          headers: authHeaders(token),
        });
        return res.data.listing as Record<string, unknown>;
      };

      return { vendorId, token, createListing };
    };

    const setupAdminTokens = async () => {
      const container = getContainer();
      const userModule = container.resolve(Modules.USER) as unknown as {
        createUsers: (data: Record<string, unknown>) => Promise<{ id: string }>;
      };
      const marketplaceService = container.resolve(MARKETPLACE_MODULE) as {
        createStaffRoleAssignments: (
          data: Record<string, unknown>,
        ) => Promise<unknown>;
      };

      const jwtSecret =
        process.env["JWT_SECRET"] || "local_jwt_secret_change_me_in_production";

      const staffUser = await userModule.createUsers({
        email: `staff-${Date.now()}@life.ua`,
      });
      await marketplaceService.createStaffRoleAssignments({
        user_id: staffUser.id,
        role: "compliance_reviewer",
      });
      const staffToken = jwt.sign(
        {
          actor_id: staffUser.id,
          actor_type: "user",
          auth_identity_id: `auth_staff_${staffUser.id}`,
        },
        jwtSecret,
      );

      const nonStaffUser = await userModule.createUsers({
        email: `nonstaff-${Date.now()}@life.ua`,
      });
      const nonStaffToken = jwt.sign(
        {
          actor_id: nonStaffUser.id,
          actor_type: "user",
          auth_identity_id: `auth_nonstaff_${nonStaffUser.id}`,
        },
        jwtSecret,
      );

      return { staffToken, nonStaffToken };
    };

    beforeAll(async () => {
      sampleImageBuffer = await sharp({
        create: {
          width: 320,
          height: 240,
          channels: 3,
          background: { r: 120, g: 180, b: 240 },
        },
      })
        .jpeg({ quality: 85 })
        .toBuffer();
    });

    beforeEach(() => {
      listingMediaUploadRateLimiter.reset();
    });

    describe("Authentication and upload input validation", () => {
      it("rejects unauthenticated media requests with 401", async () => {
        const uploadRes = await api
          .post(
            "/vendor/marketplace/listings/fake_listing/media",
            createMediaFormData(sampleImageBuffer),
          )
          .catch(catchResponse);
        expect(uploadRes.status).toBe(401);

        const contentRes = await api
          .get(
            "/vendor/marketplace/listings/fake_listing/media/fake_media/content",
          )
          .catch(catchResponse);
        expect(contentRes.status).toBe(401);

        const deleteRes = await api
          .delete("/vendor/marketplace/listings/fake_listing/media/fake_media")
          .catch(catchResponse);
        expect(deleteRes.status).toBe(401);
      });

      it("rejects non-multipart payload with 400 invalid_data", async () => {
        const vendor = await setupVendor("val-non-multi");
        const listing = await vendor.createListing();

        const response = await api
          .post(
            `/vendor/marketplace/listings/${listing["id"]}/media`,
            { file: "not-a-multipart-body" },
            { headers: authHeaders(vendor.token) },
          )
          .catch(catchResponse);

        expect(response.status).toBe(400);
        expect(response.data).toMatchObject({
          type: "invalid_data",
        });
      });

      it("rejects fake MIME image with 415 unsupported_media_type", async () => {
        const vendor = await setupVendor("val-fake-mime");
        const listing = await vendor.createListing();

        const fakeImageBuffer = Buffer.from("THIS IS NOT A VALID JPEG OR WEBP");
        const form = createMediaFormData(
          fakeImageBuffer,
          "fake.jpg",
          "image/jpeg",
        );

        const response = await api
          .post(`/vendor/marketplace/listings/${listing["id"]}/media`, form, {
            headers: authHeaders(vendor.token),
          })
          .catch(catchResponse);

        expect(response.status).toBe(415);
        expect(response.data).toMatchObject({
          type: "unsupported_media_type",
          message: "Підтримуються лише фото у форматах JPEG, PNG або WebP.",
        });
      });

      it("rejects oversize file (> 8 MiB) with 413 media_too_large", async () => {
        const vendor = await setupVendor("val-oversize");
        const listing = await vendor.createListing();

        const oversizedBuffer = Buffer.alloc(8 * 1024 * 1024 + 1024);
        const form = createMediaFormData(
          oversizedBuffer,
          "large.jpg",
          "image/jpeg",
        );

        const response = await api
          .post(`/vendor/marketplace/listings/${listing["id"]}/media`, form, {
            headers: authHeaders(vendor.token),
          })
          .catch(catchResponse);

        expect(response.status).toBe(413);
        expect(response.data).toMatchObject({
          type: "media_too_large",
        });
      });
    });

    describe("Full lifecycle: upload, content serving, listing presentation, admin access, cross-tenant 404, and delete", () => {
      it("executes complete listing media lifecycle with staff and tenant isolation checks", async () => {
        const vendorA = await setupVendor("life-a");
        const listingA = await vendorA.createListing("Авторське горнятко");
        const listingAId = listingA["id"] as string;

        // 1. Upload photo as Vendor A (POST /media) -> 201
        const uploadRes = await api.post(
          `/vendor/marketplace/listings/${listingAId}/media`,
          createMediaFormData(sampleImageBuffer, "cup.jpg", "image/jpeg"),
          { headers: authHeaders(vendorA.token) },
        );

        expect(uploadRes.status).toBe(201);
        const media = uploadRes.data.media as Record<string, unknown>;
        expect(media).toMatchObject({
          position: 0,
          mime_type: "image/webp",
          width: 320,
          height: 240,
        });
        expect(typeof media["id"]).toBe("string");
        expect(typeof media["size_bytes"]).toBe("number");
        expect(typeof media["created_at"]).toBe("string");
        // Storage key and vendor ID must NEVER leak
        expect(media["storage_key"]).toBeUndefined();
        expect(media["vendor_id"]).toBeUndefined();

        const mediaId = media["id"] as string;

        // 2. Vendor A fetches photo content (GET /content) -> 200
        const contentRes = await api.get(
          `/vendor/marketplace/listings/${listingAId}/media/${mediaId}/content`,
          {
            headers: authHeaders(vendorA.token),
            responseType: "arraybuffer",
          },
        );

        expect(contentRes.status).toBe(200);
        expect(contentRes.headers["content-type"]).toBe("image/webp");
        expect(contentRes.headers["x-content-type-options"]).toBe("nosniff");
        expect(contentRes.headers["cache-control"]).toBe(
          "private, max-age=3600",
        );
        expect(contentRes.headers["content-disposition"]).toBe("inline");

        const bytes = Buffer.from(contentRes.data as ArrayBuffer);
        expect(bytes.length).toBeGreaterThan(0);
        expect(bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
        expect(bytes.subarray(8, 12).toString("ascii")).toBe("WEBP");

        // 3. Enriched listing GETs contain media and media_upload
        const listRes = await api.get("/vendor/marketplace/listings", {
          headers: authHeaders(vendorA.token),
        });
        expect(listRes.status).toBe(200);
        expect(listRes.data.media_upload).toMatchObject({
          enabled: true,
          max_files: 5,
          max_bytes: 8388608,
          mime_types: ["image/jpeg", "image/png", "image/webp"],
        });

        const listingInList = (
          listRes.data.listings as Array<Record<string, unknown>>
        ).find((l) => l["id"] === listingAId);
        expect(listingInList).toBeDefined();
        const mediaList = listingInList?.["media"] as Array<
          Record<string, unknown>
        >;
        expect(mediaList).toHaveLength(1);
        expect(mediaList[0]?.["id"]).toBe(mediaId);
        expect(mediaList[0]?.["storage_key"]).toBeUndefined();

        const singleListingRes = await api.get(
          `/vendor/marketplace/listings/${listingAId}`,
          { headers: authHeaders(vendorA.token) },
        );
        expect(singleListingRes.status).toBe(200);
        expect(singleListingRes.data.listing.media).toHaveLength(1);
        expect(singleListingRes.data.listing.media[0].id).toBe(mediaId);
        expect(singleListingRes.data.media_upload.enabled).toBe(true);

        // 4. Staff compliance reviewer access (admin GET /content) -> 200
        const adminTokens = await setupAdminTokens();
        const adminStaffRes = await api.get(
          `/admin/marketplace/listings/${listingAId}/media/${mediaId}/content`,
          {
            headers: authHeaders(adminTokens.staffToken),
            responseType: "arraybuffer",
          },
        );
        expect(adminStaffRes.status).toBe(200);
        expect(adminStaffRes.headers["content-type"]).toBe("image/webp");

        // 5. Non-staff admin refusal -> 400 or 403
        const adminNonStaffRes = await api
          .get(
            `/admin/marketplace/listings/${listingAId}/media/${mediaId}/content`,
            {
              headers: authHeaders(adminTokens.nonStaffToken),
            },
          )
          .catch(catchResponse);
        expect([400, 403]).toContain(adminNonStaffRes.status);

        // 6. Cross-tenant isolation with Vendor B -> 404 on upload, content, and delete
        const vendorB = await setupVendor("life-b");

        const crossUploadRes = await api
          .post(
            `/vendor/marketplace/listings/${listingAId}/media`,
            createMediaFormData(sampleImageBuffer),
            { headers: authHeaders(vendorB.token) },
          )
          .catch(catchResponse);
        expect(crossUploadRes.status).toBe(404);

        const crossContentRes = await api
          .get(
            `/vendor/marketplace/listings/${listingAId}/media/${mediaId}/content`,
            { headers: authHeaders(vendorB.token) },
          )
          .catch(catchResponse);
        expect(crossContentRes.status).toBe(404);

        const crossDeleteRes = await api
          .delete(
            `/vendor/marketplace/listings/${listingAId}/media/${mediaId}`,
            { headers: authHeaders(vendorB.token) },
          )
          .catch(catchResponse);
        expect(crossDeleteRes.status).toBe(404);

        // 7. Delete photo as Vendor A (DELETE /media/:id) -> 200
        const deleteRes = await api.delete(
          `/vendor/marketplace/listings/${listingAId}/media/${mediaId}`,
          { headers: authHeaders(vendorA.token) },
        );
        expect(deleteRes.status).toBe(200);
        expect(deleteRes.data).toEqual({
          id: mediaId,
          deleted: true,
        });

        // 8. Subsequent GET /content returns 404
        const contentAfterDelete = await api
          .get(
            `/vendor/marketplace/listings/${listingAId}/media/${mediaId}/content`,
            { headers: authHeaders(vendorA.token) },
          )
          .catch(catchResponse);
        expect(contentAfterDelete.status).toBe(404);
      });
    });

    describe("Concurrency and 5-photo limit guards", () => {
      it("handles concurrent uploads correctly and rejects the 6th photo with 409", async () => {
        const vendor = await setupVendor("concurrent");
        const listing = await vendor.createListing("Дерев'яний стіл");
        const listingId = listing["id"] as string;

        // 1. Concurrently upload 2 photos
        const [upload1, upload2] = await Promise.all([
          api.post(
            `/vendor/marketplace/listings/${listingId}/media`,
            createMediaFormData(sampleImageBuffer),
            { headers: authHeaders(vendor.token) },
          ),
          api.post(
            `/vendor/marketplace/listings/${listingId}/media`,
            createMediaFormData(sampleImageBuffer),
            { headers: authHeaders(vendor.token) },
          ),
        ]);

        expect(upload1.status).toBe(201);
        expect(upload2.status).toBe(201);
        const pos1 = upload1.data.media.position as number;
        const pos2 = upload2.data.media.position as number;
        expect(pos1).not.toBe(pos2);
        expect(new Set([pos1, pos2])).toEqual(new Set([0, 1]));

        // 2. Upload photos 3, 4, 5 sequentially
        for (let i = 2; i < 5; i++) {
          const res = await api.post(
            `/vendor/marketplace/listings/${listingId}/media`,
            createMediaFormData(sampleImageBuffer),
            { headers: authHeaders(vendor.token) },
          );
          expect(res.status).toBe(201);
          expect(res.data.media.position).toBe(i);
        }

        // Verify listing now has exactly 5 photos
        const listingCheck = await api.get(
          `/vendor/marketplace/listings/${listingId}`,
          { headers: authHeaders(vendor.token) },
        );
        expect(listingCheck.data.listing.media).toHaveLength(5);

        // 3. Attempt to upload the 6th photo -> should reject with 409 media_limit_reached
        const sixthUpload = await api
          .post(
            `/vendor/marketplace/listings/${listingId}/media`,
            createMediaFormData(sampleImageBuffer),
            { headers: authHeaders(vendor.token) },
          )
          .catch(catchResponse);

        expect(sixthUpload.status).toBe(409);
        expect(sixthUpload.data).toMatchObject({
          type: "media_limit_reached",
          message: "До виробу можна додати не більше 5 фото.",
        });
      });
    });

    describe("Non-editable state guards", () => {
      it("rejects photo upload and delete when listing is in submitted state with 409", async () => {
        const vendor = await setupVendor("state-guard");
        const listing = await vendor.createListing("Тканий килим");
        const listingId = listing["id"] as string;

        // 1. Upload one photo while in draft state
        const uploadRes = await api.post(
          `/vendor/marketplace/listings/${listingId}/media`,
          createMediaFormData(sampleImageBuffer),
          { headers: authHeaders(vendor.token) },
        );
        expect(uploadRes.status).toBe(201);
        const mediaId = uploadRes.data.media.id as string;

        // 2. Submit listing for moderation
        const submitRes = await api.post(
          `/vendor/marketplace/listings/${listingId}/submit`,
          {},
          { headers: authHeaders(vendor.token) },
        );
        expect(submitRes.status).toBe(200);
        expect(submitRes.data.listing.state).toBe("submitted");

        // 3. Attempt upload on submitted listing -> 409 listing_not_editable
        const postWhenSubmitted = await api
          .post(
            `/vendor/marketplace/listings/${listingId}/media`,
            createMediaFormData(sampleImageBuffer),
            { headers: authHeaders(vendor.token) },
          )
          .catch(catchResponse);

        expect(postWhenSubmitted.status).toBe(409);
        expect(postWhenSubmitted.data).toMatchObject({
          type: "listing_not_editable",
          message:
            "Змінювати фото можна лише в чернетці, після запиту на зміни або у схваленій позиції (після зміни вона повернеться в чернетку).",
        });

        // 4. Attempt delete on submitted listing -> 409 listing_not_editable
        const deleteWhenSubmitted = await api
          .delete(
            `/vendor/marketplace/listings/${listingId}/media/${mediaId}`,
            { headers: authHeaders(vendor.token) },
          )
          .catch(catchResponse);

        expect(deleteWhenSubmitted.status).toBe(409);
        expect(deleteWhenSubmitted.data).toMatchObject({
          type: "listing_not_editable",
          message:
            "Змінювати фото можна лише в чернетці, після запиту на зміни або у схваленій позиції (після зміни вона повернеться в чернетку).",
        });

        // 5. Existing media content can still be read (GET /content) -> 200
        const contentRes = await api.get(
          `/vendor/marketplace/listings/${listingId}/media/${mediaId}/content`,
          {
            headers: authHeaders(vendor.token),
            responseType: "arraybuffer",
          },
        );
        expect(contentRes.status).toBe(200);
        expect(contentRes.headers["content-type"]).toBe("image/webp");
      });
    });
  },
});
