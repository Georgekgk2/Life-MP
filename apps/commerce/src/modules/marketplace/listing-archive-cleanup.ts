import type { MedusaRequest } from "@medusajs/framework/http";
import type { IFileModuleService, Logger } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { MARKETPLACE_MODULE } from "./constants.js";

type Scope = MedusaRequest["scope"];

type QueryService = {
  graph: (input: {
    entity: string;
    fields: string[];
    filters: Record<string, unknown>;
  }) => Promise<{ data: Record<string, unknown>[] }>;
};

type ProductSoftDeleteService = {
  softDeleteProducts: (ids: string[]) => Promise<unknown>;
};

export type ArchivedListingCleanupResult = {
  /** Number of delete calls that resolved; this is not proof of physical absence. */
  removedObjects: number;
  failedObjects: number;
  verifiedAbsentObjects: number;
  remainingObjects: number;
  unverifiedObjects: number;
  archivedProducts: number;
  failedProducts: number;
};

export type LinkedProductLookup = {
  productIds: string[];
  /** True when the link lookup failed, so a linked product may survive. */
  lookupFailed: boolean;
};

type AuditEventWriter = {
  createAuditEvents: (data: Record<string, unknown>) => Promise<unknown>;
};

/** Best-effort warning: cleanup must never fail because logging failed. */
function warn(scope: Scope, message: string): void {
  const line = `[listing-archive] ${message}`;
  try {
    const logger = scope.resolve(ContainerRegistrationKeys.LOGGER) as
      Logger | undefined;
    if (typeof logger?.warn === "function") {
      logger.warn(line);
      return;
    }
  } catch {
    // Fall through to the console when no logger is registered.
  }
  console.warn(line);
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

function isStorageObjectNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    name?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  return (
    candidate.name === "NoSuchKey" &&
    candidate.$metadata?.httpStatusCode === 404
  );
}

/** Product ids linked to the listing. Read before the listing is archived. */
export async function findLinkedProductIds(
  scope: Scope,
  listingId: string,
): Promise<LinkedProductLookup> {
  try {
    // Loaded lazily: defining the link needs the running module graph.
    const { default: CatalogListingProductLink } =
      await import("../../links/catalog-listing-product.js");
    const query = scope.resolve(
      ContainerRegistrationKeys.QUERY,
    ) as unknown as QueryService;
    const { data } = await query.graph({
      entity: CatalogListingProductLink.entryPoint,
      fields: ["product_id"],
      filters: { catalog_listing_id: listingId },
    });
    const productIds = [
      ...new Set(
        data
          .map((row) => row["product_id"])
          .filter((id): id is string => typeof id === "string" && id !== ""),
      ),
    ];
    return { productIds, lookupFailed: false };
  } catch (error) {
    warn(
      scope,
      `product lookup failed for listing ${listingId} (${errorName(error)})`,
    );
    return { productIds: [], lookupFailed: true };
  }
}

/**
 * Runs after the archive transaction commits. Removes stored photos and
 * soft-deletes the hidden Medusa product. Failures are logged, never thrown:
 * the listing is already archived and the artisan's request has succeeded.
 */
export async function cleanupArchivedListing(
  scope: Scope,
  input: { listingId: string; storageKeys: string[]; productIds: string[] },
): Promise<ArchivedListingCleanupResult> {
  const result: ArchivedListingCleanupResult = {
    removedObjects: 0,
    failedObjects: 0,
    verifiedAbsentObjects: 0,
    remainingObjects: 0,
    unverifiedObjects: 0,
    archivedProducts: 0,
    failedProducts: 0,
  };

  if (input.storageKeys.length) {
    const files = scope.resolve(Modules.FILE) as IFileModuleService;
    for (const key of input.storageKeys) {
      try {
        await files.deleteFiles(key);
        result.removedObjects += 1;
        try {
          await files.getAsBuffer(key);
          result.remainingObjects += 1;
          warn(
            scope,
            `storage object still readable after delete for listing ${input.listingId}`,
          );
        } catch (error) {
          if (isStorageObjectNotFound(error)) {
            result.verifiedAbsentObjects += 1;
          } else {
            // Auth, network, and provider failures do not prove absence.
            result.unverifiedObjects += 1;
          }
        }
      } catch (error) {
        result.failedObjects += 1;
        result.unverifiedObjects += 1;
        warn(
          scope,
          `storage delete failed for listing ${input.listingId} (${errorName(error)})`,
        );
      }
    }
  }

  if (input.productIds.length) {
    try {
      const products = scope.resolve(
        Modules.PRODUCT,
      ) as unknown as ProductSoftDeleteService;
      await products.softDeleteProducts(input.productIds);
      result.archivedProducts = input.productIds.length;
    } catch (error) {
      result.failedProducts = input.productIds.length;
      warn(
        scope,
        `product soft delete failed for listing ${input.listingId} (${errorName(error)})`,
      );
    }
  }

  return result;
}

/**
 * Durable record of what the post-commit cleanup actually did, so support can
 * find leftovers without server logs. Counts only: no storage keys, product
 * ids or error text. Best-effort: the archive itself has already succeeded.
 */
export async function recordArchiveCleanupOutcome(
  scope: Scope,
  input: {
    listingId: string;
    vendorId: string;
    actorId: string;
    result: ArchivedListingCleanupResult;
    productLookupFailed: boolean;
  },
): Promise<void> {
  try {
    const marketplace = scope.resolve(MARKETPLACE_MODULE) as AuditEventWriter;
    await marketplace.createAuditEvents({
      actor_id: input.actorId,
      actor_type: "vendor_member",
      action: "listing_archive_cleanup",
      tenant_id: input.vendorId,
      listing_id: input.listingId,
      payload: {
        removed_objects: input.result.removedObjects,
        failed_objects: input.result.failedObjects,
        verified_absent_objects: input.result.verifiedAbsentObjects,
        remaining_objects: input.result.remainingObjects,
        unverified_objects: input.result.unverifiedObjects,
        archived_products: input.result.archivedProducts,
        failed_products: input.result.failedProducts,
        failed_product_lookup: input.productLookupFailed,
      },
    });
  } catch (error) {
    warn(
      scope,
      `cleanup audit failed for listing ${input.listingId} (${errorName(error)})`,
    );
  }
}
