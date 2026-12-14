import { describe, expect, it } from "vitest";
import {
  isPublicVendorProfilePhotoAllowed,
  toPublicVendorProfilePhoto,
} from "../src/modules/marketplace/listing-media";

const base = {
  photo_id: "photo-1",
  photo_storage_key: "profile/vnd_1/photo-1.webp",
  photo_width: 800,
  photo_height: 800,
};

describe("public workshop profile photo gate", () => {
  it.each(["ok", "flagged"])("serves a %s photo", (status) => {
    const profile = { ...base, photo_moderation_status: status };
    expect(isPublicVendorProfilePhotoAllowed(profile)).toBe(true);
    expect(toPublicVendorProfilePhoto(profile)).toEqual({
      id: "photo-1",
      width: 800,
      height: 800,
    });
  });

  it.each(["hard", "unavailable"])("hides a %s photo", (status) => {
    const profile = { ...base, photo_moderation_status: status };
    expect(isPublicVendorProfilePhotoAllowed(profile)).toBe(false);
    expect(toPublicVendorProfilePhoto(profile)).toBeNull();
  });

  it("hides a photo with no moderation status", () => {
    expect(toPublicVendorProfilePhoto(base)).toBeNull();
    expect(isPublicVendorProfilePhotoAllowed(null)).toBe(false);
  });

  it("never exposes the storage key", () => {
    const pub = toPublicVendorProfilePhoto({
      ...base,
      photo_moderation_status: "ok",
    });
    expect(JSON.stringify(pub)).not.toContain("profile/vnd_1");
  });
});
