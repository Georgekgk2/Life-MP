import { describe, expect, it, vi } from "vitest";
import MarketplaceModuleService from "../src/modules/marketplace/service";
import {
  assertListingMediaEditable,
  getMediaUploadInfo,
  ListingMediaError,
  toAdminListingMedia,
  toPublicListingMedia,
  toVendorListingMedia,
} from "../src/modules/marketplace/listing-media.js";
import { presentListings } from "../src/modules/marketplace/listing-presenter.js";
import {
  createApprovedListingSnapshot,
  parseApprovedListingSnapshot,
  publicApprovedListingSnapshot,
} from "../src/modules/marketplace/listing-version.js";

type TestService = Record<string, ReturnType<typeof vi.fn>>;

const listingId = "listing_1";
const vendorId = "vendor_1";
const mediaId = "media_1";

function buildService(state: string) {
  const service = Object.create(
    MarketplaceModuleService.prototype,
  ) as TestService;
  const transactionManager = {
    execute: vi.fn().mockResolvedValue([
      {
        id: listingId,
        vendor_id: vendorId,
        state,
        title: "Горнятко",
        description: "Керамічне горнятко",
        listing_type: "product",
        category_slug: "podarunky",
        approved_snapshot: null,
      },
    ]),
  };
  const tx = { transactionManager };
  Object.assign(service, {
    listListingMedias: vi.fn().mockResolvedValue([
      {
        id: mediaId,
        listing_id: listingId,
        vendor_id: vendorId,
        storage_key: "listings/photo.webp",
        position: 0,
      },
    ]),
    createListingMedias: vi.fn().mockResolvedValue({ id: "media_new" }),
    softDeleteListingMedias: vi.fn().mockResolvedValue(undefined),
    updateCatalogListings: vi.fn().mockResolvedValue({ id: listingId }),
    createAuditEvents: vi.fn().mockResolvedValue({ id: "audit_1" }),
  });
  return { service, tx };
}

function auditCalls(service: TestService) {
  return service["createAuditEvents"]!.mock.calls.map(
    ([event]) => event as Record<string, unknown>,
  );
}

const detachInput = {
  listingId,
  vendorId,
  actorId: "actor_1",
  mediaId,
};

const attachInput = {
  listingId,
  vendorId,
  actorId: "actor_1",
  storageKey: "listings/new.webp",
  mimeType: "image/webp",
  width: 10,
  height: 20,
  sizeBytes: 123,
};

async function callProtected(
  service: TestService,
  method: "attachListingMedia_" | "detachListingMedia_",
  input: Record<string, unknown>,
  tx: unknown,
) {
  const fn = service[method] as unknown as (
    input: Record<string, unknown>,
    context: unknown,
  ) => Promise<unknown>;
  return fn.call(service, input, tx);
}

describe("approved listing photo changes return the listing to draft", () => {
  it("deleting a photo of an approved listing transitions it to draft with audits", async () => {
    const { service, tx } = buildService("approved");

    const result = (await callProtected(
      service,
      "detachListingMedia_",
      detachInput,
      tx,
    )) as { storageKey: string | null };

    expect(result).toEqual({ storageKey: null });
    expect(service["softDeleteListingMedias"]).toHaveBeenCalledWith(
      [mediaId],
      undefined,
      tx,
    );
    expect(service["updateCatalogListings"]).toHaveBeenCalledTimes(2);
    expect(service["updateCatalogListings"]).toHaveBeenCalledWith(
      expect.objectContaining({
        id: listingId,
        state: "draft",
        submitted_at: null,
        approved_snapshot: expect.objectContaining({
          title: "Горнятко",
          media: [expect.objectContaining({ id: mediaId, position: 0 })],
        }),
      }),
      tx,
    );
    const audits = auditCalls(service);
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      actor_type: "vendor_member",
      action: "listing_media.deleted",
      tenant_id: vendorId,
      listing_id: listingId,
      payload: { media_id: mediaId },
    });
    expect(audits[1]).toMatchObject({
      actor_id: "actor_1",
      actor_type: "vendor_member",
      action: "vendor_listing_edited_from_approved",
      tenant_id: vendorId,
      listing_id: listingId,
      payload: {
        from_state: "approved",
        to_state: "draft",
        media_id: mediaId,
        operation: "deleted",
      },
    });
  });

  it("uploading a photo to an approved listing transitions it to draft with audits", async () => {
    const { service, tx } = buildService("approved");

    await callProtected(service, "attachListingMedia_", attachInput, tx);

    expect(service["createListingMedias"]).toHaveBeenCalledTimes(1);
    expect(service["updateCatalogListings"]).toHaveBeenCalledTimes(2);
    expect(service["updateCatalogListings"]).toHaveBeenCalledWith(
      expect.objectContaining({
        id: listingId,
        state: "draft",
        submitted_at: null,
        approved_snapshot: expect.objectContaining({
          title: "Горнятко",
          media: [expect.objectContaining({ id: mediaId })],
        }),
      }),
      tx,
    );
    const audits = auditCalls(service);
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      action: "listing_media.uploaded",
      payload: { media_id: "media_new", size_bytes: 123 },
    });
    expect(audits[1]).toMatchObject({
      actor_type: "vendor_member",
      action: "vendor_listing_edited_from_approved",
      tenant_id: vendorId,
      listing_id: listingId,
      payload: {
        from_state: "approved",
        to_state: "draft",
        media_id: "media_new",
        operation: "uploaded",
      },
    });
  });

  it("still rejects photo delete for a submitted listing with 409 and no writes", async () => {
    const { service, tx } = buildService("submitted");

    await expect(
      callProtected(service, "detachListingMedia_", detachInput, tx),
    ).rejects.toMatchObject({
      status: 409,
      type: "listing_not_editable",
    });
    expect(service["softDeleteListingMedias"]).not.toHaveBeenCalled();
    expect(service["updateCatalogListings"]).not.toHaveBeenCalled();
    expect(service["createAuditEvents"]).not.toHaveBeenCalled();
  });

  it("keeps draft photo delete unchanged without a state transition", async () => {
    const { service, tx } = buildService("draft");

    await callProtected(service, "detachListingMedia_", detachInput, tx);

    expect(service["updateCatalogListings"]).not.toHaveBeenCalled();
    const audits = auditCalls(service);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "listing_media.deleted" });
  });

  it("keeps draft photo upload unchanged without a state transition", async () => {
    const { service, tx } = buildService("draft");

    await callProtected(service, "attachListingMedia_", attachInput, tx);

    expect(service["updateCatalogListings"]).not.toHaveBeenCalled();
    const audits = auditCalls(service);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "listing_media.uploaded" });
  });
});

describe("assertListingMediaEditable states", () => {
  it("allows draft, changes_requested and approved", () => {
    expect(() => assertListingMediaEditable("draft")).not.toThrow();
    expect(() => assertListingMediaEditable("changes_requested")).not.toThrow();
    expect(() => assertListingMediaEditable("approved")).not.toThrow();
  });

  it("blocks submitted, under_review, rejected, archived and published with 409", () => {
    for (const state of [
      "submitted",
      "under_review",
      "rejected",
      "archived",
      "published",
    ]) {
      let caught: unknown;
      try {
        assertListingMediaEditable(state);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ListingMediaError);
      expect(caught).toMatchObject({
        status: 409,
        type: "listing_not_editable",
        message:
          "Змінювати фото можна лише в чернетці, після запиту на зміни або у схваленій позиції (після зміни вона повернеться в чернетку).",
      });
    }
  });
});

const richMediaRow = {
  id: "media_rich",
  listing_id: listingId,
  vendor_id: vendorId,
  storage_key: "listings/secret.webp",
  mime_type: "image/webp",
  width: 800,
  height: 600,
  size_bytes: 12345,
  position: 2,
  created_at: "2026-12-14T10:00:00.000Z",
  source: "generated",
  generation_model: "@cf/black-forest-labs/flux-1-schnell",
  moderation_status: "flagged",
  moderation_categories: [{ category: "sexual", score: 0.61, flagged: true }],
  moderation_advisory: "Фото варто перевірити.",
  moderated_at: "2026-12-14T10:01:00.000Z",
};

describe("listing media serializers never leak to the public audience", () => {
  it("public projection is exactly the historical allow-list", () => {
    const pub = toPublicListingMedia(richMediaRow);
    expect(pub).toEqual({
      id: "media_rich",
      position: 2,
      mime_type: "image/webp",
      width: 800,
      height: 600,
      size_bytes: 12345,
      created_at: "2026-12-14T10:00:00.000Z",
    });
    const json = JSON.stringify(pub);
    for (const forbidden of [
      "source",
      "generation_model",
      "moderation_status",
      "moderation_categories",
      "moderation_advisory",
      "moderated_at",
      "storage_key",
      "generated",
      "flux-1-schnell",
    ]) {
      expect(json).not.toContain(forbidden);
    }
  });

  it("vendor projection adds source, moderation_status and advisory only", () => {
    const vendor = toVendorListingMedia(richMediaRow);
    expect(vendor).toMatchObject({
      id: "media_rich",
      source: "generated",
      moderation_status: "flagged",
      moderation_advisory: "Фото варто перевірити.",
    });
    expect(vendor).not.toHaveProperty("generation_model");
    expect(vendor).not.toHaveProperty("moderation_categories");
    expect(vendor).not.toHaveProperty("moderated_at");
    expect(vendor).not.toHaveProperty("storage_key");
  });

  it("admin projection adds generation model, categories and moderated_at", () => {
    const admin = toAdminListingMedia(richMediaRow);
    expect(admin).toMatchObject({
      id: "media_rich",
      source: "generated",
      moderation_status: "flagged",
      moderation_advisory: "Фото варто перевірити.",
      generation_model: "@cf/black-forest-labs/flux-1-schnell",
      moderation_categories: [
        { category: "sexual", score: 0.61, flagged: true },
      ],
      moderated_at: "2026-12-14T10:01:00.000Z",
    });
    expect(admin).not.toHaveProperty("storage_key");
  });

  it("vendor/admin projections default legacy rows to upload/ok", () => {
    const legacy = { ...richMediaRow };
    delete (legacy as Record<string, unknown>)["source"];
    delete (legacy as Record<string, unknown>)["moderation_status"];
    expect(toVendorListingMedia(legacy)).toMatchObject({
      source: "upload",
      moderation_status: "ok",
      moderation_advisory: "Фото варто перевірити.",
    });
  });

  it("media upload info carries image_generation_enabled", () => {
    const info = getMediaUploadInfo();
    expect(typeof info.image_generation_enabled).toBe("boolean");
    const prevEnabled = process.env["IMAGE_GENERATION_ENABLED"];
    const prevAccount = process.env["CLOUDFLARE_ACCOUNT_ID"];
    const prevToken = process.env["CLOUDFLARE_AI_TOKEN"];
    process.env["IMAGE_GENERATION_ENABLED"] = "true";
    process.env["CLOUDFLARE_ACCOUNT_ID"] = "acc-test";
    process.env["CLOUDFLARE_AI_TOKEN"] = "token-test";
    try {
      expect(getMediaUploadInfo().image_generation_enabled).toBe(true);
    } finally {
      if (prevEnabled === undefined)
        delete process.env["IMAGE_GENERATION_ENABLED"];
      else process.env["IMAGE_GENERATION_ENABLED"] = prevEnabled;
      if (prevAccount === undefined)
        delete process.env["CLOUDFLARE_ACCOUNT_ID"];
      else process.env["CLOUDFLARE_ACCOUNT_ID"] = prevAccount;
      if (prevToken === undefined) delete process.env["CLOUDFLARE_AI_TOKEN"];
      else process.env["CLOUDFLARE_AI_TOKEN"] = prevToken;
    }
  });
});

describe("approved snapshot moderation fields", () => {
  const listingRow = {
    id: listingId,
    title: "Горнятко",
    description: "Керамічне горнятко",
    listing_type: "product",
    category_slug: "podarunky",
  };

  it("round-trips source/moderation fields through create+parse", () => {
    const created = createApprovedListingSnapshot(listingRow, [richMediaRow]);
    const parsed = parseApprovedListingSnapshot(created);
    expect(parsed?.media[0]).toMatchObject({
      id: "media_rich",
      source: "generated",
      generation_model: "@cf/black-forest-labs/flux-1-schnell",
      moderation_status: "flagged",
      moderation_categories: [
        { category: "sexual", score: 0.61, flagged: true },
      ],
      moderation_advisory: "Фото варто перевірити.",
      moderated_at: "2026-12-14T10:01:00.000Z",
    });
    const roundTripped = parseApprovedListingSnapshot(JSON.stringify(created));
    expect(roundTripped?.media[0]).toMatchObject({
      source: "generated",
      moderation_status: "flagged",
    });
  });

  it("public snapshot strips every generation/moderation field", () => {
    const created = createApprovedListingSnapshot(listingRow, [richMediaRow]);
    const pub = publicApprovedListingSnapshot(created);
    const json = JSON.stringify(pub);
    for (const forbidden of [
      "source",
      "generation_model",
      "moderation_status",
      "moderation_categories",
      "moderation_advisory",
      "moderated_at",
      "storage_key",
      "flux-1-schnell",
    ]) {
      expect(json).not.toContain(forbidden);
    }
    expect(pub.media[0]).toEqual({
      id: "media_rich",
      width: 800,
      height: 600,
      position: 2,
      mime_type: "image/webp",
      size_bytes: 12345,
      created_at: "2026-12-14T10:00:00.000Z",
    });
  });

  it("parses legacy snapshots without the new keys and still strips publicly", () => {
    const legacy = {
      title: "Горнятко",
      media: [
        {
          id: "media_old",
          storage_key: "listings/old.webp",
          mime_type: "image/webp",
          width: 10,
          height: 10,
          size_bytes: 10,
          position: 0,
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
    };
    const parsed = parseApprovedListingSnapshot(legacy);
    expect(parsed).not.toBeNull();
    const pub = publicApprovedListingSnapshot(parsed!);
    expect(pub.media[0]).toMatchObject({ id: "media_old" });
    expect(JSON.stringify(pub)).not.toContain("storage_key");
    // Creating a fresh snapshot from a legacy row defaults the new fields.
    const recreated = createApprovedListingSnapshot(listingRow, [
      legacy.media[0] as Record<string, unknown>,
    ]);
    expect(recreated.media[0]).toMatchObject({
      source: "upload",
      moderation_status: "ok",
      generation_model: null,
      moderation_categories: null,
    });
  });
});

describe("presentListings mediaAudience", () => {
  const service = {
    listListingMedias: vi.fn(async () => [richMediaRow]),
    listModerationDecisions: vi.fn(async () => []),
  };

  it("defaults to public and strips generation/moderation fields", async () => {
    const [presented] = await presentListings(
      [
        {
          id: listingId,
          title: "Горнятко",
          current_approved_media: [richMediaRow],
        },
      ],
      service,
    );
    expect(presented?.media[0]).not.toHaveProperty("source");
    expect(JSON.stringify(presented)).not.toContain("flux-1-schnell");
    expect(JSON.stringify(presented)).not.toContain("moderation_status");
  });

  it("vendor audience includes advisory fields but not admin detail", async () => {
    const [presented] = await presentListings(
      [{ id: listingId, title: "Горнятко" }],
      service,
      { mediaAudience: "vendor" },
    );
    expect(presented?.media[0]).toMatchObject({
      source: "generated",
      moderation_status: "flagged",
    });
    expect(presented?.media[0]).not.toHaveProperty("generation_model");
    expect(presented?.media[0]).not.toHaveProperty("moderation_categories");
  });

  it("admin audience includes generation model and moderation detail", async () => {
    const [presented] = await presentListings(
      [{ id: listingId, title: "Горнятко" }],
      service,
      { mediaAudience: "admin" },
    );
    expect(presented?.media[0]).toMatchObject({
      source: "generated",
      generation_model: "@cf/black-forest-labs/flux-1-schnell",
      moderation_status: "flagged",
      moderated_at: "2026-12-14T10:01:00.000Z",
    });
  });
});

describe("attachListingMedia persists generation/moderation fields", () => {
  it("stores new columns and audits source/moderation_status without secrets", async () => {
    const { service, tx } = buildService("draft");
    await callProtected(
      service,
      "attachListingMedia_",
      {
        ...attachInput,
        source: "generated",
        generationModel: "@cf/black-forest-labs/flux-1-schnell",
        moderationStatus: "flagged",
        moderationCategories: [
          { category: "sexual", score: 0.61, flagged: true },
        ],
        moderationAdvisory: "Фото варто перевірити.",
        moderatedAt: "2026-12-14T10:01:00.000Z",
      },
      tx,
    );
    expect(service["createListingMedias"]).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "generated",
        generation_model: "@cf/black-forest-labs/flux-1-schnell",
        moderation_status: "flagged",
        moderation_categories: [
          { category: "sexual", score: 0.61, flagged: true },
        ],
        moderation_advisory: "Фото варто перевірити.",
        moderated_at: new Date("2026-12-14T10:01:00.000Z"),
      }),
      tx,
    );
    const audits = auditCalls(service);
    expect(audits[0]).toMatchObject({
      action: "listing_media.uploaded",
      payload: {
        media_id: "media_new",
        size_bytes: 123,
        source: "generated",
        moderation_status: "flagged",
      },
    });
    expect(JSON.stringify(audits)).not.toContain("prompt");
    expect(JSON.stringify(audits)).not.toContain("preview_token");
  });

  it("defaults to upload/ok when generation fields are absent", async () => {
    const { service, tx } = buildService("draft");
    await callProtected(service, "attachListingMedia_", attachInput, tx);
    expect(service["createListingMedias"]).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "upload",
        generation_model: null,
        moderation_status: "ok",
        moderation_categories: null,
        moderation_advisory: null,
        moderated_at: null,
      }),
      tx,
    );
  });
});
