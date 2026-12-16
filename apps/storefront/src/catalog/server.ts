import type {
  StorefrontCatalogProduct,
  StorefrontCatalogSnapshot,
} from "@life/types";
import {
  categories as fixtureCategories,
  products as fixtureProducts,
  people as fixturePeople,
} from "@/fixtures";

export type CatalogReadResult =
  | Readonly<{ kind: "ready"; snapshot: StorefrontCatalogSnapshot }>
  | Readonly<{
      kind: "unavailable";
      source: "medusa";
      reason: "missing_configuration" | "upstream_error" | "invalid_response";
    }>;

function mapFixtureCategories() {
  return fixtureCategories.map((c) => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    description: c.description,
    imageSrc: c.imageSrc,
  }));
}

/**
 * Synthetic fixture products additionally carry the real-listing fields the
 * demo card/detail rendering reads. The shared `@life/types` snapshot type
 * is intentionally not extended here; demo consumers narrow to this shape.
 */
function mapFixtureProducts() {
  return fixtureProducts.map((p) => {
    const person = fixturePeople.find((per) =>
      (per.featuredProductSlugs as readonly string[]).includes(p.slug),
    );
    return {
      id: p.id,
      slug: p.slug,
      categorySlug: p.categorySlug,
      name: p.name,
      description: p.description,
      priceUah: p.priceUah,
      imageSrc: p.imageSrc,
      certificateImageSrc:
        "certificateImageSrc" in p
          ? (p.certificateImageSrc as string)
          : undefined,
      certificateTitle:
        "certificateTitle" in p ? (p.certificateTitle as string) : undefined,
      certifiedProductBadge:
        "certifiedProductBadge" in p
          ? (p.certifiedProductBadge as string)
          : undefined,
      listing_type: p.listing_type,
      duration: "duration" in p ? p.duration : undefined,
      service_formats: "service_formats" in p ? p.service_formats : undefined,
      service_participation:
        "service_participation" in p ? p.service_participation : undefined,
      min_participants:
        "min_participants" in p ? p.min_participants : undefined,
      max_participants:
        "max_participants" in p ? p.max_participants : undefined,
      price_unit: "price_unit" in p ? p.price_unit : undefined,
      provider: {
        handle: person?.slug || "spilnota",
        name: person?.name || "Майстерня спільноти",
        region: person?.region || "Україна",
      },
      isSynthetic: true,
    };
  });
}

export async function getCatalogSnapshot(): Promise<CatalogReadResult> {
  const configuredSource = process.env["CATALOG_SOURCE"];
  const source = configuredSource || "fixtures";
  // Next standalone builds inline NODE_ENV as production. Keep the build in
  // production mode while allowing the E2E server to declare its app runtime
  // explicitly as test without opening the real production catalog path.
  const nodeEnvironment = process.env["NODE_ENV"];
  const runtimeEnvironment = process.env["LIFE_RUNTIME_ENV"] || nodeEnvironment;
  const isTestRuntime = runtimeEnvironment === "test";
  const isPublicDemoRuntime =
    nodeEnvironment === "production" && runtimeEnvironment === "public-demo";
  const isDevelopmentRuntime =
    runtimeEnvironment === "development" && nodeEnvironment !== "production";
  const isProduction =
    nodeEnvironment === "production" && !isTestRuntime && !isPublicDemoRuntime;
  const isLocalOrTest = isDevelopmentRuntime || isTestRuntime;
  const allowSyntheticCatalog =
    process.env["ALLOW_SYNTHETIC_CATALOG"] === "true";
  const allowPublicDemoCatalog =
    process.env["ALLOW_PUBLIC_DEMO_CATALOG"] === "true";

  // Dedicated non-commercial public-demo showcase mode:
  // Strict non-commercial demonstration mode: only when ALL conditions are met:
  // 1. nodeEnvironment === "production"
  // 2. LIFE_RUNTIME_ENV === "public-demo"
  // 3. configuredSource === "fixtures" (must be explicitly configured, no silent fallback)
  // 4. ALLOW_PUBLIC_DEMO_CATALOG === "true"
  // In this mode, static synthetic fixtures are served with isSynthetic: true and demo-only.
  // Medusa backend is never called; commercial catalog fallback stays unavailable.
  if (isPublicDemoRuntime) {
    if (configuredSource !== "fixtures" || !allowPublicDemoCatalog) {
      return {
        kind: "unavailable",
        source: "medusa",
        reason: "missing_configuration",
      };
    }

    const categories = mapFixtureCategories();

    const products = mapFixtureProducts();

    return {
      kind: "ready",
      snapshot: {
        source: "fixtures",
        categories,
        products,
      },
    };
  }

  // Production must never silently serve fixtures or a non-commercial Medusa
  // catalog. Synthetic catalog access is restricted to explicit development/
  // test runs; the production fallback stays unavailable.
  if (
    isProduction ||
    !isLocalOrTest ||
    (source === "medusa" && !allowSyntheticCatalog)
  ) {
    return {
      kind: "unavailable",
      source: "medusa",
      reason: "missing_configuration",
    };
  }
  if (source === "fixtures") {
    const categories = mapFixtureCategories();

    const products = mapFixtureProducts();

    return {
      kind: "ready",
      snapshot: {
        source: "fixtures",
        categories,
        products,
      },
    };
  }

  if (source === "medusa") {
    const backendUrl = process.env["MEDUSA_BACKEND_URL"];
    if (!backendUrl) {
      return {
        kind: "unavailable",
        source: "medusa",
        reason: "missing_configuration",
      };
    }

    try {
      const publishableKey =
        process.env["MEDUSA_PUBLISHABLE_KEY"] ||
        process.env["NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY"];
      const headers: Record<string, string> = {};
      if (publishableKey) {
        headers["x-publishable-api-key"] = publishableKey;
      }

      const response = await fetch(`${backendUrl}/store/catalog`, {
        cache: "no-store",
        headers,
      });
      if (!response.ok) {
        return {
          kind: "unavailable",
          source: "medusa",
          reason: "upstream_error",
        };
      }

      const data = (await response.json()) as StorefrontCatalogSnapshot;
      if (
        !data ||
        data.source !== "medusa" ||
        !Array.isArray(data.categories) ||
        !Array.isArray(data.products)
      ) {
        return {
          kind: "unavailable",
          source: "medusa",
          reason: "invalid_response",
        };
      }

      return {
        kind: "ready",
        snapshot: data,
      };
    } catch {
      return {
        kind: "unavailable",
        source: "medusa",
        reason: "upstream_error",
      };
    }
  }

  return {
    kind: "unavailable",
    source: "medusa",
    reason: "missing_configuration",
  };
}

export async function getCatalogProductsBySlugs(
  slugs: readonly string[],
): Promise<CatalogReadResult> {
  const result = await getCatalogSnapshot();
  if (result.kind === "unavailable") {
    return result;
  }

  const filteredProducts = result.snapshot.products.filter((p) =>
    slugs.includes(p.slug),
  );

  return {
    kind: "ready",
    snapshot: {
      ...result.snapshot,
      products: filteredProducts,
    },
  };
}

export async function getCatalogProductsByProvider(
  providerHandleOrName: string,
): Promise<CatalogReadResult> {
  const result = await getCatalogSnapshot();
  if (result.kind === "unavailable") {
    return result;
  }

  const lowerQuery = providerHandleOrName.toLowerCase();
  const filteredProducts = result.snapshot.products.filter(
    (p) =>
      p.provider?.handle.toLowerCase() === lowerQuery ||
      p.provider?.name.toLowerCase().includes(lowerQuery),
  );

  return {
    kind: "ready",
    snapshot: {
      ...result.snapshot,
      products: filteredProducts,
    },
  };
}

/**
 * Demonstration runtimes in which the static demo fixtures may still be shown
 * when the live catalog snapshot is not available. A real production runtime
 * (`LIFE_RUNTIME_ENV=production`, or `NODE_ENV=production` without an explicit
 * demo/test runtime) is never included, so the commercial catalog stays
 * fail-closed.
 */
const DEMO_FIXTURE_RUNTIMES: ReadonlySet<string> = new Set([
  "public-demo",
  "development",
  "test",
]);

/**
 * Explicit opt-in gate for the demo-fixture view fallback: `CATALOG_SOURCE`
 * must be literally `fixtures` (never the implicit default and never `medusa`)
 * and the active runtime must be in the demonstration/test allowlist, so
 * `LIFE_RUNTIME_ENV=production` (and `NODE_ENV=production` without an explicit
 * demo runtime) always stays fail-closed.
 */
function isExplicitFixtureDemoRuntime(): boolean {
  if (process.env["CATALOG_SOURCE"] !== "fixtures") {
    return false;
  }
  const runtimeEnvironment =
    process.env["LIFE_RUNTIME_ENV"] || process.env["NODE_ENV"] || "";
  return DEMO_FIXTURE_RUNTIMES.has(runtimeEnvironment);
}

/**
 * Static demo snapshot built from `@/fixtures`, or `null` when the active
 * runtime must not serve fixtures. Used only as a presentation fallback so the
 * demo listing surfaces keep showing prices in ₴ when the live snapshot is
 * missing; it never replaces `getCatalogSnapshot` on a real production runtime.
 */
export function getDemoFixtureSnapshot(): StorefrontCatalogSnapshot | null {
  if (!isExplicitFixtureDemoRuntime()) {
    return null;
  }
  return {
    source: "fixtures",
    categories: mapFixtureCategories(),
    products: mapFixtureProducts(),
  };
}

export type CatalogViewResult =
  | Readonly<{
      kind: "ready";
      origin: "live" | "demo-fixtures";
      snapshot: StorefrontCatalogSnapshot;
    }>
  | Readonly<{
      kind: "unavailable";
      source: "medusa";
      reason: "missing_configuration" | "upstream_error" | "invalid_response";
    }>;

/**
 * Pure view-level resolver for the demo listing surfaces. It keeps the live
 * snapshot behaviour first and only when that read is unavailable falls back to
 * the demo fixtures under the explicit demo/test gate above. Kept pure (the
 * caller passes the `getCatalogSnapshot` result) so the demo fallback cannot
 * bypass call-site read handling, caching or test doubles.
 */
export function resolveCatalogView(
  result: CatalogReadResult,
  productFilter?: (product: StorefrontCatalogProduct) => boolean,
): CatalogViewResult {
  if (result.kind === "ready") {
    return { kind: "ready", origin: "live", snapshot: result.snapshot };
  }

  const demoSnapshot = getDemoFixtureSnapshot();
  if (demoSnapshot) {
    return {
      kind: "ready",
      origin: "demo-fixtures",
      snapshot: productFilter
        ? {
            ...demoSnapshot,
            products: demoSnapshot.products.filter(productFilter),
          }
        : demoSnapshot,
    };
  }

  return result;
}
