import { describe, expect, it } from "vitest";
import type { ShowcaseListing } from "../src/showcase/server";
import { getListingNotice } from "../src/showcase/listing-notices";

function listing(overrides: Partial<ShowcaseListing> = {}): ShowcaseListing {
  return {
    id: "lst_test",
    title: "Послуга",
    description: "Індивідуальна зустріч у затишному просторі.",
    listing_type: "service",
    category_slug: "tilesni-praktyky",
    price_uah: 1000,
    duration: "60 хвилин",
    media: [],
    price_variants: [],
    service_format: null,
    service_formats: [],
    service_participation: null,
    min_participants: null,
    max_participants: null,
    price_unit: null,
    artisan: {
      handle: "maker",
      name: "Майстер",
      summary: null,
      location: null,
    },
    ...overrides,
  };
}

describe("contextual listing notices", () => {
  it("adds a relevant notice for a massage even when variants name it", () => {
    expect(
      getListingNotice(
        listing({
          title: "Відновлення",
          price_variants: [
            {
              label: "Масаж спини",
              description: null,
              price_uah: 1000,
              free: false,
            },
          ],
        }),
      ),
    ).toMatchObject({ kind: "massage" });
  });

  it("includes emergency guidance for an explicitly psychological service", () => {
    expect(
      getListingNotice(listing({ title: "Психологічна консультація" })),
    ).toMatchObject({
      kind: "psychological-service",
      emergencyNumber: "112",
    });
  });

  it.each([
    "Метафоричні асоціативні карти",
    "МАК карти",
    "МАК — карти",
    "МАК-картки",
  ])(
    "recognizes metaphorical card practice without an emergency number: %s",
    (title) => {
      expect(getListingNotice(listing({ title }))).toMatchObject({
        kind: "card-based-practice",
      });
    },
  );

  it("recognizes request-based work with metaphorical cards without labeling the whole service psychological", () => {
    expect(
      getListingNotice(
        listing({
          title: "Банна церемонія",
          description: "Робота з запитом через метафоричні карти.",
        }),
      ),
    ).toMatchObject({
      kind: "card-based-practice",
      text: expect.stringContaining("не є психологічною чи медичною допомогою"),
    });
  });

  it.each([
    "Метафорична мапа маршруту",
    "Метафоричні листівки ручної роботи",
    "Колода метафоричних карт для продажу",
    "Банна церемонія з набором метафоричних карт для покупки",
  ])("does not infer psychological card work from %s", (description) => {
    expect(
      getListingNotice(listing({ title: "Банна церемонія", description })),
    ).toBeNull();
  });

  it.each([
    "Робота з запитом через метафоричні карти",
    "Працюємо з запитами через метафоричні карти",
  ])("matches the request-based card phrasing %s", (description) => {
    expect(
      getListingNotice(listing({ title: "Майстерня", description })),
    ).toMatchObject({
      kind: "card-based-practice",
    });
  });

  it("does not match explicitly excluded request-based card work", () => {
    expect(
      getListingNotice(
        listing({
          title: "Творча зустріч",
          description: "Не працюємо з запитом через метафоричні карти.",
        }),
      ),
    ).toBeNull();
  });

  it("does not classify generic bath, singing, or subconscious descriptions as card work", () => {
    for (const [title, description] of [
      ["Банна церемонія", "Занурення у підсвідомість."],
      ["Співоче коло", "Терапевтична творча сесія."],
    ] as const) {
      expect(getListingNotice(listing({ title, description }))).toBeNull();
    }
  });

  it("prioritizes a psychological service when the listing also mentions massage", () => {
    expect(
      getListingNotice(
        listing({
          title: "Психологічна консультація та масаж",
          price_variants: [
            {
              label: "Масаж спини",
              description: null,
              price_uah: 1000,
              free: false,
            },
          ],
        }),
      ),
    ).toMatchObject({ kind: "psychological-service", emergencyNumber: "112" });
  });

  it.each([
    "МАК-картки",
    "Метафоричні асоціативні карти",
    "Робота з запитом через метафоричні карти",
  ])("never adds an emergency number to card practice: %s", (title) => {
    const notice = getListingNotice(listing({ title }));
    expect(notice?.kind).toBe("card-based-practice");
    expect(notice).not.toHaveProperty("emergencyNumber");
    expect(notice?.text).not.toContain("112");
  });

  it("keeps the emergency number when card work is described as psychological", () => {
    expect(
      getListingNotice(
        listing({
          title: "Психологічна консультація з МАК-картами",
        }),
      ),
    ).toMatchObject({ kind: "psychological-service", emergencyNumber: "112" });
  });

  it("does not add unrelated medical copy to creative or bath practices", () => {
    expect(
      getListingNotice(
        listing({
          title: "Співоче коло",
          description: "Терапевтична творчість.",
        }),
      ),
    ).toBeNull();
    expect(getListingNotice(listing({ title: "Банна церемонія" }))).toBeNull();
  });

  it("ignores explicitly excluded massage and psychological services", () => {
    expect(
      getListingNotice(listing({ title: "Зустріч без масажу" })),
    ).toBeNull();
    expect(
      getListingNotice(
        listing({ title: "Творча зустріч, не є психологічною консультацією" }),
      ),
    ).toBeNull();
    expect(getListingNotice(listing({ title: "Вечір без масажу" }))).toBeNull();
  });

  it("does not add service notices to products", () => {
    expect(
      getListingNotice(listing({ listing_type: "product", title: "Масажер" })),
    ).toBeNull();
    expect(
      getListingNotice(
        listing({
          listing_type: "product",
          title: "Бальзам для лікування болю",
        }),
      ),
    ).toMatchObject({ kind: "health-related-product" });
  });
});
