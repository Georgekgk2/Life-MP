import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearListingDraft,
  loadArtisanPrefs,
  loadListingDraft,
  saveArtisanPrefs,
  saveListingDraft,
  type ArtisanListingDraft,
  type ArtisanPrefs,
} from "../src/lib/artisan-draft-storage";

const vendorId = "vnd-artisan";
const prefs: ArtisanPrefs = {
  type: "service",
  categorySlug: "maisteria",
  serviceFormat: "offline_studio",
  duration: "1.5 год",
};
const draft: ArtisanListingDraft = {
  ...prefs,
  title: "Майстер-клас з гончарства",
  description: "Навчимося працювати з глиною.",
  priceUah: "",
};

describe("artisan draft storage", () => {
  const stored = new Map<string, string>();

  beforeEach(() => {
    stored.clear();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
        removeItem: (key: string) => stored.delete(key),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("saves and loads preferences for only the matching artisan", () => {
    expect(loadArtisanPrefs(vendorId)).toBeNull();
    saveArtisanPrefs(vendorId, prefs);
    expect(loadArtisanPrefs(vendorId)).toEqual(prefs);
    expect(loadArtisanPrefs("another-vendor")).toBeNull();
  });

  it("retains incomplete listing fields and clears only the matching draft", () => {
    saveArtisanPrefs(vendorId, prefs);
    saveListingDraft(vendorId, draft);
    saveListingDraft("another-vendor", draft);
    expect(loadListingDraft(vendorId)).toEqual(draft);
    clearListingDraft(vendorId);
    expect(loadListingDraft(vendorId)).toBeNull();
    expect(loadListingDraft("another-vendor")).toEqual(draft);
    expect(loadArtisanPrefs(vendorId)).toEqual(prefs);
  });

  it("does not restore an empty listing form", () => {
    saveListingDraft(vendorId, draft);
    saveListingDraft(vendorId, {
      type: "product",
      title: " ",
      categorySlug: "",
      description: "",
      priceUah: "",
      serviceFormat: "",
      duration: "",
    });
    expect(loadListingDraft(vendorId)).toBeNull();
  });

  it("ignores invalid JSON and JSON with the wrong shape", () => {
    saveArtisanPrefs(vendorId, prefs);
    saveListingDraft(vendorId, draft);
    for (const key of stored.keys()) {
      stored.set(key, '{"type":');
    }
    expect(loadArtisanPrefs(vendorId)).toBeNull();
    expect(loadListingDraft(vendorId)).toBeNull();

    for (const key of stored.keys()) {
      stored.set(key, JSON.stringify({ ...draft, categorySlug: "unknown" }));
    }
    expect(loadArtisanPrefs(vendorId)).toBeNull();
    expect(loadListingDraft(vendorId)).toBeNull();
  });

  it("does not throw on the server or when browser storage is denied", () => {
    function tryStorageOperations() {
      saveArtisanPrefs(vendorId, prefs);
      saveListingDraft(vendorId, draft);
      clearListingDraft(vendorId);
      expect(loadArtisanPrefs(vendorId)).toBeNull();
      expect(loadListingDraft(vendorId)).toBeNull();
    }

    vi.stubGlobal("window", undefined);
    tryStorageOperations();
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("Storage disabled");
      },
    });
    tryStorageOperations();
  });
});
