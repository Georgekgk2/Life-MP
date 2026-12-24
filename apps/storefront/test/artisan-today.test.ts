import { describe, expect, it } from "vitest";
import type { VendorListing } from "../src/lib/artisan-api";
import {
  buildTodayTasks,
  cabinetSectionFromHash,
} from "../src/lib/artisan-today";

const fullProfile = {
  id: "vprof_1",
  display_name: "Олена",
  summary: "Кераміка ручної роботи.",
  location: "Львів",
  photo: { id: "photo_1", width: 100, height: 100 },
  public_contacts: { primary: "telegram" as const, telegram: "potter_ua" },
};

function listing(overrides: Record<string, unknown> = {}): VendorListing {
  return {
    id: "lst_1",
    vendor_id: "vnd_1",
    title: "Чашка",
    description: "Глиняна чашка",
    listing_type: "product",
    category_slug: "dim",
    price_uah: 500,
    duration: null,
    state: "approved",
    media: [{ id: "med_1" }],
    latest_decision: null,
    ...overrides,
  } as unknown as VendorListing;
}

function tasks(overrides: Partial<Parameters<typeof buildTodayTasks>[0]> = {}) {
  return buildTodayTasks({
    listings: [listing()],
    profile: fullProfile,
    unreadMessages: 0,
    photosEnabled: true,
    ...overrides,
  });
}

describe("cabinetSectionFromHash", () => {
  it("knows the four sections, the start section and foreign anchors", () => {
    expect(cabinetSectionFromHash("")).toBe("today");
    expect(cabinetSectionFromHash("#")).toBe("today");
    expect(cabinetSectionFromHash("#listings")).toBe("listings");
    expect(cabinetSectionFromHash("#inquiries")).toBe("inquiries");
    expect(cabinetSectionFromHash("#profile")).toBe("profile");
    expect(cabinetSectionFromHash("#main-content")).toBeNull();
  });
});

describe("buildTodayTasks", () => {
  it("is empty when nothing waits for the artisan", () => {
    expect(tasks()).toEqual([]);
    expect(tasks({ listings: [listing({ state: "under_review" })] })).toEqual(
      [],
    );
  });

  it("puts buyers first, then requested changes, drafts, photos and profile", () => {
    const result = tasks({
      unreadMessages: 2,
      profile: { ...fullProfile, location: " " },
      listings: [
        listing({ id: "lst_bare", title: "Таріль", media: [] }),
        listing({ id: "lst_draft", title: "Глечик", state: "draft" }),
        listing({
          id: "lst_changes",
          title: "Миска",
          state: "changes_requested",
          latest_decision: {
            to_state: "changes_requested",
            rationale: "Варіант №1 — Мала\nДодайте розмір.",
            created_at: null,
          },
        }),
      ],
    });

    expect(result.map(({ id }) => id)).toEqual([
      "inquiries",
      "changes-lst_changes",
      "drafts",
      "photos",
      "profile",
    ]);
    expect(result[1]).toMatchObject({
      title: "Внесіть зміни: «Миска»",
      detail: "Коментар модератора: Додайте розмір.",
      target: { kind: "edit", listingId: "lst_changes" },
    });
    expect(result[2]?.detail).toBe("«Глечик»");
    expect(result[4]?.detail).toBe("Ще не вказано: місто.");
  });

  it("does not show an older decision as the reason for the changes", () => {
    const [task] = tasks({
      listings: [
        listing({
          state: "changes_requested",
          latest_decision: {
            to_state: "approved",
            rationale: "Все добре",
            created_at: null,
          },
        }),
      ],
    });
    expect(task?.detail).toBe("Модератор не залишив пояснення.");
  });

  it("asks a new workshop for the first listing and counts long lists", () => {
    expect(tasks({ listings: [] }).map(({ id }) => id)).toEqual(["create"]);
    const drafts = ["a", "b", "c"].map((id) => listing({ id, state: "draft" }));
    expect(tasks({ listings: drafts })[0]?.detail).toBe("Позицій: 3.");
  });

  it("does not ask for photos while they cannot be added", () => {
    expect(
      tasks({
        photosEnabled: false,
        profile: { ...fullProfile, photo: null },
        listings: [listing({ media: [] })],
      }),
    ).toEqual([]);
  });
});
