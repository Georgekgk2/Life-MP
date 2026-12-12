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
  VendorCatalogListingUpdateInput,
  VendorAccountRegistrationInput,
  VendorAccountRegistrationResult,
} from "../../types/service-types.js";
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
} from "./models/index.js";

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
}) {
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
      data["state"] = "draft";
      data["submitted_at"] = null;
      data["published_at"] = null;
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
  async archiveVendorCatalogListing(
    input: VendorCatalogListingArchiveInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<void> {
    await this.archiveVendorCatalogListing_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async archiveVendorCatalogListing_(
    input: VendorCatalogListingArchiveInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<void> {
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

    await this.updateCatalogListings(
      { id: input.listingId, state: "archived" },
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
        payload: { from_state: previousState, to_state: "archived" },
      },
      sharedContext,
    );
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
    const prevState = await this.lockEditableListing(input, sharedContext);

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
        payload: { media_id: media.id, size_bytes: input.sizeBytes },
      },
      sharedContext,
    );
    if (prevState === "approved") {
      await this.updateCatalogListings(
        {
          id: input.listingId,
          state: "draft",
          submitted_at: null,
          published_at: null,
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
    return media;
  }

  @InjectManager()
  async detachListingMedia(
    input: ListingMediaDetachInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ storageKey: string }> {
    return await this.detachListingMedia_(input, sharedContext);
  }

  @InjectTransactionManager()
  protected async detachListingMedia_(
    input: ListingMediaDetachInput,
    @MedusaContext() sharedContext?: Context<EntityManager>,
  ): Promise<{ storageKey: string }> {
    const prevState = await this.lockEditableListing(input, sharedContext);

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
          published_at: null,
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
    return { storageKey: media.storage_key };
  }

  /**
   * Row-locks the vendor's listing so that parallel photo uploads are counted
   * and numbered one at a time.
   */
  protected async lockEditableListing(
    input: { listingId: string; vendorId: string },
    sharedContext?: Context<EntityManager>,
  ): Promise<string> {
    const transactionManager = sharedContext?.transactionManager;
    if (!transactionManager) {
      throw new Error("Зміна фото виробу потребує транзакційного менеджера.");
    }

    const [listing] = await transactionManager.execute<{ state: string }[]>(
      'SELECT "state" FROM "catalog_listing" WHERE "id" = ? AND "vendor_id" = ? AND "deleted_at" IS NULL FOR UPDATE',
      [input.listingId, input.vendorId],
    );
    if (!listing) throw listingMediaErrors.listingNotFound();
    assertListingMediaEditable(listing.state);
    return listing.state;
  }
}

export default MarketplaceModuleService;
