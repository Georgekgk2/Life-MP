import { isPublicContacts, validContact } from "@life/types";

describe("@life/types Jest module resolution", () => {
  it("loads contact validators through the commerce Jest transform", () => {
    expect(validContact("telegram", "craft_ua")).toBe(true);
    expect(
      isPublicContacts({ primary: "telegram", telegram: "craft_ua" }),
    ).toBe(true);
  });
});
