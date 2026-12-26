import { randomUUID } from "node:crypto";
import {
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaService,
} from "@medusajs/framework/utils";
import type { Context } from "@medusajs/framework/types";
import type { EntityManager } from "@medusajs/framework/mikro-orm/knex";
import type {
  ArtisanApplicationWithConsentInput,
  ArtisanApplicationWithConsentResult,
  ListingMediaAttachInput,
  ListingMediaDetachInput,
  ProductReviewModerationInput,
  ProductReviewModerationResult,
  CatalogListingDecisionInput,
  VendorCatalogListingArchiveInput,
  VendorCatalogListingArchiveResult,
  VendorCatalogListingUpdateInput,
  VendorAccountRegistrationInput,
  VendorAccountRegistrationResult,
  ReserveVendorAiInsightGenerationResult,
  VendorAiInsightRun,
  VendorInsightAggregates,
} from "../../types/service-types.js";
import { VENDOR_INSIGHT_DAILY_LIMIT } from "../ai-draft/vendor-insights.js";
import { ARTISAN_PRIVACY_NOTICE_VERSION } from "./artisan-application-intake.js";
import {
  isUniqueConstraintViolation,
  slugifyWorkshopName,
  VENDOR_HANDLE_PATTERN,
} from "./vendor-account.js";
import { MedusaError } from "@medusajs/framework/utils";
import {
  assertListingMediaEditable,
  LISTING_MEDIA_MAX_FILES,
  listingMediaErrors,
} from "./listing-media.js";
import { createSyntheticOrder as writeSyntheticOrder } from "./customer-orders.js";
import type {
  SyntheticOrderCreateInput,
  SyntheticOrderCreateResult,
} from "./customer-orders.js";
import {
  applyApprovedListingSnapshot,
  createApprovedListingSnapshot,
  parseApprovedListingSnapshot,
} from "./listing-version.js";
import {
  Vendor,
  VendorMember,
  VendorProfile,
  VendorVerification,
  ComplianceDocument,
  CatalogListing,
  ListingMedia,
  ProductClaim,
  ModerationDecision,
  StaffRoleAssignment,
  AuditEvent,
  ParentOrder,
  VendorChildOrder,
  VendorPayable,
  SettlementBatch,
  ArtisanApplication,
  OrderLine,
  Shipment,
  TrackingEvent,
  ProductReview,
  ReviewModerationDecision,
  ListingInquiry,
  InquiryMessage,
  ListingReview,
} from "./models/index.js";
import {
  computeRatingSummary,
  isServiceReviewsEnabled,
  prefillServiceReviewComplianceReasons,
  SERVICE_REVIEW_WINDOW_DAYS,
  ServiceReviewError,
  serviceReviewNotFoundError,
  toAdminServiceReview,
  toBuyerOwnReview,
  toPublicServiceReview,
  type RatingSummary,
} from "./service-reviews.js";
import {
  canTransitionInquiryStatus,
  generateBuyerThreadToken,
  hashBuyerThreadToken,
  INQUIRY_MESSAGE_DAILY_CAP,
  INQUIRY_MESSAGE_HOURLY_CAP,
  INQUIRY_TOKEN_TTL_DAYS,
  InquiryChatError,
  inquiryNotFoundError,
  sanitizeInquiryMessageBody,
  decodeBuyerInquiryCursor,
  encodeBuyerInquiryCursor,
  serializeInquiryMessage,
  toBuyerInquirySummary,
  toBuyerInquiryThread,
  toVendorInquirySummary,
  toVendorInquiryThread,
  type InquiryStatus,
} from "./inquiry-chat.js";
import type {
  CreatePersistedListingInquiryInput,
  CreatePersistedListingInquiryResult,
  BuyerInquiryReviewState,
  CustomerInquiryThreadInput,
  ListCustomerInquiriesInput,
  ListCustomerInquiriesResult,
  PostCustomerInquiryMessageInput,
  GetBuyerInquiryThreadInput,
  ListAdminServiceReviewsInput,
  ListPublicListingReviewsInput,
  ListVendorInquiriesInput,
  ModerateServiceReviewInput,
  SubmitServiceReviewInput,
  PostBuyerInquiryMessageInput,
  PostInquiryMessageResult,
  PostVendorInquiryMessageInput,
  UpdateVendorInquiryStatusInput,
  UpdateVendorInquiryStatusResult,
  VendorInquiryThreadInput,
} from "../../types/service-types.js";

function buyerInquiryListingInfo(listing: Record<string, unknown> | null) {
  if (!listing) return null;
  const state = listing["listing_state"];
  const isPresent = listing["listing_deleted_at"] == null;
  const currentIsApproved = isPresent && state === "approved";
  const publicSnapshot =
    isPresent &&
    (state === "draft" ||
      state === "changes_requested" ||
      state === "submitted" ||
      state === "under_review")
      ? parseApprovedListingSnapshot(listing["listing_approved_snapshot"])
      : null;
  const title = currentIsApproved
    ? listing["listing_title"]
    : publicSnapshot?.["title"];
  const type = currentIsApproved
    ? listing["listing_type"]
    : publicSnapshot?.["listing_type"];
  return {
    listing_title:
      typeof title === "string" && title.trim() !== "" ? title : null,
    listing_type: type === "product" || type === "service" ? type : null,
    vendor_name: listing["vendor_name"],
  };
}

class MarketplaceModuleService extends MedusaService({
  Vendor,
  VendorMember,
  VendorProfile,
  VendorVerification,
  ComplianceDocument,
  CatalogListing,
  ListingMedia,
  ProductClaim,
  ModerationDecision,
  StaffRoleAssignment,
  AuditEvent,
  ParentOrder,
  VendorChildOrder,
  VendorPayable,
  SettlementBatch,
  ArtisanApplication,
  OrderLine,
  Shipment,
  TrackingEvent,
  ProductReview,
  ReviewModerationDecision,
  ListingInquiry,
  InquiryMessage,
  ListingReview,
}) {
  protected async ensureApprovedSnapshot(
    listing: Record<string, unknown>,
    sharedContext?: Context<EntityManager>,
  ) {
    const snapshot = parseApprovedListingSnapshot(listing["approved_snapshot"]);
    if (listing["state"] !== "approved") return snapshot;
    const media = await this.listListingMedias(
      { listing_id: listing["id"] },
      { order: { position: "ASC" } },
      sharedContext,
    );
    const created = createApprovedListingSnapshot(listing, media);
    await this.updateCatalogListings(
      {
        id: String(listing["id"]),
        approved_snapshot: created as Record<string, unknown>,
      },
      sharedContext,
    );
    listing["approved_snapshot"] = created;
    return created;
  }

  @InjectManager()
  async listPublicShowcaseCatalogListings(
    input: { id?: string } = {},
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>[]> {
    const manager = sharedContext?.manager;
    if (!manager) throw new Error("Запит каталогу потребує менеджера БД.");
    return await manager.execute<Record<string, unknown>[]>(
      `
      SELECT listing.*,
        COALESCE(active_media.media, '[]'::jsonb) AS "current_approved_media"
      FROM "catalog_listing" AS listing
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(to_jsonb(media) ORDER BY media."position") AS media
        FROM "listing_media" AS media
        WHERE media."listing_id" = listing."id"
          AND media."deleted_at" IS NULL
      ) AS active_media ON TRUE
      WHERE listing."deleted_at" IS NULL
        AND listing."state" IN ('approved', 'draft', 'changes_requested', 'submitted', 'under_review')
        AND listing."state" <> 'archived'
        AND (listing."state" = 'approved' OR listing."approved_snapshot" IS NOT NULL)
        ${input.id ? 'AND listing."id" = ?' : ""}
      ORDER BY listing."created_at" DESC
      LIMIT 200
    `,
      input.id ? [input.id] : [],
    );
  }

  @InjectManager()
  async getVendorListingInquiryCounts(
    input: { vendorId: string; listingIds: string[] },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ listing_id: string; inquiry_count: number }[]> {
    if (input.listingIds.length === 0) return [];
    const manager = sharedContext?.manager;
    if (!manager) throw new Error("Статистика звернень потребує менеджера БД.");
    const placeholders = input.listingIds.map(() => "?").join(", ");
    const rows = await manager.execute<
      { listing_id: string; inquiry_count: string | number }[]
    >(
      `SELECT "listing_id", COUNT(*)::int AS "inquiry_count"
       FROM "audit_event"
       WHERE "tenant_id" = ?
         AND "action" = 'listing_inquiry.sent'
         AND "listing_id" IN (${placeholders})
       GROUP BY "listing_id"`,
      [input.vendorId, ...input.listingIds],
    );
    return rows.map((row) => ({
      listing_id: String(row["listing_id"]),
      inquiry_count: Number(row["inquiry_count"]),
    }));
  }

  @InjectManager()
  async getPublicListingMedia(
    input: { listingId: string; mediaId: string },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ storage_key: string; mime_type: string } | null> {
    const manager = sharedContext?.manager;
    if (!manager) throw new Error("Публічне фото потребує менеджера БД.");
    const [media] = await manager.execute<
      { storage_key: unknown; mime_type: unknown }[]
    >(
      `SELECT saved."storage_key", saved."mime_type"
       FROM (
         SELECT media."storage_key", media."mime_type"
         FROM "catalog_listing" AS listing
         JOIN "listing_media" AS media
           ON media."listing_id" = listing."id"
          AND media."id" = ?
          AND media."deleted_at" IS NULL
         WHERE listing."id" = ?
           AND listing."deleted_at" IS NULL
           AND listing."state" = 'approved'
         UNION ALL
         SELECT item->>'storage_key', item->>'mime_type'
         FROM "catalog_listing" AS listing
         CROSS JOIN LATERAL jsonb_array_elements(
           CASE
             WHEN jsonb_typeof(listing."approved_snapshot"->'media') = 'array'
               THEN listing."approved_snapshot"->'media'
             ELSE '[]'::jsonb
           END
         ) AS media_item(item)
         WHERE listing."id" = ?
           AND listing."deleted_at" IS NULL
           AND listing."state" IN ('draft', 'changes_requested', 'submitted', 'under_review')
           AND listing."state" <> 'archived'
           AND item->>'id' = ?
       ) AS saved
       LIMIT 1`,
      [input.mediaId, input.listingId, input.listingId, input.mediaId],
    );
    return typeof media?.storage_key === "string" &&
      typeof media.mime_type === "string"
      ? { storage_key: media.storage_key, mime_type: media.mime_type }
      : null;
  }

  @InjectManager()
  async registerVendorAccount(
    input: VendorAccountRegistrationInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<VendorAccountRegistrationResult> {
    return await this.registerVendorAccount_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async registerVendorAccount_(
    input: VendorAccountRegistrationInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<VendorAccountRegistrationResult> {
    if (!sharedContext?.transactionManager) {
      throw new Error(
        "Реєстрація майстерні потребує транзакційного менеджера.",
      );
    }

    try {
      const activeMembers = await this.listVendorMembers(
        { auth_identity_id: input.authIdentityId, active: true },
        undefined,
        sharedContext,
      );
      if (activeMembers.length > 0) {
        throw new MedusaError(
          MedusaError.Types.DUPLICATE_ERROR,
          "Ця auth identity вже має активне членство майстерні.",
        );
      }

      const handle = await this.resolveAvailableVendorHandle(
        input.workshopName,
        input.handle,
        sharedContext,
      );
      const vendor = await this.createVendors(
        { handle, name: input.workshopName, status: "active" },
        sharedContext,
      );
      const profile = await this.createVendorProfiles(
        {
          vendor_id: vendor.id,
          display_name: input.displayName,
          summary: input.summary ?? null,
          location: input.location ?? null,
        },
        sharedContext,
      );
      const membership = await this.createVendorMembers(
        {
          vendor_id: vendor.id,
          auth_identity_id: input.authIdentityId,
          role: "owner",
          active: true,
        },
        sharedContext,
      );
      await this.createAuditEvents(
        {
          actor_id: input.authIdentityId,
          actor_type: "vendor_member",
          action: "vendor_account.registered",
          tenant_id: vendor.id,
          listing_id: null,
          payload: {
            handle,
            privacy_policy_version: ARTISAN_PRIVACY_NOTICE_VERSION,
            accepted_terms: true,
            accepted_privacy_policy: true,
          },
        },
        sharedContext,
      );

      return { vendor, profile, membership };
    } catch (error) {
      if (
        isUniqueConstraintViolation(error, [
          "UQ_vendor_member_active_auth_identity_id",
          "UQ_vendor_handle",
        ])
      ) {
        throw new MedusaError(
          MedusaError.Types.DUPLICATE_ERROR,
          "Активне членство або handle майстерні вже існує.",
        );
      }
      throw error;
    }
  }

  protected async resolveAvailableVendorHandle(
    workshopName: string,
    requestedHandle: string | undefined,
    sharedContext: Context<EntityManager>,
  ): Promise<string> {
    if (requestedHandle && !VENDOR_HANDLE_PATTERN.test(requestedHandle)) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Handle майстерні має містити лише малі латинські літери, цифри та дефіси.",
      );
    }
    const base = requestedHandle ?? slugifyWorkshopName(workshopName);
    for (let suffix = 1; suffix <= 100; suffix++) {
      const candidate =
        suffix === 1
          ? base
          : `${base.slice(0, 60 - String(suffix).length - 1)}-${suffix}`;
      const existing = await this.listVendors(
        { handle: candidate },
        undefined,
        sharedContext,
      );
      if (existing.length === 0) return candidate;
      if (requestedHandle) {
        throw new MedusaError(
          MedusaError.Types.DUPLICATE_ERROR,
          "Цей handle майстерні вже використовується.",
        );
      }
    }
    throw new MedusaError(
      MedusaError.Types.DUPLICATE_ERROR,
      "Не вдалося підібрати унікальний handle майстерні.",
    );
  }

  @InjectManager()
  async updateVendorProfile(
    vendorId: string,
    profileId: string,
    updates: {
      display_name?: string;
      summary?: string | null;
      location?: string | null;
      public_contacts?: import("@life/types").PublicContacts;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    const profiles = await this.listVendorProfiles(
      { id: profileId, vendor_id: vendorId },
      undefined,
      sharedContext,
    );
    const profile = profiles[0];
    if (!profile) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Профіль майстерні не знайдено.",
      );
    }
    return await this.updateVendorProfiles(
      { id: profileId, ...updates },
      sharedContext,
    );
  }

  @InjectManager()
  async setVendorProfilePhoto(
    input: {
      vendorId: string;
      actorId: string;
      photoId: string;
      storageKey: string;
      mimeType: string;
      width: number;
      height: number;
      sizeBytes: number;
      moderationStatus: string;
      moderationAdvisory: string | null;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    previousStorageKey: string | null;
    profile: Record<string, unknown>;
  }> {
    return await this.setVendorProfilePhoto_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async setVendorProfilePhoto_(
    input: {
      vendorId: string;
      actorId: string;
      photoId: string;
      storageKey: string;
      mimeType: string;
      width: number;
      height: number;
      sizeBytes: number;
      moderationStatus: string;
      moderationAdvisory: string | null;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    previousStorageKey: string | null;
    profile: Record<string, unknown>;
  }> {
    const [profile] = await this.listVendorProfiles(
      { vendor_id: input.vendorId },
      undefined,
      sharedContext,
    );
    if (!profile) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Профіль майстерні не знайдено.",
      );
    }
    const previousStorageKey =
      typeof profile["photo_storage_key"] === "string" &&
      profile["photo_storage_key"].length > 0
        ? profile["photo_storage_key"]
        : null;
    const updated = await this.updateVendorProfiles(
      {
        id: String(profile["id"]),
        photo_id: input.photoId,
        photo_storage_key: input.storageKey,
        photo_mime_type: input.mimeType,
        photo_width: input.width,
        photo_height: input.height,
        photo_size_bytes: input.sizeBytes,
        photo_moderation_status: input.moderationStatus,
        photo_moderation_advisory: input.moderationAdvisory,
        photo_updated_at: new Date(),
      },
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "vendor_member",
        action: "vendor_profile.photo_uploaded",
        tenant_id: input.vendorId,
        listing_id: null,
        payload: {
          photo_id: input.photoId,
          size_bytes: input.sizeBytes,
          moderation_status: input.moderationStatus,
          replaced: Boolean(previousStorageKey),
        },
      },
      sharedContext,
    );
    return {
      previousStorageKey,
      profile: updated as unknown as Record<string, unknown>,
    };
  }

  @InjectManager()
  async clearVendorProfilePhoto(
    input: { vendorId: string; actorId: string },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    previousStorageKey: string | null;
    profile: Record<string, unknown>;
  }> {
    return await this.clearVendorProfilePhoto_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async clearVendorProfilePhoto_(
    input: { vendorId: string; actorId: string },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    previousStorageKey: string | null;
    profile: Record<string, unknown>;
  }> {
    const [profile] = await this.listVendorProfiles(
      { vendor_id: input.vendorId },
      undefined,
      sharedContext,
    );
    if (!profile) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Профіль майстерні не знайдено.",
      );
    }
    const previousPhotoId =
      typeof profile["photo_id"] === "string" ? profile["photo_id"] : null;
    const previousStorageKey =
      typeof profile["photo_storage_key"] === "string" &&
      profile["photo_storage_key"].length > 0
        ? profile["photo_storage_key"]
        : null;
    const updated = await this.updateVendorProfiles(
      {
        id: String(profile["id"]),
        photo_id: null,
        photo_storage_key: null,
        photo_mime_type: null,
        photo_width: null,
        photo_height: null,
        photo_size_bytes: null,
        photo_moderation_status: null,
        photo_moderation_advisory: null,
        photo_updated_at: null,
      },
      sharedContext,
    );
    if (previousPhotoId || previousStorageKey) {
      await this.createAuditEvents(
        {
          actor_id: input.actorId,
          actor_type: "vendor_member",
          action: "vendor_profile.photo_deleted",
          tenant_id: input.vendorId,
          listing_id: null,
          payload: { photo_id: previousPhotoId },
        },
        sharedContext,
      );
    }
    return {
      previousStorageKey,
      profile: updated as unknown as Record<string, unknown>,
    };
  }

  @InjectManager()
  async createSyntheticOrder(
    input: SyntheticOrderCreateInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<SyntheticOrderCreateResult> {
    return await this.createSyntheticOrder_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async createSyntheticOrder_(
    input: SyntheticOrderCreateInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<SyntheticOrderCreateResult> {
    if (!sharedContext?.transactionManager) {
      throw new Error(
        "Створення синтетичного замовлення потребує транзакційного менеджера сутностей.",
      );
    }

    return await writeSyntheticOrder(
      this as unknown as Parameters<typeof writeSyntheticOrder>[0],
      input,
      sharedContext,
    );
  }

  @InjectManager()
  async moderateProductReview(
    input: ProductReviewModerationInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<ProductReviewModerationResult> {
    return await this.moderateProductReview_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async moderateProductReview_(
    input: ProductReviewModerationInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<ProductReviewModerationResult> {
    const transactionManager = sharedContext?.transactionManager;
    if (!transactionManager) {
      throw new Error(
        "Модерація відгуку потребує транзакційного менеджера сутностей.",
      );
    }

    const lockedReviews = await transactionManager.execute(
      'SELECT * FROM "product_review" WHERE "id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.reviewId],
    );
    const review = lockedReviews[0] as Record<string, unknown> | undefined;
    if (!review || review["status"] !== "pending") {
      return { conflict: true };
    }

    const existingDecisions = await transactionManager.execute(
      'SELECT "id" FROM "review_moderation_decision" WHERE "review_id" = ?',
      [input.reviewId],
    );
    if (existingDecisions.length > 0) {
      return { conflict: true };
    }

    const updatedRows = await transactionManager.nativeUpdate(
      "product_review",
      {
        id: input.reviewId,
        status: "pending",
        deleted_at: null,
      },
      {
        status: input.targetStatus,
        moderator_id: input.reviewerId,
        moderation_rationale: input.rationale,
        reviewed_at: new Date(),
      },
    );
    if (updatedRows !== 1) {
      return { conflict: true };
    }

    const decision = await this.createReviewModerationDecisions(
      {
        review_id: input.reviewId,
        reviewer_id: input.reviewerId,
        target_status: input.targetStatus,
        rationale: input.rationale,
      },
      sharedContext,
    );
    const vendorId =
      typeof review["vendor_id"] === "string" ? review["vendor_id"] : null;
    await this.createAuditEvents(
      {
        actor_id: input.reviewerId,
        actor_type: "staff",
        action: `review.${input.targetStatus}`,
        tenant_id: vendorId,
        listing_id: null,
        correlation_id: input.correlationId ?? null,
        payload: {
          review_id: input.reviewId,
          rationale: input.rationale,
        },
      },
      sharedContext,
    );

    return {
      review: {
        ...review,
        status: input.targetStatus,
        moderator_id: input.reviewerId,
        moderation_rationale: input.rationale,
        reviewed_at: new Date(),
      },
      decision,
    };
  }

  @InjectManager()
  async updateVendorCatalogListing(
    input: VendorCatalogListingUpdateInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    return await this.updateVendorCatalogListing_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async updateVendorCatalogListing_(
    input: VendorCatalogListingUpdateInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    const manager = sharedContext?.transactionManager;
    if (!manager) throw new Error("Редагування позиції потребує транзакції.");
    const [listing] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.listingId, input.vendorId],
    );
    if (!listing) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Позицію не знайдено.",
      );
    }
    const rawUpdatedAt = listing["updated_at"];
    const actualUpdatedAt =
      rawUpdatedAt instanceof Date
        ? rawUpdatedAt.getTime()
        : new Date(String(rawUpdatedAt)).getTime();
    const expectedUpdatedAt = new Date(input.expectedUpdatedAt).getTime();
    if (
      !Number.isFinite(expectedUpdatedAt) ||
      actualUpdatedAt !== expectedUpdatedAt
    ) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Позицію змінено паралельно. Оновіть сторінку та повторіть дію.",
      );
    }
    const state = String(listing["state"]);
    if (!["draft", "changes_requested", "approved"].includes(state)) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Неможливо редагувати позицію під час перевірки.",
      );
    }
    const data: Record<string, unknown> = {
      ...input.updates,
      id: input.listingId,
    };
    if (state === "approved") {
      const snapshot = await this.ensureApprovedSnapshot(
        listing,
        sharedContext,
      );
      if (!snapshot) {
        throw new MedusaError(
          MedusaError.Types.CONFLICT,
          "Не вдалося зберегти схвалену версію позиції.",
        );
      }
      data["state"] = "draft";
      data["approved_snapshot"] = snapshot;
      data["submitted_at"] = null;
    }
    const updated = await this.updateCatalogListings(data, sharedContext);
    if (state === "approved") {
      await this.createAuditEvents(
        {
          actor_id: input.actorId,
          actor_type: "vendor_member",
          action: "vendor_listing_edited_from_approved",
          tenant_id: input.vendorId,
          listing_id: input.listingId,
          payload: { from_state: state, to_state: "draft" },
        },
        sharedContext,
      );
    }
    await manager.flush();
    const [persisted] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "deleted_at" IS NULL',
      [input.listingId],
    );
    return persisted ?? updated;
  }

  @InjectManager()
  async restorePublishedVendorCatalogListing(
    input: {
      listingId: string;
      vendorId: string;
      actorId: string;
      expectedUpdatedAt: string;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    listing: Record<string, unknown>;
    orphanedMediaCount: number;
  }> {
    return await this.restorePublishedVendorCatalogListing_(
      input,
      sharedContext,
    );
  }

  @InjectManager()
  async withdrawVendorCatalogListing(
    input: {
      listingId: string;
      vendorId: string;
      actorId: string;
      expectedUpdatedAt: string;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    return await this.withdrawVendorCatalogListing_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async withdrawVendorCatalogListing_(
    input: {
      listingId: string;
      vendorId: string;
      actorId: string;
      expectedUpdatedAt: string;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ) {
    const manager = sharedContext?.transactionManager;
    if (!manager) throw new Error("Відкликання позиції потребує транзакції.");
    const [listing] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.listingId, input.vendorId],
    );
    if (!listing) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Позицію не знайдено.",
      );
    }
    const rawUpdatedAt = listing["updated_at"];
    const actualUpdatedAt =
      rawUpdatedAt instanceof Date
        ? rawUpdatedAt.getTime()
        : new Date(String(rawUpdatedAt)).getTime();
    const expectedUpdatedAt = new Date(input.expectedUpdatedAt).getTime();
    if (
      !Number.isFinite(expectedUpdatedAt) ||
      actualUpdatedAt !== expectedUpdatedAt
    ) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Позицію змінено паралельно. Оновіть сторінку та повторіть дію.",
      );
    }
    const previousState = String(listing["state"]);
    if (!["submitted", "under_review"].includes(previousState)) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Відкликати можна лише позицію, що очікує перевірки.",
      );
    }
    const updated = await this.updateCatalogListings(
      {
        id: input.listingId,
        state: "draft",
        submitted_at: null,
      },
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "vendor_member",
        action: "vendor_listing_withdrawn",
        tenant_id: input.vendorId,
        listing_id: input.listingId,
        payload: { from_state: previousState, to_state: "draft" },
      },
      sharedContext,
    );
    await manager.flush();
    const [persisted] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "deleted_at" IS NULL',
      [input.listingId],
    );
    return persisted ?? updated;
  }

  @InjectTransactionManager()
  protected async restorePublishedVendorCatalogListing_(
    input: {
      listingId: string;
      vendorId: string;
      actorId: string;
      expectedUpdatedAt: string;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ) {
    const manager = sharedContext?.transactionManager;
    if (!manager) throw new Error("Відновлення потребує транзакції.");
    const [listing] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.listingId, input.vendorId],
    );
    if (!listing) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Позицію не знайдено.",
      );
    }
    const rawUpdatedAt = listing["updated_at"];
    const actualUpdatedAt =
      rawUpdatedAt instanceof Date
        ? rawUpdatedAt.getTime()
        : new Date(String(rawUpdatedAt)).getTime();
    const expectedUpdatedAt = new Date(input.expectedUpdatedAt).getTime();
    if (
      !Number.isFinite(expectedUpdatedAt) ||
      actualUpdatedAt !== expectedUpdatedAt
    ) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Позицію змінено паралельно. Оновіть сторінку та повторіть дію.",
      );
    }
    if (!["draft", "changes_requested"].includes(String(listing["state"]))) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Повернути опубліковану версію можна лише з чернетки або після запиту на зміни.",
      );
    }
    const snapshot = parseApprovedListingSnapshot(listing["approved_snapshot"]);
    if (!snapshot) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Для цієї позиції немає збереженої опублікованої версії.",
      );
    }
    const publishedMediaIds = new Set(
      snapshot.media.map((media) => String(media["id"])),
    );
    const activeMedia = await this.listListingMedias(
      { listing_id: input.listingId, vendor_id: input.vendorId },
      undefined,
      sharedContext,
    );
    const orphanedMediaCount = activeMedia.filter(
      (media) => !publishedMediaIds.has(String(media["id"])),
    ).length;

    const staleMediaIds = activeMedia
      .filter((media) => !publishedMediaIds.has(String(media["id"])))
      .map((media) => String(media["id"]));
    if (staleMediaIds.length) {
      await this.softDeleteListingMedias(
        staleMediaIds,
        undefined,
        sharedContext,
      );
      await manager.flush();
    }

    // The partial unique index reserves each active (listing, position) pair.
    // Remove draft rows first, then restore each published photo at its saved
    // position so an upload that reused a deleted photo's position cannot win.
    for (const media of snapshot.media) {
      if (typeof media["id"] !== "string") continue;
      await manager.execute(
        'UPDATE "listing_media" SET "deleted_at" = NULL, "position" = ?, "updated_at" = NOW() WHERE "id" = ? AND "listing_id" = ? AND "vendor_id" = ?',
        [media["position"], media["id"], input.listingId, input.vendorId],
      );
    }

    const restored = applyApprovedListingSnapshot(snapshot);
    const updated = await this.updateCatalogListings(
      {
        ...restored,
        id: input.listingId,
        state: "approved",
        approved_snapshot: null,
        submitted_at: null,
      },
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "vendor_member",
        action: "vendor_listing_published_version_restored",
        tenant_id: input.vendorId,
        listing_id: input.listingId,
        payload: {
          from_state: listing["state"],
          to_state: "approved",
          orphaned_media_count: orphanedMediaCount,
        },
      },
      sharedContext,
    );
    await manager.flush();
    const [persisted] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "deleted_at" IS NULL',
      [input.listingId],
    );
    return { listing: persisted ?? updated, orphanedMediaCount };
  }

  @InjectManager()
  async archiveVendorCatalogListing(
    input: VendorCatalogListingArchiveInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<VendorCatalogListingArchiveResult> {
    return await this.archiveVendorCatalogListing_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async archiveVendorCatalogListing_(
    input: VendorCatalogListingArchiveInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<VendorCatalogListingArchiveResult> {
    const manager = sharedContext?.transactionManager;
    if (!manager) throw new Error("Архівація позиції потребує транзакції.");
    const [listing] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.listingId, input.vendorId],
    );
    if (!listing) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Позицію не знайдено.",
      );
    }
    const rawUpdatedAt = listing["updated_at"];
    const actualUpdatedAt =
      rawUpdatedAt instanceof Date
        ? rawUpdatedAt.getTime()
        : new Date(String(rawUpdatedAt)).getTime();
    const expectedUpdatedAt = new Date(input.expectedUpdatedAt).getTime();
    if (
      !Number.isFinite(expectedUpdatedAt) ||
      actualUpdatedAt !== expectedUpdatedAt
    ) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Позицію змінено паралельно. Оновіть сторінку та повторіть дію.",
      );
    }
    const previousState = String(listing["state"]);
    if (
      ![
        "draft",
        "changes_requested",
        "submitted",
        "approved",
        "rejected",
      ].includes(previousState)
    ) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Неможливо видалити позицію в цьому статусі.",
      );
    }
    const approvedSnapshot = parseApprovedListingSnapshot(
      listing["approved_snapshot"],
    );
    const activeMedia = await this.listListingMedias(
      { listing_id: input.listingId, vendor_id: input.vendorId },
      undefined,
      sharedContext,
    );
    const activeMediaIds = new Set(
      activeMedia.map((media) => String(media["id"])),
    );
    const orphanedMediaCount =
      approvedSnapshot?.media.filter(
        (media) => !activeMediaIds.has(String(media["id"])),
      ).length ?? 0;

    // Every photo the draft or the published version used goes with the
    // listing; the caller removes the stored objects after commit.
    const candidateKeys = [
      ...activeMedia.map((media) => media["storage_key"]),
      ...(approvedSnapshot?.media.map((media) => media["storage_key"]) ?? []),
    ].filter((key): key is string => typeof key === "string" && key !== "");
    const uniqueKeys = [...new Set(candidateKeys)];
    const sharedKeys = uniqueKeys.length
      ? await manager.execute<{ storage_key: string }[]>(
          `SELECT media."storage_key" FROM "listing_media" media
            WHERE media."storage_key" IN (?) AND media."listing_id" <> ?
              AND media."deleted_at" IS NULL
           UNION
           SELECT item->>'storage_key' FROM "catalog_listing" other,
                  jsonb_array_elements(
                    CASE WHEN jsonb_typeof(other."approved_snapshot"->'media') = 'array'
                         THEN other."approved_snapshot"->'media' ELSE '[]'::jsonb END
                  ) item
            WHERE other."id" <> ? AND other."deleted_at" IS NULL
              AND item->>'storage_key' IN (?)`,
          [uniqueKeys, input.listingId, input.listingId, uniqueKeys],
        )
      : [];
    const sharedKeySet = new Set(sharedKeys.map((row) => row.storage_key));
    const storageKeys = uniqueKeys.filter((key) => !sharedKeySet.has(key));

    if (activeMedia.length) {
      await this.softDeleteListingMedias(
        activeMedia.map((media) => String(media["id"])),
        undefined,
        sharedContext,
      );
    }
    await this.updateCatalogListings(
      { id: input.listingId, state: "archived", approved_snapshot: null },
      sharedContext,
    );
    await manager.flush();
    await this.softDeleteCatalogListings(
      [input.listingId],
      undefined,
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "vendor_member",
        action: "vendor_listing_archived",
        tenant_id: input.vendorId,
        listing_id: input.listingId,
        payload: {
          from_state: previousState,
          to_state: "archived",
          orphaned_media_count: orphanedMediaCount,
          removed_media_count: activeMedia.length,
        },
      },
      sharedContext,
    );
    return { storageKeys };
  }

  @InjectManager()
  async submitCatalogListing(
    input: { listingId: string; vendorId: string; actorId: string },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    return await this.submitCatalogListing_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async submitCatalogListing_(
    input: { listingId: string; vendorId: string; actorId: string },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    const manager = sharedContext?.transactionManager;
    if (!manager) throw new Error("Подання позиції потребує транзакції.");
    const [listing] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.listingId, input.vendorId],
    );
    if (!listing) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Позицію не знайдено для цієї майстерні.",
      );
    }
    const previousState = String(listing["state"]);
    if (!["draft", "changes_requested"].includes(previousState)) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Позицію у статусі " + previousState + " не можна подати на перевірку.",
      );
    }
    const updated = await this.updateCatalogListings(
      {
        id: input.listingId,
        state: "submitted",
        submitted_at: new Date(),
      },
      sharedContext,
    );
    await manager.flush();
    const [persisted] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "deleted_at" IS NULL',
      [input.listingId],
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "vendor_member",
        action: "submit_catalog_listing",
        tenant_id: input.vendorId,
        listing_id: input.listingId,
        payload: { from_state: previousState, to_state: "submitted" },
      },
      sharedContext,
    );
    return persisted ?? updated;
  }

  @InjectManager()
  async decideCatalogListing(
    input: CatalogListingDecisionInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    listing: Record<string, unknown>;
    decision: Record<string, unknown>;
  }> {
    return await this.decideCatalogListing_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async decideCatalogListing_(
    input: CatalogListingDecisionInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    listing: Record<string, unknown>;
    decision: Record<string, unknown>;
  }> {
    const manager = sharedContext?.transactionManager;
    if (!manager) throw new Error("Рішення модерації потребує транзакції.");
    const [listing] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.listingId],
    );
    if (!listing) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        "Позицію не знайдено.",
      );
    }
    const currentState = String(listing["state"]);
    if (input.expectedState && currentState !== input.expectedState) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Статус позиції змінився. Оновіть чергу модерації.",
      );
    }
    if (input.expectedState && !input.expectedUpdatedAt) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Не вдалося підтвердити версію позиції для рішення.",
      );
    }
    if (input.expectedUpdatedAt) {
      const rawUpdatedAt = listing["updated_at"];
      const actualUpdatedAt =
        rawUpdatedAt instanceof Date
          ? rawUpdatedAt.getTime()
          : new Date(String(rawUpdatedAt)).getTime();
      const expectedUpdatedAt = new Date(input.expectedUpdatedAt).getTime();
      if (
        !Number.isFinite(expectedUpdatedAt) ||
        actualUpdatedAt !== expectedUpdatedAt
      ) {
        throw new MedusaError(
          MedusaError.Types.CONFLICT,
          "Версія позиції змінилася. Перевірте її повторно.",
        );
      }
    }
    const transitions: Record<string, string[]> = {
      submitted: ["under_review", "changes_requested", "approved", "rejected"],
      under_review: ["changes_requested", "approved", "rejected"],
      approved: ["published", "rejected"],
    };
    if (!(transitions[currentState] || []).includes(input.targetState)) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Позицію вже змінили. Оновіть чергу модерації.",
      );
    }
    if (
      input.targetState === "published" &&
      input.reviewerRole !== "compliance_reviewer"
    ) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Лише фахівець із відповідності може опублікувати позицію.",
      );
    }
    const updateData: Record<string, unknown> = {
      id: input.listingId,
      state: input.targetState,
    };
    let orphanedMediaCount = 0;
    if (input.targetState === "approved") {
      const media = await this.listListingMedias(
        { listing_id: input.listingId },
        { order: { position: "ASC" } },
        sharedContext,
      );
      const nextSnapshot = createApprovedListingSnapshot(listing, media);
      const previousSnapshot = parseApprovedListingSnapshot(
        listing["approved_snapshot"],
      );
      const nextMediaIds = new Set(
        nextSnapshot.media.map((entry) => String(entry["id"])),
      );
      const activeMediaIds = new Set(media.map((entry) => String(entry["id"])));
      orphanedMediaCount =
        previousSnapshot?.media.filter(
          (entry) =>
            !nextMediaIds.has(String(entry["id"])) &&
            !activeMediaIds.has(String(entry["id"])),
        ).length ?? 0;
      updateData["approved_snapshot"] = nextSnapshot;
    } else if (input.targetState === "rejected") {
      const previousSnapshot = parseApprovedListingSnapshot(
        listing["approved_snapshot"],
      );
      const media = await this.listListingMedias(
        { listing_id: input.listingId },
        undefined,
        sharedContext,
      );
      const activeMediaIds = new Set(media.map((entry) => String(entry["id"])));
      orphanedMediaCount =
        previousSnapshot?.media.filter(
          (entry) => !activeMediaIds.has(String(entry["id"])),
        ).length ?? 0;
      updateData["approved_snapshot"] = null;
    }
    if (input.targetState === "published") {
      updateData["published_at"] = new Date();
      updateData["visibility"] = "local_demo";
      updateData["synthetic"] = true;
    }
    const updated = await this.updateCatalogListings(updateData, sharedContext);
    await manager.flush();
    const [persisted] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "deleted_at" IS NULL',
      [input.listingId],
    );
    const rationale = input.rationale || null;
    const decision = await this.createModerationDecisions(
      {
        listing_id: input.listingId,
        reviewer_id: input.reviewerId,
        from_state: currentState,
        to_state: input.targetState,
        rationale,
      },
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: input.reviewerId,
        actor_type: "staff_user",
        action: "moderation_decision_" + input.targetState,
        tenant_id:
          typeof listing["vendor_id"] === "string"
            ? listing["vendor_id"]
            : null,
        listing_id: input.listingId,
        payload: {
          from_state: currentState,
          to_state: input.targetState,
          rationale,
          orphaned_media_count: orphanedMediaCount,
        },
      },
      sharedContext,
    );
    return { listing: persisted ?? updated, decision };
  }

  @InjectManager()
  async createArtisanApplicationWithConsent(
    input: ArtisanApplicationWithConsentInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<ArtisanApplicationWithConsentResult> {
    return await this.createArtisanApplicationWithConsent_(
      input,
      sharedContext,
    );
  }

  @InjectTransactionManager()
  protected async createArtisanApplicationWithConsent_(
    input: ArtisanApplicationWithConsentInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<ArtisanApplicationWithConsentResult> {
    if (!sharedContext?.transactionManager) {
      throw new Error(
        "Створення заявки майстра потребує транзакційного менеджера сутностей.",
      );
    }

    const created = await this.createArtisanApplications(
      {
        name: input.name,
        workshop_name: input.workshopName,
        category: input.category,
        description: input.description,
        email: input.email,
        phone: input.phone,
        portfolio_url: input.portfolioUrl,
        status: "pending",
      },
      sharedContext,
    );

    const consentAcceptedAt = new Date().toISOString();
    await this.createAuditEvents(
      {
        actor_id: created.id,
        actor_type: "artisan_applicant",
        action: "artisan_application.privacy_consent_accepted",
        tenant_id: null,
        listing_id: null,
        correlation_id: created.id,
        payload: {
          application_id: created.id,
          accepted_terms: true,
          accepted_privacy_policy: true,
          privacy_policy_version: input.privacyPolicyVersion,
          accepted_at: consentAcceptedAt,
        },
      },
      sharedContext,
    );

    return {
      application: {
        id: created.id,
        name: created.name,
        workshop_name: created.workshop_name,
        category: created.category,
        status: created.status,
        created_at: created.created_at,
      },
      privacyPolicyVersion: input.privacyPolicyVersion,
      consentAcceptedAt,
    };
  }

  @InjectManager()
  async attachListingMedia(
    input: ListingMediaAttachInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    return await this.attachListingMedia_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async attachListingMedia_(
    input: ListingMediaAttachInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    const lockedListing = await this.lockEditableListing(input, sharedContext);
    const prevState = String(lockedListing["state"]);

    const existing = await this.listListingMedias(
      { listing_id: input.listingId },
      undefined,
      sharedContext,
    );
    if (existing.length >= LISTING_MEDIA_MAX_FILES) {
      throw listingMediaErrors.limitReached();
    }

    const media = await this.createListingMedias(
      {
        listing_id: input.listingId,
        vendor_id: input.vendorId,
        storage_key: input.storageKey,
        mime_type: input.mimeType,
        width: input.width,
        height: input.height,
        size_bytes: input.sizeBytes,
        position: Math.max(-1, ...existing.map(({ position }) => position)) + 1,
        source: input.source ?? "upload",
        generation_model: input.generationModel ?? null,
        moderation_status: input.moderationStatus ?? "ok",
        // The json model field is typed as an object at compile time; the
        // stored value is the moderation category-score array (jsonb).
        moderation_categories: (input.moderationCategories ??
          null) as unknown as Record<string, unknown> | null,
        moderation_advisory: input.moderationAdvisory ?? null,
        moderated_at: !input.moderatedAt
          ? null
          : input.moderatedAt instanceof Date
            ? input.moderatedAt
            : new Date(input.moderatedAt),
      },
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "vendor_member",
        action: "listing_media.uploaded",
        tenant_id: input.vendorId,
        listing_id: input.listingId,
        payload: {
          media_id: media.id,
          size_bytes: input.sizeBytes,
          source: input.source ?? "upload",
          moderation_status: input.moderationStatus ?? "ok",
        },
      },
      sharedContext,
    );
    if (prevState === "approved") {
      await this.updateCatalogListings(
        {
          id: input.listingId,
          state: "draft",
          submitted_at: null,
          approved_snapshot: lockedListing["approved_snapshot"] as Record<
            string,
            unknown
          >,
        },
        sharedContext,
      );
      await this.createAuditEvents(
        {
          actor_id: input.actorId,
          actor_type: "vendor_member",
          action: "vendor_listing_edited_from_approved",
          tenant_id: input.vendorId,
          listing_id: input.listingId,
          payload: {
            from_state: "approved",
            to_state: "draft",
            media_id: media.id,
            operation: "uploaded",
          },
        },
        sharedContext,
      );
    }
    return media as unknown as Record<string, unknown>;
  }

  @InjectManager()
  async detachListingMedia(
    input: ListingMediaDetachInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ storageKey: string | null }> {
    return await this.detachListingMedia_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async detachListingMedia_(
    input: ListingMediaDetachInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ storageKey: string | null }> {
    const lockedListing = await this.lockEditableListing(input, sharedContext);
    const prevState = String(lockedListing["state"]);

    const [media] = await this.listListingMedias(
      {
        id: input.mediaId,
        listing_id: input.listingId,
        vendor_id: input.vendorId,
      },
      undefined,
      sharedContext,
    );
    if (!media) throw listingMediaErrors.mediaNotFound();

    const savedVersion = parseApprovedListingSnapshot(
      lockedListing["approved_snapshot"],
    );
    const retainedByPublishedVersion = Boolean(
      savedVersion?.media.some((entry) => entry["id"] === media.id),
    );

    await this.softDeleteListingMedias([media.id], undefined, sharedContext);
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "vendor_member",
        action: "listing_media.deleted",
        tenant_id: input.vendorId,
        listing_id: input.listingId,
        payload: { media_id: media.id },
      },
      sharedContext,
    );
    if (prevState === "approved") {
      await this.updateCatalogListings(
        {
          id: input.listingId,
          state: "draft",
          submitted_at: null,
          approved_snapshot: lockedListing["approved_snapshot"] as Record<
            string,
            unknown
          >,
        },
        sharedContext,
      );
      await this.createAuditEvents(
        {
          actor_id: input.actorId,
          actor_type: "vendor_member",
          action: "vendor_listing_edited_from_approved",
          tenant_id: input.vendorId,
          listing_id: input.listingId,
          payload: {
            from_state: "approved",
            to_state: "draft",
            media_id: media.id,
            operation: "deleted",
          },
        },
        sharedContext,
      );
    }
    return {
      storageKey: retainedByPublishedVersion ? null : media.storage_key,
    };
  }

  @InjectManager()
  async reviewArtisanApplication(
    input: {
      applicationId: string;
      actorId: string;
      status: "under_review" | "approved" | "rejected";
      reviewerNotes: string | null;
      reviewedAt: Date;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ application: Record<string, unknown>; fromStatus: string }> {
    return await this.reviewArtisanApplication_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async reviewArtisanApplication_(
    input: {
      applicationId: string;
      actorId: string;
      status: "under_review" | "approved" | "rejected";
      reviewerNotes: string | null;
      reviewedAt: Date;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ application: Record<string, unknown>; fromStatus: string }> {
    const manager = sharedContext?.transactionManager;
    if (!manager) throw new Error("Розгляд заявки потребує транзакції.");
    const [current] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "artisan_application" WHERE "id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.applicationId],
    );
    if (!current) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Заявку не знайдено.");
    }
    if (
      current["privacy_deletion_requested_at"] ||
      current["privacy_anonymized_at"]
    ) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Обробку заявки зупинено через запит на видалення.",
      );
    }
    const fromStatus = String(current["status"] ?? "");
    if (fromStatus !== "pending" && fromStatus !== "under_review") {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Заявку вже розглянуто або її статус не дозволяє оновлення.",
      );
    }
    const [application] = await this.updateArtisanApplications(
      [
        {
          id: input.applicationId,
          status: input.status,
          reviewer_notes: input.reviewerNotes,
          reviewed_by: input.actorId,
          reviewed_at: input.reviewedAt,
        },
      ],
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "staff_user",
        action: "artisan_application_" + input.status,
        tenant_id: null,
        listing_id: null,
        payload: {
          application_id: input.applicationId,
          from_status: fromStatus,
          to_status: input.status,
        },
      },
      sharedContext,
    );
    return { application, fromStatus };
  }

  @InjectManager()
  async manageArtisanApplicationPrivacy(
    input: {
      applicationId: string;
      actorId: string;
      action: "record_request" | "anonymize";
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    application_id: string;
    requested_at: Date;
    anonymized_at: Date | null;
    already_done: boolean;
  }> {
    return await this.manageArtisanApplicationPrivacy_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async manageArtisanApplicationPrivacy_(
    input: {
      applicationId: string;
      actorId: string;
      action: "record_request" | "anonymize";
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    application_id: string;
    requested_at: Date;
    anonymized_at: Date | null;
    already_done: boolean;
  }> {
    const manager = sharedContext?.transactionManager;
    if (!manager)
      throw new Error("Зміна приватності заявки потребує транзакції.");
    const [application] = await manager.execute<Record<string, unknown>[]>(
      'SELECT * FROM "artisan_application" WHERE "id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.applicationId],
    );
    if (!application) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Заявку не знайдено.");
    }
    const existingRequest = application["privacy_deletion_requested_at"];
    const existingAnonymized = application["privacy_anonymized_at"];
    if (input.action === "record_request") {
      if (existingAnonymized) {
        throw new MedusaError(
          MedusaError.Types.CONFLICT,
          "Дані заявки вже знеособлено.",
        );
      }
      if (existingRequest) {
        return {
          application_id: input.applicationId,
          requested_at: new Date(String(existingRequest)),
          anonymized_at: null,
          already_done: true,
        };
      }
      const requestedAt = new Date();
      await manager.execute(
        'UPDATE "artisan_application" SET "privacy_deletion_requested_at" = ?, "updated_at" = now() WHERE "id" = ?',
        [requestedAt, input.applicationId],
      );
      await this.createAuditEvents(
        {
          actor_id: input.actorId,
          actor_type: "staff_user",
          action: "artisan_application.privacy_deletion_requested",
          tenant_id: null,
          listing_id: null,
          payload: { application_id: input.applicationId },
        },
        sharedContext,
      );
      return {
        application_id: input.applicationId,
        requested_at: requestedAt,
        anonymized_at: null,
        already_done: false,
      };
    }
    if (!existingRequest) {
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Спочатку зафіксуйте запит заявника.",
      );
    }
    if (existingAnonymized) {
      return {
        application_id: input.applicationId,
        requested_at: new Date(String(existingRequest)),
        anonymized_at: new Date(String(existingAnonymized)),
        already_done: true,
      };
    }
    const anonymizedAt = new Date();
    await manager.execute(
      `UPDATE "artisan_application"
       SET "name" = 'Знеособлено', "workshop_name" = 'Знеособлено',
           "category" = '', "description" = '', "email" = '', "phone" = '',
           "portfolio_url" = NULL, "reviewer_notes" = NULL,
           "privacy_anonymized_at" = ?, "updated_at" = now()
       WHERE "id" = ? AND "privacy_anonymized_at" IS NULL`,
      [anonymizedAt, input.applicationId],
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "staff_user",
        action: "artisan_application.privacy_anonymized",
        tenant_id: null,
        listing_id: null,
        payload: { application_id: input.applicationId },
      },
      sharedContext,
    );
    return {
      application_id: input.applicationId,
      requested_at: new Date(String(existingRequest)),
      anonymized_at: anonymizedAt,
      already_done: false,
    };
  }

  @InjectManager()
  async anonymizeExpiredArchivedInquiries(
    input: {
      actorId: string;
      actorType?: "staff_user" | "system";
      execute: boolean;
      now?: Date;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ eligibleCount: number; anonymizedCount: number; cutoff: Date }> {
    return await this.anonymizeExpiredArchivedInquiries_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async anonymizeExpiredArchivedInquiries_(
    input: {
      actorId: string;
      actorType?: "staff_user" | "system";
      execute: boolean;
      now?: Date;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ eligibleCount: number; anonymizedCount: number; cutoff: Date }> {
    const manager = sharedContext?.transactionManager;
    if (!manager) throw new Error("Retention звернень потребує транзакції.");
    const cutoff = new Date(input.now ?? new Date());
    const originalDay = cutoff.getUTCDate();
    cutoff.setUTCDate(1);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - 12);
    const lastDayOfTargetMonth = new Date(
      Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0),
    ).getUTCDate();
    cutoff.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth));
    const rows = await manager.execute<{ id: string }[]>(
      `SELECT "id" FROM "listing_inquiry"
       WHERE "status" = 'archived' AND "archived_at" < ?
         AND "retention_anonymized_at" IS NULL AND "deleted_at" IS NULL
       ORDER BY "archived_at" ASC LIMIT 500` +
        (input.execute ? " FOR UPDATE" : ""),
      [cutoff],
    );
    if (!input.execute || !rows.length) {
      return { eligibleCount: rows.length, anonymizedCount: 0, cutoff };
    }
    const anonymizedAt = input.now ?? new Date();
    for (const row of rows) {
      await manager.execute(
        `UPDATE "inquiry_message"
         SET "body" = '[Повідомлення знеособлено після строку зберігання]',
             "updated_at" = now()
         WHERE "inquiry_id" = ?`,
        [row.id],
      );
      await manager.execute(
        `UPDATE "listing_inquiry"
         SET "customer_id" = NULL, "buyer_name" = 'Знеособлено',
             "buyer_contact_value" = '', "quote_variant_index" = NULL,
             "quote_label" = NULL, "quote_price_uah" = NULL,
             "buyer_token_hash" = ?, "buyer_token_expires_at" = ?,
             "retention_anonymized_at" = ?, "updated_at" = now()
         WHERE "id" = ? AND "status" = 'archived'
           AND "retention_anonymized_at" IS NULL`,
        [
          "retained-anonymized-" + randomUUID(),
          new Date(0),
          anonymizedAt,
          row.id,
        ],
      );
    }
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: input.actorType ?? "staff_user",
        action: "inquiry_retention_anonymized",
        tenant_id: null,
        listing_id: null,
        payload: { count: rows.length, retention_months: 12 },
      },
      sharedContext,
    );
    return { eligibleCount: rows.length, anonymizedCount: rows.length, cutoff };
  }

  protected inquiryManager(
    sharedContext?: Context<EntityManager>,
  ): EntityManager {
    const manager = sharedContext?.transactionManager ?? sharedContext?.manager;
    if (!manager) {
      throw new Error("Звернення потребує менеджера БД.");
    }
    return manager;
  }

  protected async flushInquiryManager(
    sharedContext?: Context<EntityManager>,
  ): Promise<void> {
    const manager = sharedContext?.transactionManager ?? sharedContext?.manager;
    await manager?.flush?.();
  }

  protected isInquiryTokenExpired(
    row: Record<string, unknown>,
    now: Date = new Date(),
  ): boolean {
    const raw = row["buyer_token_expires_at"];
    const expires =
      raw instanceof Date ? raw.getTime() : new Date(String(raw)).getTime();
    return !Number.isFinite(expires) || expires <= now.getTime();
  }

  protected async fetchInquiryByTokenHash(
    manager: EntityManager,
    tokenHash: string,
    lock: boolean,
  ): Promise<Record<string, unknown> | null> {
    const [row] = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "listing_inquiry"
       WHERE "buyer_token_hash" = ? AND "deleted_at" IS NULL
       ${lock ? "FOR UPDATE" : ""}`,
      [tokenHash],
    );
    return row ?? null;
  }

  protected async fetchInquiryByCustomerId(
    manager: EntityManager,
    inquiryId: string,
    customerId: string,
    lock: boolean,
  ): Promise<Record<string, unknown> | null> {
    const [row] = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "listing_inquiry"
       WHERE "id" = ? AND "customer_id" = ? AND "deleted_at" IS NULL
       ${lock ? "FOR UPDATE" : ""}`,
      [inquiryId, customerId],
    );
    return row ?? null;
  }

  protected async assertInquiryMessageCaps(
    manager: EntityManager,
    inquiryId: string,
    sender: "buyer" | "vendor",
  ): Promise<void> {
    const now = Date.now();
    const checks: [number, number][] = [
      [INQUIRY_MESSAGE_HOURLY_CAP, now - 60 * 60 * 1000],
      [INQUIRY_MESSAGE_DAILY_CAP, now - 24 * 60 * 60 * 1000],
    ];
    for (const [cap, since] of checks) {
      const [row] = await manager.execute<{ count: number | string }[]>(
        `SELECT COUNT(*)::int AS "count" FROM "inquiry_message"
         WHERE "inquiry_id" = ? AND "sender" = ? AND "deleted_at" IS NULL
           AND "created_at" >= ?`,
        [inquiryId, sender, new Date(since)],
      );
      if (Number(row?.count ?? 0) >= cap) {
        throw new InquiryChatError(
          429,
          "rate_limited",
          "Забагато повідомлень. Спробуйте пізніше.",
        );
      }
    }
  }

  /**
   * A dialogue outlives its listing: once the artisan deletes the listing, both
   * sides still need the artisan's name. Buyer responses project approved fields
   * separately. Service reviews use the default, which hides deleted rows.
   */
  protected async fetchInquiryListingInfo(
    manager: EntityManager,
    listingId: unknown,
    options: { includeDeleted?: boolean } = {},
  ): Promise<Record<string, unknown> | null> {
    if (typeof listingId !== "string" || listingId === "") return null;
    const [row] = await manager.execute<Record<string, unknown>[]>(
      `SELECT listing."title" AS "listing_title",
              listing."listing_type" AS "listing_type",
              listing."state" AS "listing_state",
              listing."approved_snapshot" AS "listing_approved_snapshot",
              listing."deleted_at" AS "listing_deleted_at",
              vendor."name" AS "vendor_name"
       FROM "catalog_listing" AS listing
       LEFT JOIN "vendor" AS vendor ON vendor."id" = listing."vendor_id"
       WHERE listing."id" = ?${
         options.includeDeleted ? "" : ' AND listing."deleted_at" IS NULL'
       }
       LIMIT 1`,
      [listingId],
    );
    return row ?? null;
  }

  protected async fetchInquiryMessages(
    manager: EntityManager,
    inquiryId: unknown,
    options: { since?: Date | string | null; limit?: number | null } = {},
  ): Promise<Record<string, unknown>[]> {
    const params: unknown[] = [inquiryId];
    let sinceSql = "";
    if (options.since) {
      sinceSql = ' AND "created_at" > ?';
      params.push(
        options.since instanceof Date
          ? options.since
          : new Date(String(options.since)),
      );
    }
    let limitSql = "";
    if (typeof options.limit === "number" && Number.isFinite(options.limit)) {
      limitSql = " LIMIT ?";
      params.push(Math.max(1, Math.min(50, Math.trunc(options.limit))));
    }
    return await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "inquiry_message"
       WHERE "inquiry_id" = ? AND "deleted_at" IS NULL${sinceSql}
       ORDER BY "created_at" ASC${limitSql}`,
      params,
    );
  }

  protected async fetchInquiryMessageById(
    manager: EntityManager,
    messageId: unknown,
  ): Promise<Record<string, unknown> | null> {
    if (typeof messageId !== "string" || messageId === "") return null;
    const [row] = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "inquiry_message"
       WHERE "id" = ? AND "deleted_at" IS NULL
       LIMIT 1`,
      [messageId],
    );
    return row ?? null;
  }

  protected async serializeCreatedInquiryMessage(
    manager: EntityManager,
    message: Record<string, unknown>,
  ) {
    // MedusaService create returns do not carry DB-generated timestamps
    // (created_at arrives null on the returned object), which breaks strict
    // downstream message schemas. Reload the persisted row after flush so
    // the serialized message matches DB state; fall back to the create
    // return if the reload somehow misses.
    const persisted = await this.fetchInquiryMessageById(
      manager,
      message["id"],
    );
    return serializeInquiryMessage(persisted ?? message);
  }

  protected vendorInquirySummaryFromMessages(
    row: Record<string, unknown>,
    listingInfo: Record<string, unknown> | null,
    messages: Record<string, unknown>[],
  ): Record<string, unknown> {
    const vendorLastRead = row["vendor_last_read_at"];
    const vendorLastReadTime =
      vendorLastRead instanceof Date
        ? vendorLastRead.getTime()
        : vendorLastRead
          ? new Date(String(vendorLastRead)).getTime()
          : null;
    const unreadCount = messages.filter((message) => {
      if (message["sender"] !== "buyer") return false;
      if (vendorLastReadTime === null || !Number.isFinite(vendorLastReadTime)) {
        return true;
      }
      const created = message["created_at"];
      const createdTime =
        created instanceof Date
          ? created.getTime()
          : new Date(String(created)).getTime();
      return createdTime > vendorLastReadTime;
    }).length;
    const latest = messages[messages.length - 1];
    const latestBody =
      typeof latest?.["body"] === "string" ? latest["body"] : null;
    const listingTitle =
      (typeof listingInfo?.["listing_title"] === "string"
        ? listingInfo["listing_title"]
        : null) ??
      (typeof row["listing_title"] === "string" ? row["listing_title"] : null);
    return toVendorInquirySummary(
      row,
      listingTitle,
      latestBody ? latestBody.slice(0, 120) : null,
      unreadCount,
    );
  }

  @InjectManager()
  async createPersistedListingInquiry(
    input: CreatePersistedListingInquiryInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<CreatePersistedListingInquiryResult> {
    return await this.createPersistedListingInquiry_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async createPersistedListingInquiry_(
    input: CreatePersistedListingInquiryInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<CreatePersistedListingInquiryResult> {
    const manager = this.inquiryManager(sharedContext);
    void manager;
    const raw = input as unknown as Record<string, unknown>;
    const listingId = String(raw["listingId"] ?? raw["listing_id"] ?? "");
    const vendorId = String(raw["vendorId"] ?? raw["vendor_id"] ?? "");
    const rawCustomerId = raw["customerId"] ?? raw["customer_id"] ?? null;
    const customerId =
      typeof rawCustomerId === "string" && rawCustomerId.length > 0
        ? rawCustomerId
        : null;
    const buyerName = String(raw["buyerName"] ?? raw["buyer_name"] ?? "");
    const buyerContactChannel = String(
      raw["buyerContactChannel"] ?? raw["buyer_contact_channel"] ?? "email",
    );
    const buyerContactValue = String(
      raw["buyerContactValue"] ?? raw["buyer_contact_value"] ?? "",
    );
    const body = sanitizeInquiryMessageBody(
      String(raw["message"] ?? raw["body"] ?? ""),
    );
    const now = new Date();
    const rawToken = generateBuyerThreadToken();
    const inquiry = (await this.createListingInquiries(
      {
        listing_id: listingId,
        vendor_id: vendorId,
        customer_id: customerId,
        buyer_name: buyerName,
        buyer_contact_channel: buyerContactChannel as
          "email" | "phone" | "telegram" | "viber" | "whatsapp" | "messenger",
        buyer_contact_value: buyerContactValue,
        quote_variant_index: (raw["quoteVariantIndex"] ??
          raw["quote_variant_index"] ??
          null) as number | null,
        quote_label: (raw["quoteLabel"] ?? raw["quote_label"] ?? null) as
          string | null,
        quote_price_uah: (raw["quotePriceUah"] ??
          raw["quote_price_uah"] ??
          null) as number | null,
        buyer_token_hash: hashBuyerThreadToken(rawToken),
        buyer_token_expires_at: new Date(
          now.getTime() + INQUIRY_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
        ),
        status: "new",
        completed_at: null,
        last_message_at: now,
        vendor_last_read_at: null,
        buyer_last_read_at: now,
      },
      sharedContext,
    )) as unknown as Record<string, unknown>;
    const firstMessage = (await this.createInquiryMessages(
      {
        inquiry_id: String(inquiry["id"]),
        sender: "buyer",
        body,
      },
      sharedContext,
    )) as unknown as Record<string, unknown>;
    await this.createAuditEvents(
      {
        actor_id: customerId ?? "public",
        actor_type: customerId ? "customer" : "public_visitor",
        action: "listing_inquiry.sent",
        tenant_id: vendorId,
        listing_id: listingId,
        payload: {},
      },
      sharedContext,
    );
    await this.flushInquiryManager(sharedContext);
    return { inquiry, firstMessage, rawToken };
  }

  @InjectManager()
  async listVendorInquiries(
    input: ListVendorInquiriesInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>[]> {
    const manager = this.inquiryManager(sharedContext);
    const params: unknown[] = [input.vendorId];
    let listingSql = "";
    if (input.listingId) {
      listingSql = ' AND inquiry."listing_id" = ?';
      params.push(input.listingId);
    }
    let statusSql = "";
    if (input.status) {
      statusSql = ' AND inquiry."status" = ?';
      params.push(input.status);
    }
    const rows = await manager.execute<Record<string, unknown>[]>(
      `SELECT inquiry.*,
              listing."title" AS "listing_title",
              (
                SELECT message."body" FROM "inquiry_message" AS message
                WHERE message."inquiry_id" = inquiry."id"
                  AND message."deleted_at" IS NULL
                ORDER BY message."created_at" DESC
                LIMIT 1
              ) AS "latest_message_body",
              (
                SELECT COUNT(*)::int FROM "inquiry_message" AS message
                WHERE message."inquiry_id" = inquiry."id"
                  AND message."sender" = 'buyer'
                  AND message."deleted_at" IS NULL
                  AND (
                    inquiry."vendor_last_read_at" IS NULL
                    OR message."created_at" > inquiry."vendor_last_read_at"
                  )
              ) AS "unread_count"
       FROM "listing_inquiry" AS inquiry
       LEFT JOIN "catalog_listing" AS listing
         ON listing."id" = inquiry."listing_id"
       WHERE inquiry."vendor_id" = ?${listingSql}${statusSql}
         AND inquiry."deleted_at" IS NULL
       ORDER BY inquiry."last_message_at" DESC`,
      params,
    );
    return rows.map((row) =>
      toVendorInquirySummary(
        row,
        typeof row["listing_title"] === "string" ? row["listing_title"] : null,
        typeof row["latest_message_body"] === "string"
          ? row["latest_message_body"].slice(0, 120)
          : typeof row["latest_message_preview"] === "string"
            ? row["latest_message_preview"].slice(0, 120)
            : null,
        Number(row["unread_count"] ?? 0),
      ),
    );
  }

  @InjectManager()
  async getVendorInquiryThread(
    input: VendorInquiryThreadInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    return await this.getVendorInquiryThread_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async getVendorInquiryThread_(
    input: VendorInquiryThreadInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    const manager = this.inquiryManager(sharedContext);
    const [row] = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "listing_inquiry"
       WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE`,
      [input.inquiryId, input.vendorId],
    );
    if (!row) throw inquiryNotFoundError();
    const now = new Date();
    await this.updateListingInquiries(
      { id: String(row["id"]), vendor_last_read_at: now },
      sharedContext,
    );
    await this.flushInquiryManager(sharedContext);
    const messages = await this.fetchInquiryMessages(manager, row["id"]);
    const listingInfo = await this.fetchInquiryListingInfo(
      manager,
      row["listing_id"],
      { includeDeleted: true },
    );
    return toVendorInquiryThread(
      { ...row, vendor_last_read_at: now },
      listingInfo,
      messages,
    );
  }

  @InjectManager()
  async postVendorInquiryMessage(
    input: PostVendorInquiryMessageInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<PostInquiryMessageResult> {
    return await this.postVendorInquiryMessage_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async postVendorInquiryMessage_(
    input: PostVendorInquiryMessageInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<PostInquiryMessageResult> {
    const manager = this.inquiryManager(sharedContext);
    const [row] = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "listing_inquiry"
       WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE`,
      [input.inquiryId, input.vendorId],
    );
    if (!row) throw inquiryNotFoundError();
    if (row["status"] === "archived") {
      throw new InquiryChatError(409, "inquiry_closed", "Звернення закрито.");
    }
    const body = sanitizeInquiryMessageBody(input.body);
    if (!body) {
      throw new InquiryChatError(
        422,
        "invalid_message",
        "Повідомлення не може бути порожнім.",
      );
    }
    await this.assertInquiryMessageCaps(manager, String(row["id"]), "vendor");
    const message = (await this.createInquiryMessages(
      { inquiry_id: String(row["id"]), sender: "vendor", body },
      sharedContext,
    )) as unknown as Record<string, unknown>;
    const now = new Date();
    const status: InquiryStatus =
      row["status"] === "new"
        ? "in_progress"
        : (row["status"] as InquiryStatus);
    await this.updateListingInquiries(
      {
        id: String(row["id"]),
        status,
        last_message_at: now,
        vendor_last_read_at: now,
      },
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "vendor_member",
        action: "inquiry.vendor_reply",
        tenant_id: input.vendorId,
        listing_id: (row["listing_id"] as string) ?? null,
        payload: { inquiry_id: String(row["id"]), message_id: message["id"] },
      },
      sharedContext,
    );
    await this.flushInquiryManager(sharedContext);
    return {
      message: await this.serializeCreatedInquiryMessage(manager, message),
      inquiry: {
        ...row,
        status,
        last_message_at: now,
        vendor_last_read_at: now,
      },
      status,
      thread_status: status,
    };
  }

  @InjectManager()
  async updateVendorInquiryStatus(
    input: UpdateVendorInquiryStatusInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<UpdateVendorInquiryStatusResult> {
    return await this.updateVendorInquiryStatus_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async updateVendorInquiryStatus_(
    input: UpdateVendorInquiryStatusInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<UpdateVendorInquiryStatusResult> {
    const manager = this.inquiryManager(sharedContext);
    const [row] = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "listing_inquiry"
       WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE`,
      [input.inquiryId, input.vendorId],
    );
    if (!row) throw inquiryNotFoundError();
    const from = String(row["status"]) as InquiryStatus;
    const to = input.status;
    if (!canTransitionInquiryStatus(from, to)) {
      throw new InquiryChatError(
        409,
        "invalid_status_transition",
        "Неможливо змінити статус звернення.",
      );
    }
    const listingInfo = await this.fetchInquiryListingInfo(
      manager,
      row["listing_id"],
      { includeDeleted: true },
    );
    if (from === to) {
      const messages = await this.fetchInquiryMessages(manager, row["id"]);
      return {
        inquiry: this.vendorInquirySummaryFromMessages(
          row,
          listingInfo,
          messages,
        ),
      };
    }
    const existingCompletedAt = row["completed_at"]
      ? row["completed_at"] instanceof Date
        ? row["completed_at"]
        : new Date(String(row["completed_at"]))
      : null;
    const completedAt =
      to === "completed"
        ? (existingCompletedAt ?? new Date())
        : existingCompletedAt;
    const archivedAt = to === "archived" ? new Date() : null;
    await this.updateListingInquiries(
      {
        id: String(row["id"]),
        status: to,
        completed_at: completedAt,
        archived_at: archivedAt,
      },
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "vendor_member",
        action: "inquiry.status_changed",
        tenant_id: input.vendorId,
        listing_id: (row["listing_id"] as string) ?? null,
        payload: { inquiry_id: String(row["id"]), from, to },
      },
      sharedContext,
    );
    await this.flushInquiryManager(sharedContext);
    const messages = await this.fetchInquiryMessages(manager, row["id"]);
    const isCompletedTransition =
      to === "completed" && (from === "new" || from === "in_progress");
    return {
      inquiry: this.vendorInquirySummaryFromMessages(
        {
          ...row,
          status: to,
          completed_at: completedAt,
          archived_at: archivedAt,
        },
        listingInfo,
        messages,
      ),
      completed_transition: isCompletedTransition
        ? {
            from_status: from,
            buyer_contact_channel:
              typeof row["buyer_contact_channel"] === "string"
                ? row["buyer_contact_channel"]
                : null,
            buyer_contact_value:
              typeof row["buyer_contact_value"] === "string"
                ? row["buyer_contact_value"]
                : null,
            listing_title:
              buyerInquiryListingInfo(listingInfo)?.listing_title ?? null,
          }
        : null,
    };
  }

  @InjectManager()
  async resolveBuyerInquiryByToken(
    rawToken: string,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    const manager = this.inquiryManager(sharedContext);
    const row = await this.fetchInquiryByTokenHash(
      manager,
      hashBuyerThreadToken(rawToken),
      false,
    );
    if (!row || this.isInquiryTokenExpired(row)) {
      throw inquiryNotFoundError();
    }
    return row;
  }

  @InjectManager()
  async getBuyerInquiryThread(
    input: GetBuyerInquiryThreadInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    return await this.getBuyerInquiryThread_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async getBuyerInquiryThread_(
    input: GetBuyerInquiryThreadInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    const manager = this.inquiryManager(sharedContext);
    const row = await this.fetchInquiryByTokenHash(
      manager,
      hashBuyerThreadToken(input.rawToken),
      true,
    );
    if (!row || this.isInquiryTokenExpired(row)) {
      throw inquiryNotFoundError();
    }
    const now = new Date();
    await this.updateListingInquiries(
      { id: String(row["id"]), buyer_last_read_at: now },
      sharedContext,
    );
    await this.flushInquiryManager(sharedContext);
    const limit =
      typeof input.limit === "number" && Number.isFinite(input.limit)
        ? Math.max(1, Math.min(50, Math.trunc(input.limit)))
        : null;
    const messages = await this.fetchInquiryMessages(manager, row["id"], {
      since: input.since ?? null,
      limit,
    });
    const listingInfo = await this.fetchInquiryListingInfo(
      manager,
      row["listing_id"],
      { includeDeleted: true },
    );
    const thread = toBuyerInquiryThread(
      { ...row, buyer_last_read_at: now },
      buyerInquiryListingInfo(listingInfo),
      messages,
    );
    if (isServiceReviewsEnabled()) {
      thread["review_state"] = await this.getServiceReviewStateForInquiryRow(
        manager,
        row,
      );
    }
    return thread;
  }

  @InjectManager()
  async postBuyerInquiryMessage(
    input: PostBuyerInquiryMessageInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<PostInquiryMessageResult> {
    return await this.postBuyerInquiryMessage_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async postBuyerInquiryMessage_(
    input: PostBuyerInquiryMessageInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<PostInquiryMessageResult> {
    const manager = this.inquiryManager(sharedContext);
    const row = await this.fetchInquiryByTokenHash(
      manager,
      hashBuyerThreadToken(input.rawToken),
      true,
    );
    if (!row || this.isInquiryTokenExpired(row)) {
      throw inquiryNotFoundError();
    }
    return await this.postBuyerMessageToResolvedInquiry_(
      sharedContext,
      row,
      input.body,
      { actor_id: "public", actor_type: "public_visitor" },
    );
  }

  /**
   * Shared buyer-post core for an already-resolved (and locked) inquiry row:
   * archived guard, sanitize/empty check, per-thread caps, message insert,
   * read stamps, and the audit event live here exactly once so the raw-token
   * path and the authenticated-customer path cannot drift apart. Callers
   * resolve ownership first — by token hash or by customer_id — and pass
   * their own audit actor; everything downstream of resolution is identical.
   */
  protected async postBuyerMessageToResolvedInquiry_(
    sharedContext: Context<EntityManager> | undefined,
    row: Record<string, unknown>,
    rawBody: string,
    auditActor: { actor_id: string; actor_type: string },
  ): Promise<PostInquiryMessageResult> {
    const manager = this.inquiryManager(sharedContext);
    if (row["status"] === "archived") {
      throw new InquiryChatError(409, "inquiry_closed", "Звернення закрито.");
    }
    const body = sanitizeInquiryMessageBody(rawBody);
    if (!body) {
      throw new InquiryChatError(
        422,
        "invalid_message",
        "Повідомлення не може бути порожнім.",
      );
    }
    await this.assertInquiryMessageCaps(manager, String(row["id"]), "buyer");
    const message = (await this.createInquiryMessages(
      { inquiry_id: String(row["id"]), sender: "buyer", body },
      sharedContext,
    )) as unknown as Record<string, unknown>;
    const now = new Date();
    await this.updateListingInquiries(
      {
        id: String(row["id"]),
        last_message_at: now,
        buyer_last_read_at: now,
      },
      sharedContext,
    );
    await this.createAuditEvents(
      {
        actor_id: auditActor.actor_id,
        actor_type: auditActor.actor_type,
        action: "inquiry_message.sent",
        tenant_id: (row["vendor_id"] as string) ?? null,
        listing_id: (row["listing_id"] as string) ?? null,
        payload: { inquiry_id: String(row["id"]), message_id: message["id"] },
      },
      sharedContext,
    );
    await this.flushInquiryManager(sharedContext);
    const status = String(row["status"]);
    return {
      message: await this.serializeCreatedInquiryMessage(manager, message),
      inquiry: { ...row, last_message_at: now, buyer_last_read_at: now },
      status,
      thread_status: status,
    };
  }

  @InjectManager()
  async listCustomerInquiries(
    input: ListCustomerInquiriesInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<ListCustomerInquiriesResult> {
    const manager = this.inquiryManager(sharedContext);
    const limit =
      typeof input.limit === "number" && Number.isFinite(input.limit)
        ? Math.max(1, Math.min(50, Math.trunc(input.limit)))
        : 20;
    const params: unknown[] = [input.customerId];
    let cursorSql = "";
    if (input.cursor) {
      const cursor = decodeBuyerInquiryCursor(input.cursor);
      if (!cursor) {
        throw new InquiryChatError(
          422,
          "invalid_cursor",
          "Некоректний курсор пагінації.",
        );
      }
      cursorSql =
        ' AND (inquiry."last_message_at" < ? OR (inquiry."last_message_at" = ? AND inquiry."id" < ?))';
      params.push(
        new Date(cursor.last_message_at),
        new Date(cursor.last_message_at),
        cursor.id,
      );
    }
    params.push(limit + 1);
    const rows = await manager.execute<Record<string, unknown>[]>(
      `SELECT inquiry.*,
              listing."title" AS "listing_title",
              listing."listing_type" AS "listing_type",
              listing."state" AS "listing_state",
              listing."approved_snapshot" AS "listing_approved_snapshot",
              listing."deleted_at" AS "listing_deleted_at",
              vendor."name" AS "vendor_name",
              (
                SELECT message."body" FROM "inquiry_message" AS message
                WHERE message."inquiry_id" = inquiry."id"
                  AND message."deleted_at" IS NULL
                ORDER BY message."created_at" DESC
                LIMIT 1
              ) AS "latest_message_body",
              (
                SELECT COUNT(*)::int FROM "inquiry_message" AS message
                WHERE message."inquiry_id" = inquiry."id"
                  AND message."sender" = 'vendor'
                  AND message."deleted_at" IS NULL
                  AND (
                    inquiry."buyer_last_read_at" IS NULL
                    OR message."created_at" > inquiry."buyer_last_read_at"
                  )
              ) AS "unread_count"
       FROM "listing_inquiry" AS inquiry
       LEFT JOIN "catalog_listing" AS listing
         ON listing."id" = inquiry."listing_id"
       LEFT JOIN "vendor" AS vendor
         ON vendor."id" = inquiry."vendor_id"
       WHERE inquiry."customer_id" = ?${cursorSql}
         AND inquiry."deleted_at" IS NULL
       ORDER BY inquiry."last_message_at" DESC, inquiry."id" DESC
       LIMIT ?`,
      params,
    );
    const page = rows.slice(0, limit);
    const nextRow = rows[limit];
    let nextCursor: string | null = null;
    if (nextRow) {
      const last = page[page.length - 1];
      const lastAt = last?.["last_message_at"];
      const lastTime =
        lastAt instanceof Date
          ? lastAt.getTime()
          : new Date(String(lastAt)).getTime();
      if (last && typeof last["id"] === "string" && Number.isFinite(lastTime)) {
        nextCursor = encodeBuyerInquiryCursor({
          last_message_at: new Date(lastTime).toISOString(),
          id: last["id"],
        });
      }
    }
    return {
      inquiries: page.map((row) =>
        toBuyerInquirySummary(
          row,
          buyerInquiryListingInfo(row)?.listing_title ?? null,
          typeof row["vendor_name"] === "string" ? row["vendor_name"] : null,
          typeof row["latest_message_body"] === "string"
            ? row["latest_message_body"].slice(0, 120)
            : null,
          Number(row["unread_count"] ?? 0),
        ),
      ),
      next_cursor: nextCursor,
    };
  }

  @InjectManager()
  async getCustomerInquiryThread(
    input: CustomerInquiryThreadInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    return await this.getCustomerInquiryThread_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async getCustomerInquiryThread_(
    input: CustomerInquiryThreadInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    const manager = this.inquiryManager(sharedContext);
    const row = await this.fetchInquiryByCustomerId(
      manager,
      input.inquiryId,
      input.customerId,
      true,
    );
    if (!row) throw inquiryNotFoundError();
    const now = new Date();
    await this.updateListingInquiries(
      { id: String(row["id"]), buyer_last_read_at: now },
      sharedContext,
    );
    await this.flushInquiryManager(sharedContext);
    const limit =
      typeof input.limit === "number" && Number.isFinite(input.limit)
        ? Math.max(1, Math.min(50, Math.trunc(input.limit)))
        : null;
    const messages = await this.fetchInquiryMessages(manager, row["id"], {
      since: input.since ?? null,
      limit,
    });
    const listingInfo = await this.fetchInquiryListingInfo(
      manager,
      row["listing_id"],
      { includeDeleted: true },
    );
    const thread = toBuyerInquiryThread(
      { ...row, buyer_last_read_at: now },
      buyerInquiryListingInfo(listingInfo),
      messages,
    );
    if (isServiceReviewsEnabled()) {
      thread["review_state"] = await this.getServiceReviewStateForInquiryRow(
        manager,
        row,
      );
    }
    return thread;
  }

  @InjectManager()
  async postCustomerInquiryMessage(
    input: PostCustomerInquiryMessageInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<PostInquiryMessageResult> {
    return await this.postCustomerInquiryMessage_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async postCustomerInquiryMessage_(
    input: PostCustomerInquiryMessageInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<PostInquiryMessageResult> {
    const manager = this.inquiryManager(sharedContext);
    const row = await this.fetchInquiryByCustomerId(
      manager,
      input.inquiryId,
      input.customerId,
      true,
    );
    if (!row) throw inquiryNotFoundError();
    return await this.postBuyerMessageToResolvedInquiry_(
      sharedContext,
      row,
      input.body,
      { actor_id: input.customerId, actor_type: "customer" },
    );
  }

  protected isServiceReviewUniqueViolation(error: unknown): boolean {
    if (
      isUniqueConstraintViolation(error, [
        "UQ_listing_review_active_inquiry_id",
      ])
    ) {
      return true;
    }
    let current: unknown = error;
    const seen = new Set<unknown>();
    while (current && typeof current === "object" && !seen.has(current)) {
      seen.add(current);
      const candidate = current as {
        code?: unknown;
        cause?: unknown;
        original?: unknown;
      };
      if (candidate.code === "23505") return true;
      current = candidate.cause ?? candidate.original;
    }
    return false;
  }

  protected serviceReviewWindowClosed(
    completedAt: unknown,
    now: Date = new Date(),
  ): boolean {
    if (!completedAt) return true;
    const time =
      completedAt instanceof Date
        ? completedAt.getTime()
        : new Date(String(completedAt)).getTime();
    if (!Number.isFinite(time)) return true;
    return (
      now.getTime() - time > SERVICE_REVIEW_WINDOW_DAYS * 24 * 60 * 60 * 1000
    );
  }

  protected async computeServiceReviewState(
    manager: EntityManager,
    row: Record<string, unknown>,
  ): Promise<BuyerInquiryReviewState> {
    if (!isServiceReviewsEnabled()) {
      return {
        enabled: false,
        eligible: false,
        reason: "disabled",
        existing_review: null,
      };
    }
    const existingRows = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "listing_review"
       WHERE "inquiry_id" = ? AND "deleted_at" IS NULL
       ORDER BY "created_at" DESC LIMIT 1`,
      [String(row["id"])],
    );
    const existing = existingRows[0] ?? null;
    const existing_review = existing ? toBuyerOwnReview(existing) : null;
    if (row["status"] !== "completed") {
      return {
        enabled: true,
        eligible: false,
        reason: "not_completed",
        existing_review,
      };
    }
    const listingInfo = await this.fetchInquiryListingInfo(
      manager,
      row["listing_id"],
    );
    if (!listingInfo || listingInfo["listing_type"] !== "service") {
      return {
        enabled: true,
        eligible: false,
        reason: "not_service",
        existing_review,
      };
    }
    if (existing) {
      return {
        enabled: true,
        eligible: false,
        reason: "already_submitted",
        existing_review,
      };
    }
    if (this.serviceReviewWindowClosed(row["completed_at"])) {
      return {
        enabled: true,
        eligible: false,
        reason: "window_closed",
        existing_review,
      };
    }
    return { enabled: true, eligible: true, reason: "ok", existing_review };
  }

  @InjectManager()
  async getBuyerInquiryReviewState(
    inquiryId: string,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<BuyerInquiryReviewState> {
    const manager = this.inquiryManager(sharedContext);
    if (!isServiceReviewsEnabled()) {
      return {
        enabled: false,
        eligible: false,
        reason: "disabled",
        existing_review: null,
      };
    }
    const [row] = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "listing_inquiry"
       WHERE "id" = ? AND "deleted_at" IS NULL LIMIT 1`,
      [inquiryId],
    );
    if (!row) throw inquiryNotFoundError();
    return await this.computeServiceReviewState(manager, row);
  }

  /** State by inquiry row already resolved (used inside the buyer thread). */
  protected async getServiceReviewStateForInquiryRow(
    manager: EntityManager,
    row: Record<string, unknown>,
  ): Promise<BuyerInquiryReviewState> {
    if (!isServiceReviewsEnabled()) {
      return {
        enabled: false,
        eligible: false,
        reason: "disabled",
        existing_review: null,
      };
    }
    return await this.computeServiceReviewState(manager, row);
  }

  @InjectManager()
  async submitServiceReview(
    input: SubmitServiceReviewInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ review: Record<string, unknown> }> {
    return await this.submitServiceReview_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async submitServiceReview_(
    input: SubmitServiceReviewInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ review: Record<string, unknown> }> {
    if (!isServiceReviewsEnabled()) {
      throw new ServiceReviewError(
        503,
        "service_reviews_disabled",
        "Відгуки про послуги тимчасово недоступні.",
      );
    }
    const manager = this.inquiryManager(sharedContext);
    const row = await this.fetchInquiryByTokenHash(
      manager,
      hashBuyerThreadToken(input.rawToken),
      true,
    );
    if (!row || this.isInquiryTokenExpired(row)) {
      throw inquiryNotFoundError();
    }
    if (row["status"] !== "completed") {
      throw new ServiceReviewError(
        409,
        "inquiry_not_completed",
        "Відгук можна залишити лише після завершення звернення.",
      );
    }
    const listingInfo = await this.fetchInquiryListingInfo(
      manager,
      row["listing_id"],
    );
    if (!listingInfo || listingInfo["listing_type"] !== "service") {
      throw new ServiceReviewError(
        409,
        "service_only",
        "Відгуки доступні лише для послуг.",
      );
    }
    if (this.serviceReviewWindowClosed(row["completed_at"])) {
      throw new ServiceReviewError(
        409,
        "review_window_closed",
        "Вікно для відгуку завершено.",
      );
    }
    if (
      row["buyer_contact_channel"] === "email" &&
      typeof row["buyer_contact_value"] === "string" &&
      Array.isArray(input.vendorMemberEmails)
    ) {
      const buyerEmail = row["buyer_contact_value"].trim().toLowerCase();
      const memberEmails = input.vendorMemberEmails
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim().toLowerCase());
      if (buyerEmail && memberEmails.includes(buyerEmail)) {
        throw new ServiceReviewError(
          409,
          "self_review_forbidden",
          "Не можна залишати відгук про власну послугу.",
        );
      }
    }
    const existingRows = await manager.execute<Record<string, unknown>[]>(
      `SELECT "id" FROM "listing_review"
       WHERE "inquiry_id" = ? AND "deleted_at" IS NULL LIMIT 1`,
      [String(row["id"])],
    );
    if (existingRows.length > 0) {
      throw new ServiceReviewError(
        409,
        "review_exists",
        "Відгук для цього звернення вже надіслано.",
      );
    }
    const body = sanitizeInquiryMessageBody(input.body);
    const flags = prefillServiceReviewComplianceReasons(body);
    const displayNameRaw =
      input.displayName != null
        ? sanitizeInquiryMessageBody(String(input.displayName))
        : "";
    const author_display_name =
      displayNameRaw ||
      (typeof row["buyer_name"] === "string" && row["buyer_name"].trim()
        ? String(row["buyer_name"]).trim().slice(0, 80)
        : "Покупець");
    let created: Record<string, unknown>;
    try {
      created = (await this.createListingReviews(
        {
          listing_id: String(row["listing_id"]),
          vendor_id: String(row["vendor_id"] ?? ""),
          inquiry_id: String(row["id"]),
          rating: input.rating,
          body,
          author_display_name,
          moderation_status: "pending",
          moderation_reason: flags.length > 0 ? flags.join("; ") : null,
          compliance_flags:
            flags.length > 0
              ? (flags as unknown as Record<string, unknown>)
              : null,
          published_at: null,
          moderated_by: null,
          moderated_at: null,
        },
        sharedContext,
      )) as unknown as Record<string, unknown>;
    } catch (error) {
      if (this.isServiceReviewUniqueViolation(error)) {
        throw new ServiceReviewError(
          409,
          "review_exists",
          "Відгук для цього звернення вже надіслано.",
        );
      }
      throw error;
    }
    await this.createAuditEvents(
      {
        actor_id: "public",
        actor_type: "public_visitor",
        action: "service_review.submitted",
        tenant_id: (row["vendor_id"] as string) ?? null,
        listing_id: (row["listing_id"] as string) ?? null,
        payload: {
          review_id: created["id"] ?? null,
          listing_id: String(row["listing_id"]),
          rating: input.rating,
          flagged: flags.length > 0,
        },
      },
      sharedContext,
    );
    await this.flushInquiryManager(sharedContext);
    return { review: toBuyerOwnReview(created) as Record<string, unknown> };
  }

  @InjectManager()
  async listPublicListingReviews(
    input: ListPublicListingReviewsInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{
    reviews: Record<string, unknown>[];
    rating_summary: RatingSummary | null;
  }> {
    const manager = this.inquiryManager(sharedContext);
    const limit =
      typeof input.limit === "number" && Number.isFinite(input.limit)
        ? Math.max(1, Math.min(100, Math.trunc(input.limit)))
        : 20;
    const rows = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "listing_review"
       WHERE "listing_id" = ? AND "moderation_status" = 'approved'
         AND "deleted_at" IS NULL
       ORDER BY "published_at" DESC LIMIT ?`,
      [input.listingId, limit],
    );
    const ratingRows = await manager.execute<Record<string, unknown>[]>(
      `SELECT "rating" FROM "listing_review"
       WHERE "listing_id" = ? AND "moderation_status" = 'approved'
         AND "deleted_at" IS NULL`,
      [input.listingId],
    );
    const ratings = ratingRows
      .map((item) => Number(item["rating"]))
      .filter((value) => Number.isFinite(value));
    return {
      reviews: rows.map(
        (row) => toPublicServiceReview(row) as Record<string, unknown>,
      ),
      rating_summary: computeRatingSummary(ratings),
    };
  }

  @InjectManager()
  async getApprovedRatingSummariesByListingIds(
    listingIds: string[],
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Map<string, RatingSummary>> {
    const result = new Map<string, RatingSummary>();
    if (!listingIds || listingIds.length === 0) return result;
    const manager = this.inquiryManager(sharedContext);
    const placeholders = listingIds.map(() => "?").join(", ");
    const rows = await manager.execute<Record<string, unknown>[]>(
      `SELECT "listing_id", "rating" FROM "listing_review"
       WHERE "listing_id" IN (${placeholders})
         AND "moderation_status" = 'approved' AND "deleted_at" IS NULL`,
      listingIds,
    );
    const grouped = new Map<string, number[]>();
    for (const rowItem of rows) {
      const key = String(rowItem["listing_id"] ?? "");
      const rating = Number(rowItem["rating"]);
      if (!key || !Number.isFinite(rating)) continue;
      const list = grouped.get(key) ?? [];
      list.push(rating);
      grouped.set(key, list);
    }
    for (const [key, ratings] of grouped) {
      const summary = computeRatingSummary(ratings);
      if (summary) result.set(key, summary);
    }
    return result;
  }

  @InjectManager()
  async getApprovedRatingSummaryByVendorId(
    vendorId: string,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<RatingSummary | null> {
    const manager = this.inquiryManager(sharedContext);
    const rows = await manager.execute<Record<string, unknown>[]>(
      `SELECT "rating" FROM "listing_review"
       WHERE "vendor_id" = ? AND "moderation_status" = 'approved'
         AND "deleted_at" IS NULL`,
      [vendorId],
    );
    const ratings = rows
      .map((item) => Number(item["rating"]))
      .filter((value) => Number.isFinite(value));
    return computeRatingSummary(ratings);
  }

  @InjectManager()
  async listAdminServiceReviews(
    input: ListAdminServiceReviewsInput = {},
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>[]> {
    const manager = this.inquiryManager(sharedContext);
    const status = input.status ?? "pending";
    const limit =
      typeof input.limit === "number" && Number.isFinite(input.limit)
        ? Math.max(1, Math.min(100, Math.trunc(input.limit)))
        : 50;
    const order =
      status === "pending"
        ? 'ORDER BY review."created_at" ASC'
        : 'ORDER BY review."created_at" DESC';
    const rows = await manager.execute<Record<string, unknown>[]>(
      `SELECT review.*, listing."title" AS "listing_title",
              vendor."name" AS "vendor_name"
       FROM "listing_review" AS review
       LEFT JOIN "catalog_listing" AS listing
         ON listing."id" = review."listing_id"
       LEFT JOIN "vendor" AS vendor ON vendor."id" = review."vendor_id"
       WHERE review."moderation_status" = ? AND review."deleted_at" IS NULL
       ${order} LIMIT ?`,
      [status, limit],
    );
    return rows.map((rowItem) =>
      toAdminServiceReview(
        rowItem,
        typeof rowItem["listing_title"] === "string"
          ? rowItem["listing_title"]
          : null,
        typeof rowItem["vendor_name"] === "string"
          ? rowItem["vendor_name"]
          : null,
      ),
    );
  }

  @InjectManager()
  async moderateServiceReview(
    input: ModerateServiceReviewInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ review: Record<string, unknown> }> {
    return await this.moderateServiceReview_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async moderateServiceReview_(
    input: ModerateServiceReviewInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ review: Record<string, unknown> }> {
    const manager = this.inquiryManager(sharedContext);
    const [row] = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "listing_review"
       WHERE "id" = ? AND "deleted_at" IS NULL FOR UPDATE`,
      [input.reviewId],
    );
    if (!row) throw serviceReviewNotFoundError();
    const vendorId =
      typeof row["vendor_id"] === "string" ? row["vendor_id"] : null;
    if (vendorId) {
      const members = (await this.listVendorMembers(
        { vendor_id: vendorId, active: true },
        undefined,
        sharedContext,
      )) as unknown as Record<string, unknown>[];
      const isMember = (members ?? []).some(
        (member) =>
          member["auth_identity_id"] === input.actorId ||
          member["id"] === input.actorId,
      );
      if (isMember) {
        throw new ServiceReviewError(
          403,
          "conflict_of_interest",
          "Рецензент не може moderувати відгук власної майстерні.",
        );
      }
    }
    if (row["moderation_status"] !== "pending") {
      throw new ServiceReviewError(
        409,
        "review_already_moderated",
        "Відгук уже модеровано.",
      );
    }
    const now = new Date();
    const rationale = sanitizeInquiryMessageBody(input.rationale);
    const updated = (await this.updateListingReviews(
      {
        id: input.reviewId,
        moderation_status: input.targetStatus,
        moderation_reason: rationale,
        moderated_by: input.actorId,
        moderated_at: now,
        published_at: input.targetStatus === "approved" ? now : null,
      },
      sharedContext,
    )) as unknown as Record<string, unknown>;
    const merged: Record<string, unknown> = {
      ...row,
      moderation_status: input.targetStatus,
      moderation_reason: rationale,
      moderated_by: input.actorId,
      moderated_at: now,
      published_at: input.targetStatus === "approved" ? now : null,
      ...(updated && typeof updated === "object" && "id" in updated
        ? updated
        : {}),
    };
    await this.createAuditEvents(
      {
        actor_id: input.actorId,
        actor_type: "staff",
        action: "service_review.moderated",
        tenant_id: vendorId,
        listing_id:
          typeof row["listing_id"] === "string" ? row["listing_id"] : null,
        payload: {
          review_id: input.reviewId,
          target_status: input.targetStatus,
        },
      },
      sharedContext,
    );
    await this.flushInquiryManager(sharedContext);
    return {
      review: toAdminServiceReview(merged, null, null) as Record<
        string,
        unknown
      >,
    };
  }

  protected insightDayString(value: unknown): string {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if (typeof value === "string" && value.length >= 10) {
      return value.slice(0, 10);
    }
    return new Date().toISOString().slice(0, 10);
  }

  protected parseInsightJson(value: unknown): unknown {
    if (typeof value === "string") {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        return value;
      }
    }
    return value ?? null;
  }

  protected toVendorAiInsightRun(
    row: Record<string, unknown>,
  ): VendorAiInsightRun {
    return {
      id: String(row["id"] ?? ""),
      vendor_id: String(row["vendor_id"] ?? ""),
      day_utc: this.insightDayString(row["day_utc"]),
      metrics: this.parseInsightJson(row["metrics"]),
      fingerprint:
        typeof row["fingerprint"] === "string" ? row["fingerprint"] : null,
      advice: this.parseInsightJson(row["advice"]),
      model: typeof row["model"] === "string" ? row["model"] : null,
      generation_count: Number(row["generation_count"] ?? 0),
      created_at: (row["created_at"] as string | Date | null) ?? null,
      updated_at: (row["updated_at"] as string | Date | null) ?? null,
    };
  }

  @InjectManager()
  async getVendorInsightAggregates(
    vendorId: string,
    sinceIso: string,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<VendorInsightAggregates> {
    const zeroInquiries = {
      new_threads: 0,
      buyer_messages: 0,
      vendor_messages: 0,
      unread_threads: 0,
      unread_buyer_messages: 0,
      completed_threads: 0,
    };
    const zeroAudit = {
      media_added: 0,
      media_removed: 0,
      submitted: 0,
      edited_from_approved: 0,
      archived_or_withdrawn: 0,
      restored: 0,
    };
    const sinceDate = new Date(sinceIso);
    const sinceParam: unknown = Number.isFinite(sinceDate.getTime())
      ? sinceDate
      : sinceIso;

    let inquiries: typeof zeroInquiries;
    try {
      const manager = this.inquiryManager(sharedContext);
      const [newThreadsRow] = await manager.execute<Record<string, unknown>[]>(
        `SELECT COUNT(*)::int AS "count" FROM "listing_inquiry"
         WHERE "vendor_id" = ? AND "deleted_at" IS NULL
           AND "created_at" >= ?`,
        [vendorId, sinceParam],
      );
      const [completedRow] = await manager.execute<Record<string, unknown>[]>(
        `SELECT COUNT(*)::int AS "count" FROM "listing_inquiry"
         WHERE "vendor_id" = ? AND "deleted_at" IS NULL
           AND "status" = 'completed' AND "completed_at" >= ?`,
        [vendorId, sinceParam],
      );
      const messageRows = await manager.execute<Record<string, unknown>[]>(
        `SELECT message."sender" AS "sender", COUNT(*)::int AS "count"
         FROM "inquiry_message" AS message
         JOIN "listing_inquiry" AS inquiry
           ON inquiry."id" = message."inquiry_id"
         WHERE inquiry."vendor_id" = ?
           AND inquiry."deleted_at" IS NULL
           AND message."deleted_at" IS NULL
           AND message."created_at" >= ?
         GROUP BY message."sender"`,
        [vendorId, sinceParam],
      );
      const [unreadThreadsRow] = await manager.execute<
        Record<string, unknown>[]
      >(
        `SELECT COUNT(*)::int AS "count" FROM "listing_inquiry" AS inquiry
         WHERE inquiry."vendor_id" = ?
           AND inquiry."deleted_at" IS NULL
           AND inquiry."status" <> 'archived'
           AND EXISTS (
             SELECT 1 FROM "inquiry_message" AS message
             WHERE message."inquiry_id" = inquiry."id"
               AND message."sender" = 'buyer'
               AND message."deleted_at" IS NULL
               AND (
                 inquiry."vendor_last_read_at" IS NULL
                 OR message."created_at" > inquiry."vendor_last_read_at"
               )
           )`,
        [vendorId],
      );
      const [unreadMessagesRow] = await manager.execute<
        Record<string, unknown>[]
      >(
        `SELECT COUNT(*)::int AS "count"
         FROM "inquiry_message" AS message
         JOIN "listing_inquiry" AS inquiry
           ON inquiry."id" = message."inquiry_id"
         WHERE inquiry."vendor_id" = ?
           AND inquiry."deleted_at" IS NULL
           AND inquiry."status" <> 'archived'
           AND message."sender" = 'buyer'
           AND message."deleted_at" IS NULL
           AND (
             inquiry."vendor_last_read_at" IS NULL
             OR message."created_at" > inquiry."vendor_last_read_at"
           )`,
        [vendorId],
      );
      let buyerMessages = 0;
      let vendorMessages = 0;
      for (const rowItem of messageRows) {
        if (rowItem["sender"] === "buyer") {
          buyerMessages = Number(rowItem["count"] ?? 0);
        } else if (rowItem["sender"] === "vendor") {
          vendorMessages = Number(rowItem["count"] ?? 0);
        }
      }
      inquiries = {
        new_threads: Number(newThreadsRow?.["count"] ?? 0),
        buyer_messages: buyerMessages,
        vendor_messages: vendorMessages,
        unread_threads: Number(unreadThreadsRow?.["count"] ?? 0),
        unread_buyer_messages: Number(unreadMessagesRow?.["count"] ?? 0),
        completed_threads: Number(completedRow?.["count"] ?? 0),
      };
    } catch {
      inquiries = { ...zeroInquiries };
    }

    let audit: typeof zeroAudit;
    try {
      const manager = this.inquiryManager(sharedContext);
      const rows = await manager.execute<Record<string, unknown>[]>(
        `SELECT "action", COUNT(*)::int AS "count" FROM "audit_event"
         WHERE "tenant_id" = ? AND "created_at" >= ?
         GROUP BY "action"`,
        [vendorId, sinceParam],
      );
      const byAction = new Map<string, number>();
      for (const rowItem of rows) {
        byAction.set(
          String(rowItem["action"] ?? ""),
          Number(rowItem["count"] ?? 0),
        );
      }
      audit = {
        media_added: byAction.get("listing_media.uploaded") ?? 0,
        media_removed: byAction.get("listing_media.deleted") ?? 0,
        submitted: byAction.get("submit_catalog_listing") ?? 0,
        edited_from_approved:
          byAction.get("vendor_listing_edited_from_approved") ?? 0,
        archived_or_withdrawn:
          (byAction.get("vendor_listing_archived") ?? 0) +
          (byAction.get("vendor_listing_withdrawn") ?? 0),
        restored:
          byAction.get("vendor_listing_published_version_restored") ?? 0,
      };
    } catch {
      audit = { ...zeroAudit };
    }

    return { inquiries_30d: inquiries, audit_30d: audit };
  }

  @InjectManager()
  async getVendorAiInsightRun(
    vendorId: string,
    dayUtc?: string,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<VendorAiInsightRun | null> {
    const manager = this.inquiryManager(sharedContext);
    const day = dayUtc ?? new Date().toISOString().slice(0, 10);
    const rows = await manager.execute<Record<string, unknown>[]>(
      `SELECT * FROM "vendor_ai_insight_runs"
       WHERE "vendor_id" = ? AND "day_utc" = ?
       LIMIT 1`,
      [vendorId, day],
    );
    const row = rows[0];
    return row ? this.toVendorAiInsightRun(row) : null;
  }

  @InjectManager()
  async reserveVendorAiInsightGeneration(
    vendorId: string,
    maxPerDay: number = VENDOR_INSIGHT_DAILY_LIMIT,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<ReserveVendorAiInsightGenerationResult> {
    const manager = this.inquiryManager(sharedContext);
    const id = `vai_${randomUUID()}`;
    const rows = await manager.execute<Record<string, unknown>[]>(
      `INSERT INTO "vendor_ai_insight_runs"
         ("id", "vendor_id", "day_utc", "generation_count")
       VALUES (?, ?, (NOW() AT TIME ZONE 'UTC')::date, 1)
       ON CONFLICT ("vendor_id", "day_utc") DO UPDATE
         SET "generation_count" =
             "vendor_ai_insight_runs"."generation_count" + 1,
             "updated_at" = now()
       WHERE "vendor_ai_insight_runs"."generation_count" < ?
       RETURNING "day_utc"::text AS "day_utc", "generation_count"`,
      [id, vendorId, maxPerDay],
    );
    const row = rows[0];
    if (!row) {
      return {
        ok: false,
        dayUtc: new Date().toISOString().slice(0, 10),
      };
    }
    const generationCount = Number(row["generation_count"] ?? 0);
    return {
      ok: true,
      dayUtc: this.insightDayString(row["day_utc"]),
      generationCount,
      remainingToday: Math.max(0, maxPerDay - generationCount),
    };
  }

  @InjectManager()
  async saveVendorAiInsightRun(
    vendorId: string,
    dayUtc: string,
    data: {
      metrics: unknown;
      fingerprint: string;
      advice: unknown;
      model?: string | null;
    },
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<VendorAiInsightRun> {
    const manager = this.inquiryManager(sharedContext);
    const id = `vai_${randomUUID()}`;
    const rows = await manager.execute<Record<string, unknown>[]>(
      `INSERT INTO "vendor_ai_insight_runs"
         ("id", "vendor_id", "day_utc", "metrics", "fingerprint",
          "advice", "model", "generation_count")
       VALUES (?, ?, ?::date, ?::jsonb, ?, ?::jsonb, ?, 1)
       ON CONFLICT ("vendor_id", "day_utc") DO UPDATE
         SET "metrics" = EXCLUDED."metrics",
             "fingerprint" = EXCLUDED."fingerprint",
             "advice" = EXCLUDED."advice",
             "model" = EXCLUDED."model",
             "updated_at" = now()
       RETURNING *`,
      [
        id,
        vendorId,
        dayUtc,
        JSON.stringify(data.metrics ?? null),
        data.fingerprint,
        JSON.stringify(data.advice ?? null),
        data.model ?? null,
      ],
    );
    const row = rows[0];
    if (!row) {
      return {
        id,
        vendor_id: vendorId,
        day_utc: dayUtc,
        metrics: data.metrics ?? null,
        fingerprint: data.fingerprint,
        advice: data.advice ?? null,
        model: data.model ?? null,
        generation_count: 1,
      };
    }
    return this.toVendorAiInsightRun(row);
  }

  /**
   * Row-locks the vendor's listing so that parallel photo uploads are counted
   * and numbered one at a time.
   */
  protected async lockEditableListing(
    input: { listingId: string; vendorId: string },
    sharedContext?: Context<EntityManager>,
  ): Promise<Record<string, unknown>> {
    const transactionManager = sharedContext?.transactionManager;
    if (!transactionManager) {
      throw new Error("Зміна фото виробу потребує транзакційного менеджера.");
    }

    const [listing] = await transactionManager.execute<
      Record<string, unknown>[]
    >(
      'SELECT * FROM "catalog_listing" WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.listingId, input.vendorId],
    );
    if (!listing) throw listingMediaErrors.listingNotFound();
    assertListingMediaEditable(String(listing["state"]));
    if (listing["state"] === "approved") {
      await this.ensureApprovedSnapshot(listing, sharedContext);
      listing["state"] = "approved";
    }
    return listing;
  }
}

export default MarketplaceModuleService;
