import type {
  SyntheticOrderCreateInput,
  SyntheticOrderCreateResult,
} from "../modules/marketplace/customer-orders.js";

export type AuthenticatedReq = {
  auth_context?: {
    actor_id?: string;
    auth_identity_id?: string;
  };
};

export type VendorAccountRegistrationInput = {
  authIdentityId: string;
  workshopName: string;
  displayName: string;
  handle?: string;
  location?: string | null;
  summary?: string | null;
};

export type VendorAccountRegistrationResult = {
  vendor: Record<string, unknown> & {
    id: string;
    handle: string;
    name: string;
    status: string;
  };
  profile: Record<string, unknown> & {
    id: string;
    display_name: string;
    summary: string | null;
    location: string | null;
  };
  membership: Record<string, unknown> & {
    id: string;
    role: string;
    active: boolean;
  };
};

export type ProductReviewModerationInput = {
  reviewId: string;
  reviewerId: string;
  targetStatus: "approved" | "rejected";
  rationale: string;
  correlationId?: string | null;
};

export type ProductReviewModerationResult =
  | {
      conflict: true;
    }
  | {
      review: Record<string, unknown>;
      decision: Record<string, unknown>;
    };

export type CatalogListingDecisionInput = {
  listingId: string;
  reviewerId: string;
  reviewerRole: "platform_admin" | "compliance_reviewer";
  targetState: import("../modules/marketplace/constants.js").ListingState;
  rationale?: string;
  expectedUpdatedAt?: string;
  expectedState?: string;
};

export type VendorCatalogListingUpdateInput = {
  listingId: string;
  vendorId: string;
  expectedUpdatedAt: string;
  updates: Record<string, unknown>;
  actorId: string;
};

export type VendorCatalogListingArchiveInput = {
  listingId: string;
  vendorId: string;
  expectedUpdatedAt: string;
  actorId: string;
};

/** Stored photo objects that no other listing still references. */
export type VendorCatalogListingArchiveResult = {
  storageKeys: string[];
};

export type ArtisanApplicationWithConsentInput = {
  name: string;
  workshopName: string;
  category: string;
  description: string;
  email: string;
  phone: string;
  portfolioUrl: string | null;
  privacyPolicyVersion: string;
};

export type ArtisanApplicationWithConsentResult = {
  application: {
    id: string;
    name: string;
    workshop_name: string;
    category: string;
    status: string;
    created_at?: string | Date;
  };
  privacyPolicyVersion: string;
  consentAcceptedAt: string;
};

export type ListingMediaAttachInput = {
  listingId: string;
  vendorId: string;
  actorId: string;
  storageKey: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  source?: "upload" | "generated";
  generationModel?: string | null;
  moderationStatus?: "ok" | "flagged" | "hard" | "unavailable";
  moderationCategories?:
    | import("../modules/image-generation/image-moderation.js").ImageModerationCategoryScore[]
    | null;
  moderationAdvisory?: string | null;
  moderatedAt?: string | Date | null;
};

export type ListingMediaDetachInput = {
  listingId: string;
  vendorId: string;
  actorId: string;
  mediaId: string;
};

export type RestorePublishedVendorCatalogListingInput = {
  listingId: string;
  vendorId: string;
  actorId: string;
  expectedUpdatedAt: string;
};

export type WithdrawVendorCatalogListingInput = {
  listingId: string;
  vendorId: string;
  actorId: string;
  expectedUpdatedAt: string;
};

export type InquiryStatus = "new" | "in_progress" | "completed" | "archived";

export type BuyerContactChannel =
  "email" | "phone" | "telegram" | "viber" | "whatsapp" | "messenger";

export type CreatePersistedListingInquiryInput = {
  listingId: string;
  vendorId: string;
  /** Authenticated customer actor at creation, or null for anonymous buyers. */
  customerId?: string | null;
  buyerName: string;
  buyerContactChannel: BuyerContactChannel;
  buyerContactValue: string;
  quoteVariantIndex?: number | null;
  quoteLabel?: string | null;
  quotePriceUah?: number | null;
  message: string;
  body?: string;
};

export type CreatePersistedListingInquiryResult = {
  inquiry: Record<string, unknown>;
  firstMessage: Record<string, unknown>;
  rawToken: string;
};

export type ListVendorInquiriesInput = {
  vendorId: string;
  listingId?: string | null;
  status?: string | null;
};

export type VendorInquiryThreadInput = {
  vendorId: string;
  inquiryId: string;
};

export type PostVendorInquiryMessageInput = {
  vendorId: string;
  actorId: string;
  inquiryId: string;
  body: string;
};

export type UpdateVendorInquiryStatusInput = {
  vendorId: string;
  actorId: string;
  inquiryId: string;
  status: "in_progress" | "completed" | "archived";
};

export type GetBuyerInquiryThreadInput = {
  rawToken: string;
  since?: Date | string | null;
  limit?: number | null;
};

export type PostBuyerInquiryMessageInput = {
  rawToken: string;
  body: string;
};

export type ListCustomerInquiriesInput = {
  customerId: string;
  limit?: number | null;
  cursor?: string | null;
};

export type ListCustomerInquiriesResult = {
  inquiries: Record<string, unknown>[];
  next_cursor: string | null;
};

export type CustomerInquiryThreadInput = {
  customerId: string;
  inquiryId: string;
  since?: Date | string | null;
  limit?: number | null;
};

export type PostCustomerInquiryMessageInput = {
  customerId: string;
  inquiryId: string;
  body: string;
};

export type PostInquiryMessageResult = {
  message: Record<string, unknown>;
  inquiry: Record<string, unknown>;
  status: string;
  thread_status: string;
};

export type UpdateVendorInquiryStatusResult = {
  inquiry: Record<string, unknown>;
  /** Present on the actual transition into `completed` (email invite hook). */
  completed_transition?: {
    from_status: string;
    buyer_contact_channel: string | null;
    buyer_contact_value: string | null;
    listing_title: string | null;
  } | null;
};

export type ServiceReviewStateReason =
  | "ok"
  | "disabled"
  | "not_completed"
  | "window_closed"
  | "not_service"
  | "already_submitted";

export type BuyerInquiryReviewState = {
  enabled: boolean;
  eligible: boolean;
  reason: ServiceReviewStateReason;
  existing_review: Record<string, unknown> | null;
};

export type SubmitServiceReviewInput = {
  rawToken: string;
  rating: number;
  body: string;
  displayName?: string | null;
  vendorMemberEmails?: string[];
};

export type ModerateServiceReviewInput = {
  reviewId: string;
  actorId: string;
  targetStatus: "approved" | "hidden";
  rationale: string;
};

export type ListPublicListingReviewsInput = {
  listingId: string;
  limit?: number;
};

export type ListAdminServiceReviewsInput = {
  status?: "pending" | "approved" | "hidden";
  limit?: number;
};

export type RatingSummaryValue = {
  average_rating: number;
  review_count: number;
  breakdown: { 1: number; 2: number; 3: number; 4: number; 5: number };
};

export type VendorInsightAggregates = {
  inquiries_30d: {
    new_threads: number;
    buyer_messages: number;
    vendor_messages: number;
    unread_threads: number;
    unread_buyer_messages: number;
    completed_threads: number;
  };
  audit_30d: {
    media_added: number;
    media_removed: number;
    submitted: number;
    edited_from_approved: number;
    archived_or_withdrawn: number;
    restored: number;
  };
};

export type VendorAiInsightRun = {
  id: string;
  vendor_id: string;
  day_utc: string;
  metrics: unknown;
  fingerprint: string | null;
  advice: unknown;
  model: string | null;
  generation_count: number;
  created_at?: string | Date | null;
  updated_at?: string | Date | null;
};

export type ReserveVendorAiInsightGenerationResult =
  | {
      ok: true;
      dayUtc: string;
      generationCount: number;
      remainingToday: number;
    }
  | {
      ok: false;
      dayUtc: string;
    };

export type MarketplaceServiceType = {
  attachListingMedia: (
    input: ListingMediaAttachInput,
    sharedContext?: unknown,
  ) => Promise<Record<string, unknown>>;
  detachListingMedia: (
    input: ListingMediaDetachInput,
    sharedContext?: unknown,
  ) => Promise<{ storageKey: string | null }>;
  listPublicShowcaseCatalogListings: (input?: {
    id?: string;
  }) => Promise<Record<string, unknown>[]>;
  createPersistedListingInquiry: (
    input: CreatePersistedListingInquiryInput,
  ) => Promise<CreatePersistedListingInquiryResult>;
  listVendorInquiries: (
    input: ListVendorInquiriesInput,
  ) => Promise<Record<string, unknown>[]>;
  getVendorInquiryThread: (
    input: VendorInquiryThreadInput,
  ) => Promise<Record<string, unknown>>;
  postVendorInquiryMessage: (
    input: PostVendorInquiryMessageInput,
  ) => Promise<PostInquiryMessageResult>;
  updateVendorInquiryStatus: (
    input: UpdateVendorInquiryStatusInput,
  ) => Promise<UpdateVendorInquiryStatusResult>;
  resolveBuyerInquiryByToken: (
    rawToken: string,
  ) => Promise<Record<string, unknown>>;
  getBuyerInquiryThread: (
    input: GetBuyerInquiryThreadInput,
  ) => Promise<Record<string, unknown>>;
  postBuyerInquiryMessage: (
    input: PostBuyerInquiryMessageInput,
  ) => Promise<PostInquiryMessageResult>;
  listCustomerInquiries: (
    input: ListCustomerInquiriesInput,
  ) => Promise<ListCustomerInquiriesResult>;
  getCustomerInquiryThread: (
    input: CustomerInquiryThreadInput,
  ) => Promise<Record<string, unknown>>;
  postCustomerInquiryMessage: (
    input: PostCustomerInquiryMessageInput,
  ) => Promise<PostInquiryMessageResult>;
  createListingReviews: (
    data: Record<string, unknown>,
    sharedContext?: unknown,
  ) => Promise<Record<string, unknown>>;
  listListingReviews: (
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  updateListingReviews: (
    data: Record<string, unknown>,
    sharedContext?: unknown,
  ) => Promise<Record<string, unknown>>;
  getBuyerInquiryReviewState: (
    inquiryId: string,
  ) => Promise<BuyerInquiryReviewState>;
  submitServiceReview: (
    input: SubmitServiceReviewInput,
  ) => Promise<{ review: Record<string, unknown> }>;
  listPublicListingReviews: (input: ListPublicListingReviewsInput) => Promise<{
    reviews: Record<string, unknown>[];
    rating_summary: RatingSummaryValue | null;
  }>;
  getApprovedRatingSummariesByListingIds: (
    listingIds: string[],
  ) => Promise<Map<string, RatingSummaryValue>>;
  getApprovedRatingSummaryByVendorId: (
    vendorId: string,
  ) => Promise<RatingSummaryValue | null>;
  getVendorInsightAggregates: (
    vendorId: string,
    sinceIso: string,
  ) => Promise<VendorInsightAggregates>;
  getVendorAiInsightRun: (
    vendorId: string,
    dayUtc?: string,
  ) => Promise<VendorAiInsightRun | null>;
  reserveVendorAiInsightGeneration: (
    vendorId: string,
    maxPerDay?: number,
  ) => Promise<ReserveVendorAiInsightGenerationResult>;
  saveVendorAiInsightRun: (
    vendorId: string,
    dayUtc: string,
    data: {
      metrics: unknown;
      fingerprint: string;
      advice: unknown;
      model?: string | null;
    },
  ) => Promise<VendorAiInsightRun>;
  listAdminServiceReviews: (
    input?: ListAdminServiceReviewsInput,
  ) => Promise<Record<string, unknown>[]>;
  moderateServiceReview: (
    input: ModerateServiceReviewInput,
  ) => Promise<{ review: Record<string, unknown> }>;
  createListingInquiries: (
    data: Record<string, unknown>,
    sharedContext?: unknown,
  ) => Promise<Record<string, unknown>>;
  createInquiryMessages: (
    data: Record<string, unknown>,
    sharedContext?: unknown,
  ) => Promise<Record<string, unknown>>;
  listListingInquiries: (
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  listInquiryMessages: (
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  updateListingInquiries: (
    data: Record<string, unknown>,
    sharedContext?: unknown,
  ) => Promise<Record<string, unknown>>;
  getVendorListingInquiryCounts: (input: {
    vendorId: string;
    listingIds: string[];
  }) => Promise<{ listing_id: string; inquiry_count: number }[]>;
  getPublicListingMedia: (input: {
    listingId: string;
    mediaId: string;
  }) => Promise<{ storage_key: string; mime_type: string } | null>;
  restorePublishedVendorCatalogListing: (
    input: RestorePublishedVendorCatalogListingInput,
  ) => Promise<{
    listing: Record<string, unknown>;
    orphanedMediaCount: number;
  }>;
  withdrawVendorCatalogListing: (
    input: WithdrawVendorCatalogListingInput,
  ) => Promise<Record<string, unknown>>;
  listListingMedias: (
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  listModerationDecisions: (
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  moderateProductReview: (
    input: ProductReviewModerationInput,
    sharedContext?: unknown,
  ) => Promise<ProductReviewModerationResult>;
  updateVendorCatalogListing: (
    input: VendorCatalogListingUpdateInput,
  ) => Promise<Record<string, unknown>>;
  archiveVendorCatalogListing: (
    input: VendorCatalogListingArchiveInput,
  ) => Promise<VendorCatalogListingArchiveResult>;
  submitCatalogListing: (input: {
    listingId: string;
    vendorId: string;
    actorId: string;
  }) => Promise<Record<string, unknown>>;
  decideCatalogListing: (input: CatalogListingDecisionInput) => Promise<{
    listing: Record<string, unknown>;
    decision: Record<string, unknown>;
  }>;
  createSyntheticOrder: (
    input: SyntheticOrderCreateInput,
    sharedContext?: unknown,
  ) => Promise<SyntheticOrderCreateResult>;
  createArtisanApplicationWithConsent: (
    input: ArtisanApplicationWithConsentInput,
    sharedContext?: unknown,
  ) => Promise<ArtisanApplicationWithConsentResult>;
  listParentOrders: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  listVendors: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  createVendors: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  retrieveVendor: (id: string) => Promise<Record<string, unknown> | null>;
  createVendorProfiles: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  listVendorProfiles: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  updateVendorProfiles: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  registerVendorAccount: (
    input: VendorAccountRegistrationInput,
  ) => Promise<VendorAccountRegistrationResult>;
  updateVendorProfile: (
    vendorId: string,
    profileId: string,
    updates: {
      display_name?: string;
      summary?: string | null;
      location?: string | null;
      public_contacts?: import("@life/types").PublicContacts;
    },
  ) => Promise<Record<string, unknown>>;
  setVendorProfilePhoto: (input: {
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
  }) => Promise<{
    previousStorageKey: string | null;
    profile: Record<string, unknown>;
  }>;
  clearVendorProfilePhoto: (input: {
    vendorId: string;
    actorId: string;
  }) => Promise<{
    previousStorageKey: string | null;
    profile: Record<string, unknown>;
  }>;
  listVendorMembers: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  createVendorMembers: (
    data: Record<string, unknown> | Record<string, unknown>[],
  ) => Promise<Record<string, unknown>>;
  listCatalogListings: (
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  retrieveCatalogListing: (
    id: string,
  ) => Promise<Record<string, unknown> | null>;
  createCatalogListings: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  updateCatalogListings: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  softDeleteCatalogListings: (
    ids: string[],
    config?: Record<string, unknown>,
    sharedContext?: unknown,
  ) => Promise<unknown>;
  listStaffRoleAssignments: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  createStaffRoleAssignments: (
    data: Record<string, unknown> | Record<string, unknown>[],
  ) => Promise<Record<string, unknown>>;
  createModerationDecisions: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  createAuditEvents: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;

  // Compliance & Verification additions
  listVendorVerifications: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  createVendorVerifications: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  updateVendorVerifications: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  retrieveVendorVerification: (
    id: string,
  ) => Promise<Record<string, unknown> | null>;

  createComplianceDocuments: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  updateComplianceDocuments: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  retrieveComplianceDocument: (
    id: string,
  ) => Promise<Record<string, unknown> | null>;

  retrieveProductClaim: (id: string) => Promise<Record<string, unknown> | null>;
  updateProductClaims: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
};

export type ProductServiceType = {
  listProductCategories: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  createProductCategories: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  listProducts: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
  createProducts: (
    data: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
};

export type RemoteLinkType = {
  create: (links: Record<string, Record<string, unknown>>) => Promise<void>;
};
