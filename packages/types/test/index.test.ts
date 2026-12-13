import { describe, expect, expectTypeOf, it } from "vitest";

import {
  defineFoundationPackageMetadata,
  normalizeBuyerContact,
} from "../src/index";
import type {
  Category,
  CharityProject,
  DemoAvailability,
  Event,
  Partner,
  Person,
  Product,
  Story,
} from "../src/index";

describe("defineFoundationPackageMetadata", () => {
  it("preserves a package name in its metadata", () => {
    expect(defineFoundationPackageMetadata("@life/types")).toEqual({
      name: "@life/types",
      state: "foundation",
    });
  });
});

describe("normalizeBuyerContact", () => {
  it.each([
    ["email", " Buyer.Name+tag@example.ua ", "Buyer.Name+tag@example.ua"],
    ["phone", "(050) 123-45-67", "+380501234567"],
    ["telegram", "@buyer_name", "buyer_name"],
    ["telegram", "t.me/buyer_name", "buyer_name"],
    ["viber", "+1 (202) 555-0101", "+12025550101"],
    ["whatsapp", "050 123 45 67", "+380501234567"],
    ["messenger", "m.me/buyer.name", "buyer.name"],
  ])("normalizes %s contact", (channel, value, expected) => {
    expect(normalizeBuyerContact(channel, value)).toBe(expected);
  });

  it.each([
    ["email", "buyer@example.ua\r\nBcc:attacker@example.ua"],
    ["phone", "+380501234567\n"],
    ["phone", "javascript:alert(1)"],
    ["telegram", "https://evil.example/buyer_name"],
    ["telegram", "t.me/buyer_name?next=evil"],
    ["messenger", "javascript:alert(1)"],
    ["whatsapp", "+1"],
    ["unknown", "buyer"],
  ])("rejects unsafe %s contact", (channel, value) => {
    expect(normalizeBuyerContact(channel, value)).toBeNull();
  });
});

describe("storefront fixture types", () => {
  it("keeps linked identifiers and demo-only availability precise", () => {
    expectTypeOf<DemoAvailability>().toEqualTypeOf<"demo-only">();
    expectTypeOf<Category<"odiah">["slug"]>().toEqualTypeOf<"odiah">();
    expectTypeOf<
      Product<"odiah", "futbolka-svitlo">["categorySlug"]
    >().toEqualTypeOf<"odiah">();
    expectTypeOf<
      Product<"odiah", "futbolka-svitlo">["slug"]
    >().toEqualTypeOf<"futbolka-svitlo">();
    expectTypeOf<Product["priceUah"]>().toEqualTypeOf<number>();
    expectTypeOf<Product["availability"]>().toEqualTypeOf<DemoAvailability>();
    expectTypeOf<
      Person<"futbolka-svitlo", "olena">["featuredProductSlugs"]
    >().toEqualTypeOf<readonly "futbolka-svitlo"[]>();
    expectTypeOf<
      Story<"olena", "futbolka-svitlo">["personSlug"]
    >().toEqualTypeOf<"olena">();
    expectTypeOf<
      Story<"olena", "futbolka-svitlo">["relatedProductSlugs"]
    >().toEqualTypeOf<readonly "futbolka-svitlo"[]>();
    expectTypeOf<Event<"olena">["personSlug"]>().toEqualTypeOf<"olena">();
    expectTypeOf<
      CharityProject<"olena", "partner-svitlo", "futbolka-svitlo">["partnerIds"]
    >().toEqualTypeOf<readonly "partner-svitlo"[]>();
    expectTypeOf<
      CharityProject<
        "olena",
        "partner-svitlo",
        "futbolka-svitlo"
      >["relatedProductSlugs"]
    >().toEqualTypeOf<readonly "futbolka-svitlo"[]>();
    expectTypeOf<Partner<"svitlo">["slug"]>().toEqualTypeOf<"svitlo">();
  });
});
