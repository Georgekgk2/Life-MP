import { describe, expect, it, vi } from "vitest";

vi.mock("../src/links/catalog-listing-product.js", () => ({
  default: { entryPoint: "catalog_listing_product" },
}));
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  cleanupArchivedListing,
  findLinkedProductIds,
} from "../src/modules/marketplace/listing-archive-cleanup.js";
import { pickAutomatedFlags } from "../src/api/admin/marketplace/listings/route.js";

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
    const softDeleteProducts = vi.fn().mockResolvedValue(undefined);
    const { scope, logger } = scopeWith({
      [Modules.FILE]: { deleteFiles },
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
      archivedProducts: 1,
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("keeps going after a storage failure and never throws", async () => {
    const deleteFiles = vi
      .fn()
      .mockRejectedValueOnce(new Error("secret bucket detail"))
      .mockResolvedValueOnce(undefined);
    const softDeleteProducts = vi.fn().mockRejectedValue(new TypeError("x"));
    const { scope, logger } = scopeWith({
      [Modules.FILE]: { deleteFiles },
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
      archivedProducts: 0,
    });
    const messages = logger.warn.mock.calls.map(([message]) => message);
    expect(messages).toHaveLength(2);
    expect(messages.join(" ")).not.toContain("secret bucket detail");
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
      archivedProducts: 0,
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
    await expect(findLinkedProductIds(scope, "lst_1")).resolves.toEqual([
      "prod_1",
    ]);
    expect(graph.mock.calls[0]?.[0]).toMatchObject({
      fields: ["product_id"],
      filters: { catalog_listing_id: "lst_1" },
    });
  });

  it("returns an empty list when the lookup fails", async () => {
    const graph = vi.fn().mockRejectedValue(new Error("down"));
    const { scope, logger } = scopeWith({
      [ContainerRegistrationKeys.QUERY]: { graph },
    });
    await expect(findLinkedProductIds(scope, "lst_1")).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalledOnce();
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
});
