import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadArtisanAiHidden,
  saveArtisanAiHidden,
} from "../src/lib/artisan-ai-visibility";

describe("artisan AI visibility preference", () => {
  const values = new Map<string, string>();

  beforeEach(() => {
    values.clear();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("is shown by default and persists independently for each artisan", () => {
    expect(loadArtisanAiHidden("artisan one")).toBe(false);
    saveArtisanAiHidden("artisan one", true);
    expect(loadArtisanAiHidden("artisan one")).toBe(true);
    expect(loadArtisanAiHidden("artisan two")).toBe(false);
  });

  it("restores the preference when re-enabled", () => {
    saveArtisanAiHidden("artisan", true);
    saveArtisanAiHidden("artisan", false);
    expect(loadArtisanAiHidden("artisan")).toBe(false);
  });

  it("fails open when browser storage is unavailable", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("storage disabled");
        },
        setItem: () => {
          throw new Error("storage disabled");
        },
        removeItem: () => {
          throw new Error("storage disabled");
        },
      },
    });
    expect(loadArtisanAiHidden("artisan")).toBe(false);
    expect(() => saveArtisanAiHidden("artisan", true)).not.toThrow();
  });
});
