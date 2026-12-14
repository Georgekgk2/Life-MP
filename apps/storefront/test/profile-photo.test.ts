import { describe, expect, it } from "vitest";

import {
  getArtisanInitials,
  getCabinetProfilePhotoUrl,
  getPublicArtisanPhotoUrl,
} from "../src/lib/profile-photo";
import { getPhotoTypeError, tooLargeMessage } from "../src/lib/photo-file";

describe("profile photo urls", () => {
  it("builds the public showcase proxy path", () => {
    expect(getPublicArtisanPhotoUrl("olha-honchar", "ph_1")).toBe(
      "/showcase/api/artisans/olha-honchar/photo/ph_1",
    );
  });

  it("escapes unsafe path characters", () => {
    expect(getPublicArtisanPhotoUrl("a/b", "x?y")).toBe(
      "/showcase/api/artisans/a%2Fb/photo/x%3Fy",
    );
  });

  it("uses the photo id as a cache-buster in the cabinet preview", () => {
    expect(getCabinetProfilePhotoUrl("/artisan/api", "p2")).toBe(
      "/artisan/api/profile/photo/content?v=p2",
    );
  });
});

describe("getArtisanInitials", () => {
  it("takes up to two capital initials", () => {
    expect(getArtisanInitials("олена  Коваль Петрівна")).toBe("ОК");
    expect(getArtisanInitials("Майстерня")).toBe("М");
  });

  it("skips leading punctuation and handles empty names", () => {
    expect(getArtisanInitials("«Лайф» студія")).toBe("ЛС");
    expect(getArtisanInitials("   ")).toBe("");
  });
});

describe("profile photo client checks", () => {
  const limits = { mime_types: ["image/jpeg", "image/png", "image/webp"] };

  it("accepts allowed types and rejects others", () => {
    const ok = new File(["x"], "a.png", { type: "image/png" });
    const gif = new File(["x"], "a.gif", { type: "image/gif" });
    expect(getPhotoTypeError(ok, limits)).toBeNull();
    expect(getPhotoTypeError(gif, limits)).toMatch(/не підтримується/);
  });

  it("mentions the size limit in megabytes", () => {
    expect(tooLargeMessage(8 * 1024 * 1024)).toContain("8");
  });
});
