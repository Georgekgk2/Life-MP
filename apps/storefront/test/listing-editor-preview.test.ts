import { describe, expect, it } from "vitest";

import {
  formatGroupParticipantCount,
  formatListingEditorPrice,
} from "../src/lib/listing-editor-preview";

describe("listing editor preview prices", () => {
  it("matches the listing schema bounds and explicit free-variant rule", () => {
    expect(formatListingEditorPrice("", "base")).toBe("Ціну не вказано");
    expect(formatListingEditorPrice("0", "base")).toBe(
      "Ціна потребує виправлення",
    );
    expect(formatListingEditorPrice("100001", "base")).toBe(
      "Ціна потребує виправлення",
    );
    expect(
      formatListingEditorPrice("100000", "base").replace(/\u00a0/g, " "),
    ).toBe("100 000 ₴");
    expect(formatListingEditorPrice("0", "variant")).toBe(
      "Ціна потребує виправлення",
    );
    expect(formatListingEditorPrice("0", "variant", true)).toBe("Безкоштовно");
    expect(
      formatListingEditorPrice("100000", "variant").replace(/\u00a0/g, " "),
    ).toBe("100 000 ₴");
    expect(formatListingEditorPrice("100001", "variant")).toBe(
      "Ціна потребує виправлення",
    );
    expect(formatListingEditorPrice("100", "variant", true)).toBe(
      "Ціна потребує виправлення",
    );
  });
});

describe("listing editor preview participant count", () => {
  it("hides empty, invalid, or inverted ranges and formats valid bounds", () => {
    expect(formatGroupParticipantCount("", "")).toBe("");
    expect(formatGroupParticipantCount("2", "1")).toBe("");
    expect(formatGroupParticipantCount("0", "6")).toBe("");
    expect(formatGroupParticipantCount("201", "")).toBe("");
    expect(formatGroupParticipantCount("1.5", "6")).toBe("");
    expect(formatGroupParticipantCount("2", "6")).toBe("учасників: 2–6");
    expect(formatGroupParticipantCount("1", "")).toBe("учасників: від 1");
    expect(formatGroupParticipantCount("", "1")).toBe("учасників: до 1");
    expect(formatGroupParticipantCount("4", "4")).toBe("учасників: 4");
  });
});
