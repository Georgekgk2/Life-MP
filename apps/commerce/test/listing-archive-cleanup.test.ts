import { describe, expect, it, vi } from "vitest";

vi.mock("../src/links/catalog-listing-product.js", () => ({
  default: { entryPoint: "catalog_listing_product" },
}));
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  cleanupArchivedListing,
  findLinkedProductIds,
  recordArchiveCleanupOutcome,
} from "../src/modules/marketplace/listing-archive-cleanup.js";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";
import {
  loadAutomatedFlags,
  pickAutomatedFlags,
} from "../src/api/admin/marketplace/listings/route.js";

function scopeWith(services: Record<string, unknown>) {
  const logger = { warn: vi.fn() };
  return {
    logger,
    scope: {
      resolve: (key: string) =>
        key === ContainerRegistrationKeys.LOGGER ? logger : services[key],
    } as never,
  };
}

describe("cleanupArchivedListing", () => {
  it("removes every stored photo and soft-deletes the linked product", async () => {
    const deleteFiles = vi.fn().mockResolvedValue(undefined);
    const getAsBuffer = vi.fn().mockRejectedValue(
      Object.assign(new Error("not found"), {
        name: "NoSuchKey",
        $metadata: { httpStatusCode: 404 },
      }),
    );
    const softDeleteProducts = vi.fn().mockResolvedValue(undefined);
    const { scope, logger } = scopeWith({
      [Modules.FILE]: { deleteFiles, getAsBuffer },
      [Modules.PRODUCT]: { softDeleteProducts },
    });

    const result = await cleanupArchivedListing(scope, {
      listingId: "lst_1",
      storageKeys: ["listings/a.webp", "listings/b.webp"],
      productIds: ["prod_1"],
    });

    expect(deleteFiles.mock.calls).toEqual([
      ["listings/a.webp"],
      ["listings/b.webp"],
    ]);
    expect(softDeleteProducts).toHaveBeenCalledWith(["prod_1"]);
    expect(result).toEqual({
      removedObjects: 2,
      failedObjects: 0,
      verifiedAbsentObjects: 2,
      remainingObjects: 0,
      unverifiedObjects: 0,
      archivedProducts: 1,
      failedProducts: 0,
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("keeps going after a storage failure and never throws", async () => {
    const deleteFiles = vi
      .fn()
      .mockRejectedValueOnce(new Error("secret bucket detail"))
      .mockResolvedValueOnce(undefined);
    const getAsBuffer = vi.fn().mockRejectedValue(new Error("unavailable"));
    const softDeleteProducts = vi.fn().mockRejectedValue(new TypeError("x"));
    const { scope, logger } = scopeWith({
      [Modules.FILE]: { deleteFiles, getAsBuffer },
      [Modules.PRODUCT]: { softDeleteProducts },
    });

    const result = await cleanupArchivedListing(scope, {
      listingId: "lst_1",
      storageKeys: ["listings/a.webp", "listings/b.webp"],
      productIds: ["prod_1"],
    });

    expect(result).toEqual({
      removedObjects: 1,
      failedObjects: 1,
      verifiedAbsentObjects: 0,
      remainingObjects: 0,
      unverifiedObjects: 2,
      archivedProducts: 0,
      failedProducts: 1,
    });
    const messages = logger.warn.mock.calls.map(([message]) => message);
    expect(messages).toHaveLength(2);
    expect(messages.join(" ")).not.toContain("secret bucket detail");
  });

  it("reports a readable object as remaining after a successful delete call", async () => {
    const deleteFiles = vi.fn().mockResolvedValue(undefined);
    const getAsBuffer = vi.fn().mockResolvedValue(Buffer.from("still present"));
    const { scope } = scopeWith({
      [Modules.FILE]: { deleteFiles, getAsBuffer },
    });
    await expect(
      cleanupArchivedListing(scope, {
        listingId: "lst_1",
        storageKeys: ["listings/a.webp"],
        productIds: [],
      }),
    ).resolves.toMatchObject({
      removedObjects: 1,
      failedObjects: 0,
      remainingObjects: 1,
      unverifiedObjects: 0,
      verifiedAbsentObjects: 0,
    });
  });

  it("does nothing when there is nothing to clean", async () => {
    const { scope } = scopeWith({});
    await expect(
      cleanupArchivedListing(scope, {
        listingId: "lst_1",
        storageKeys: [],
        productIds: [],
      }),
    ).resolves.toEqual({
      removedObjects: 0,
      failedObjects: 0,
      verifiedAbsentObjects: 0,
      remainingObjects: 0,
      unverifiedObjects: 0,
      archivedProducts: 0,
      failedProducts: 0,
    });
  });
});

describe("findLinkedProductIds", () => {
  it("returns unique product ids from the listing link", async () => {
    const graph = vi.fn().mockResolvedValue({
      data: [{ product_id: "prod_1" }, { product_id: "prod_1" }, {}],
    });
    const { scope } = scopeWith({
      [ContainerRegistrationKeys.QUERY]: { graph },
    });
    await expect(findLinkedProductIds(scope, "lst_1")).resolves.toEqual({
      productIds: ["prod_1"],
      lookupFailed: false,
    });
    expect(graph.mock.calls[0]?.[0]).toMatchObject({
      fields: ["product_id"],
      filters: { catalog_listing_id: "lst_1" },
    });
  });

  it("reports a failed lookup instead of throwing", async () => {
    const graph = vi.fn().mockRejectedValue(new Error("down"));
    const { scope, logger } = scopeWith({
      [ContainerRegistrationKeys.QUERY]: { graph },
    });
    await expect(findLinkedProductIds(scope, "lst_1")).resolves.toEqual({
      productIds: [],
      lookupFailed: true,
    });
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});

describe("recordArchiveCleanupOutcome", () => {
  const result = {
    removedObjects: 1,
    failedObjects: 2,
    verifiedAbsentObjects: 0,
    remainingObjects: 1,
    unverifiedObjects: 2,
    archivedProducts: 0,
    failedProducts: 1,
  };

  it("writes the actual cleanup counts as a vendor-scoped audit event", async () => {
    const createAuditEvents = vi.fn().mockResolvedValue({});
    const { scope, logger } = scopeWith({
      [MARKETPLACE_MODULE]: { createAuditEvents },
    });

    await recordArchiveCleanupOutcome(scope, {
      listingId: "lst_1",
      vendorId: "vendor_1",
      actorId: "member_1",
      result,
      productLookupFailed: true,
    });

    expect(createAuditEvents).toHaveBeenCalledWith({
      actor_id: "member_1",
      actor_type: "vendor_member",
      action: "listing_archive_cleanup",
      tenant_id: "vendor_1",
      listing_id: "lst_1",
      payload: {
        removed_objects: 1,
        failed_objects: 2,
        verified_absent_objects: 0,
        remaining_objects: 1,
        unverified_objects: 2,
        archived_products: 0,
        failed_products: 1,
        failed_product_lookup: true,
      },
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("never throws when the audit write fails and keeps error text out of logs", async () => {
    const createAuditEvents = vi
      .fn()
      .mockRejectedValue(new Error("db secret detail"));
    const { scope, logger } = scopeWith({
      [MARKETPLACE_MODULE]: { createAuditEvents },
    });

    await expect(
      recordArchiveCleanupOutcome(scope, {
        listingId: "lst_1",
        vendorId: "vendor_1",
        actorId: "member_1",
        result,
        productLookupFailed: false,
      }),
    ).resolves.toBeUndefined();
    const messages = logger.warn.mock.calls.map(([message]) => message);
    expect(messages).toHaveLength(1);
    expect(messages.join(" ")).not.toContain("db secret detail");
  });
});

describe("pickAutomatedFlags", () => {
  const listings = [
    { id: "lst_1", submitted_at: "2026-12-13T10:00:00.000Z" },
    { id: "lst_2", submitted_at: "2026-12-13T10:00:00.000Z" },
  ];

  it("keeps the newest flag of the current submission only", () => {
    const flags = pickAutomatedFlags(listings, [
      {
        listing_id: "lst_1",
        created_at: "2026-12-13T09:00:00.000Z",
        payload: { reasons: ["стара причина"], risk_level: "high" },
      },
      {
        listing_id: "lst_1",
        created_at: "2026-12-13T10:00:05.000Z",
        payload: { reasons: ["медичне твердження"], risk_level: "low" },
      },
      {
        listing_id: "lst_2",
        created_at: "2026-12-13T09:59:59.000Z",
        payload: { reasons: ["попереднє подання"] },
      },
    ]);
    expect(flags.get("lst_1")).toEqual({
      reasons: ["медичне твердження"],
      risk_level: "low",
      created_at: "2026-12-13T10:00:05.000Z",
    });
    expect(flags.has("lst_2")).toBe(false);
  });

  it("drops non-text reasons and caps their number and length", () => {
    const flags = pickAutomatedFlags(listings, [
      {
        listing_id: "lst_1",
        created_at: new Date("2026-12-13T10:01:00.000Z"),
        payload: {
          reasons: [42, " ", "x".repeat(500), "a", "b", "c", "d", "e"],
        },
      },
    ]);
    const flag = flags.get("lst_1");
    expect(flag?.reasons).toHaveLength(5);
    expect(flag?.reasons[0]).toHaveLength(240);
    expect(flag?.risk_level).toBeNull();
  });

  it("shows no flag when the listing has no current submission", () => {
    const flags = pickAutomatedFlags(
      [{ id: "lst_3", submitted_at: null }],
      [
        {
          listing_id: "lst_3",
          created_at: "2026-12-13T10:00:05.000Z",
          payload: { reasons: ["рішення вже ухвалено"] },
        },
      ],
    );
    expect(flags.size).toBe(0);
  });
});

describe("loadAutomatedFlags", () => {
  it("reads the newest flag of each submitted listing with its own bounded query", async () => {
    const listAuditEvents = vi.fn(async (filter: Record<string, unknown>) =>
      filter["listing_id"] === "lst_1"
        ? [
            {
              listing_id: "lst_1",
              created_at: "2026-12-13T10:00:05.000Z",
              payload: { reasons: ["медичне твердження"] },
            },
          ]
        : [],
    );
    const listings = [
      { id: "lst_1", submitted_at: "2026-12-13T10:00:00.000Z" },
      { id: "lst_2", submitted_at: new Date("2026-12-13T11:00:00.000Z") },
      { id: "lst_3", submitted_at: null },
    ];

    const flags = await loadAutomatedFlags({ listAuditEvents }, listings);

    expect(listAuditEvents).toHaveBeenCalledTimes(2);
    expect(listAuditEvents).toHaveBeenCalledWith(
      {
        listing_id: "lst_2",
        action: "auto_moderation_flagged",
        created_at: { $gte: new Date("2026-12-13T11:00:00.000Z") },
      },
      {
        select: ["listing_id", "payload", "created_at"],
        order: { created_at: "DESC" },
        take: 1,
      },
    );
    expect([...flags.keys()]).toEqual(["lst_1"]);
  });

  it("caps parallel lookups for a full page", async () => {
    let active = 0;
    let peak = 0;
    const listAuditEvents = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return [];
    });
    const listings = Array.from({ length: 100 }, (_, index) => ({
      id: `lst_${index}`,
      submitted_at: "2026-12-13T10:00:00.000Z",
    }));

    await loadAutomatedFlags({ listAuditEvents }, listings);

    expect(listAuditEvents).toHaveBeenCalledTimes(100);
    expect(peak).toBeLessThanOrEqual(10);
  });
});
