import type { MedusaRequest } from "@medusajs/framework/http";
import type { IFileModuleService, Logger } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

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
  removedObjects: number;
  failedObjects: number;
  archivedProducts: number;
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

/** Product ids linked to the listing. Read before the listing is archived. */
export async function findLinkedProductIds(
  scope: Scope,
  listingId: string,
): Promise<string[]> {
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
    return [
      ...new Set(
        data
          .map((row) => row["product_id"])
          .filter((id): id is string => typeof id === "string" && id !== ""),
      ),
    ];
  } catch (error) {
    warn(
      scope,
      `product lookup failed for listing ${listingId} (${errorName(error)})`,
    );
    return [];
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
    archivedProducts: 0,
  };

  if (input.storageKeys.length) {
    const files = scope.resolve(Modules.FILE) as IFileModuleService;
    for (const key of input.storageKeys) {
      try {
        await files.deleteFiles(key);
        result.removedObjects += 1;
      } catch (error) {
        result.failedObjects += 1;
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
      warn(
        scope,
        `product soft delete failed for listing ${input.listingId} (${errorName(error)})`,
      );
    }
  }

  return result;
}
