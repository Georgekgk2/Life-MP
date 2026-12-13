import { describe, expect, it } from "vitest";
import {
  findUniqueVariantIndex,
  isInquiryQuote,
} from "../src/showcase/buyer-state";
import { resolveGallerySelection } from "../src/showcase/listing-gallery";

describe("showcase buyer state", () => {
  it("matches a preserved variant by trimmed label after reorder", () => {
    expect(
      findUniqueVariantIndex("  30 мл  ", [
        { label: "10 мл" },
        { label: "30 мл" },
      ]),
    ).toBe(1);
  });

  it("requires a fresh choice when a preserved variant is missing or ambiguous", () => {
    expect(findUniqueVariantIndex("30 мл", [{ label: "10 мл" }])).toBeNull();
    expect(
      findUniqueVariantIndex("30 мл", [
        { label: "30 мл" },
        { label: " 30 мл " },
      ]),
    ).toBeNull();
  });

  it("accepts only normalized commerce quote shapes and bounds", () => {
    expect(
      isInquiryQuote({ variant_index: 1, label: " 30 мл ", price_uah: 500 }),
    ).toBe(true);
    expect(
      isInquiryQuote({ variant_index: -1, label: "30 мл", price_uah: 500 }),
    ).toBe(false);
    expect(
      isInquiryQuote({ variant_index: 0, label: "30 мл", price_uah: 1.5 }),
    ).toBe(false);
    expect(
      isInquiryQuote({ variant_index: null, label: "30 мл", price_uah: 500 }),
    ).toBe(false);
  });

  it("keeps gallery selection by photo identity and falls back after removal", () => {
    const media = [{ id: "photo-b" }, { id: "photo-a" }];
    expect(resolveGallerySelection("photo-a", media)).toMatchObject({
      activeIndex: 1,
      selectedPhotoId: "photo-a",
    });
    expect(resolveGallerySelection("photo-removed", media)).toMatchObject({
      activeIndex: 0,
      selectedPhotoId: "photo-b",
    });
    expect(resolveGallerySelection("photo-a", [])).toMatchObject({
      activeIndex: 0,
      active: null,
      selectedPhotoId: null,
    });
  });
});
