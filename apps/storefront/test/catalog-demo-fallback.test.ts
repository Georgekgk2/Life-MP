import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StorefrontCatalogSnapshot } from "@life/types";

import {
  getCatalogSnapshot,
  getDemoFixtureSnapshot,
  resolveCatalogView,
  type CatalogReadResult,
} from "../src/catalog/server";

const ENV_KEYS = [
  "NODE_ENV",
  "LIFE_RUNTIME_ENV",
  "CATALOG_SOURCE",
  "ALLOW_PUBLIC_DEMO_CATALOG",
  "ALLOW_SYNTHETIC_CATALOG",
  "MEDUSA_BACKEND_URL",
] as const;

const UNAVAILABLE: CatalogReadResult = {
  kind: "unavailable",
  source: "medusa",
  reason: "missing_configuration",
};

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || (ENV_KEYS as readonly string[]).includes(key)) {
      continue;
    }
    next[key] = value;
  }
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      next[key] = value;
    }
  }
  process.env = next as unknown as NodeJS.ProcessEnv;
}

const liveSnapshot: StorefrontCatalogSnapshot = {
  source: "medusa",
  categories: [],
  products: [],
};

describe("demo catalog view fallback", () => {
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("keeps the live snapshot behaviour first when the catalog is ready", () => {
    setEnv({ NODE_ENV: "production", CATALOG_SOURCE: "fixtures" });

    const view = resolveCatalogView({
      kind: "ready",
      snapshot: liveSnapshot,
    });

    expect(view.kind).toBe("ready");
    if (view.kind === "ready") {
      expect(view.origin).toBe("live");
      expect(view.snapshot).toBe(liveSnapshot);
    }
  });

  it("falls back to priced demo fixtures in public-demo when the snapshot is not ready", async () => {
    // Reproduces the reported defect: public-demo runtime without the
    // ALLOW_PUBLIC_DEMO_CATALOG flag, so getCatalogSnapshot stays unavailable.
    setEnv({
      NODE_ENV: "production",
      LIFE_RUNTIME_ENV: "public-demo",
      CATALOG_SOURCE: "fixtures",
    });

    const raw = await getCatalogSnapshot();
    expect(raw.kind).toBe("unavailable");

    const view = resolveCatalogView(raw);
    expect(view.kind).toBe("ready");
    if (view.kind === "ready") {
      expect(view.origin).toBe("demo-fixtures");
      expect(view.snapshot.categories.length).toBe(6);
      expect(view.snapshot.products.length).toBe(48);
      expect(view.snapshot.products.every((p) => p.priceUah > 0)).toBe(true);
      expect(view.snapshot.products.every((p) => p.isSynthetic)).toBe(true);
    }
  });

  it("falls back in a development runtime when the snapshot is not ready", () => {
    setEnv({
      NODE_ENV: "development",
      LIFE_RUNTIME_ENV: "public-demo",
      CATALOG_SOURCE: "fixtures",
    });

    const view = resolveCatalogView(UNAVAILABLE);
    expect(view.kind).toBe("ready");
    if (view.kind === "ready") {
      expect(view.origin).toBe("demo-fixtures");
      expect(view.snapshot.products.length).toBe(48);
    }
  });

  it("applies the related-product slug filter to the demo fallback", () => {
    setEnv({
      NODE_ENV: "test",
      LIFE_RUNTIME_ENV: "public-demo",
      CATALOG_SOURCE: "fixtures",
    });

    const slugs = ["futbolka-svitlo", "shoper-razom"];
    const view = resolveCatalogView(UNAVAILABLE, (product) =>
      slugs.includes(product.slug),
    );

    expect(view.kind).toBe("ready");
    if (view.kind === "ready") {
      expect(view.origin).toBe("demo-fixtures");
      expect(view.snapshot.products.length).toBe(2);
      expect(view.snapshot.products.every((p) => p.priceUah > 0)).toBe(true);
      expect(view.snapshot.products.map((p) => p.slug)).toEqual(
        expect.arrayContaining(slugs),
      );
    }
  });

  it("stays fail-closed on a real production runtime with CATALOG_SOURCE=fixtures", () => {
    setEnv({
      NODE_ENV: "production",
      LIFE_RUNTIME_ENV: "production",
      CATALOG_SOURCE: "fixtures",
    });

    expect(getDemoFixtureSnapshot()).toBeNull();
    expect(resolveCatalogView(UNAVAILABLE)).toEqual(UNAVAILABLE);
  });

  it("stays fail-closed on standard production without an explicit demo runtime", () => {
    setEnv({ NODE_ENV: "production", CATALOG_SOURCE: "fixtures" });

    expect(getDemoFixtureSnapshot()).toBeNull();
    expect(resolveCatalogView(UNAVAILABLE).kind).toBe("unavailable");
  });

  it("never serves demo fixtures when CATALOG_SOURCE=medusa", () => {
    setEnv({
      NODE_ENV: "production",
      LIFE_RUNTIME_ENV: "public-demo",
      CATALOG_SOURCE: "medusa",
    });

    expect(getDemoFixtureSnapshot()).toBeNull();
    expect(resolveCatalogView(UNAVAILABLE).kind).toBe("unavailable");
  });

  it("does not enable the fallback from the implicit CATALOG_SOURCE default", () => {
    setEnv({ NODE_ENV: "test", LIFE_RUNTIME_ENV: "public-demo" });

    expect(getDemoFixtureSnapshot()).toBeNull();
  });
});
