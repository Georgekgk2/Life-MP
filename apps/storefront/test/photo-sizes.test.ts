import { describe, expect, it } from "vitest";
import {
  forwardedPhotoWidth,
  photoSrcSet,
  photoUrlWithWidth,
} from "../src/lib/photo-sizes";

describe("reduced photo copies", () => {
  it("offers only copies smaller than the original, then the original", () => {
    expect(photoSrcSet("/p", 800)).toBe(
      "/p?w=160 160w, /p?w=480 480w, /p?w=640 640w, /p 800w",
    );
    expect(photoSrcSet("/p", 120)).toBe("/p 120w");
    expect(photoSrcSet("/p", null)).toBeUndefined();
    expect(photoUrlWithWidth("/p", 160)).toBe("/p?w=160");
  });

  it("forwards a listed width and drops every other query", () => {
    const url = "https://life.test/photo";
    expect(forwardedPhotoWidth(`${url}?w=480&next=1`)).toBe("?w=480");
    for (const query of ["", "?w=", "?w=481", "?w=480%26x=1", "?x=480"]) {
      expect(forwardedPhotoWidth(`${url}${query}`)).toBe("");
    }
  });
});
