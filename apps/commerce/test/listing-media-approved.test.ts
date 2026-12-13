import { describe, expect, it, vi } from "vitest";
import MarketplaceModuleService from "../src/modules/marketplace/service";
import {
  assertListingMediaEditable,
  ListingMediaError,
} from "../src/modules/marketplace/listing-media.js";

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
