import { describe, expect, it, vi } from "vitest";
import { presentListings } from "../src/modules/marketplace/listing-presenter.js";

const emptyListingFields = {
  price_variants: null,
  service_format: null,
  service_formats: null,
  service_participation: null,
  min_participants: null,
  max_participants: null,
  price_unit: null,
};

function mediaRow(id: string, listingId: string, position: number) {
  return {
    id,
    listing_id: listingId,
    vendor_id: "vendor-1",
    storage_key: `listings/secret-${id}.webp`,
    mime_type: "image/webp",
    width: 10,
    height: 20,
    size_bytes: 30,
    position,
    created_at: "2026-12-11T00:00:00.000Z",
    updated_at: "2026-12-11T00:00:00.000Z",
    deleted_at: null,
  };
}

function decisionRow(listingId: string, toState: string) {
  return {
    id: `decision-${toState}`,
    listing_id: listingId,
    reviewer_id: "secret-reviewer",
    from_state: "submitted",
    to_state: toState,
    rationale: "Додайте фото",
    created_at: "2026-12-11T00:00:00.000Z",
  };
}

describe("presentListings", () => {
  it("adds ordered media and the latest decision in two batched queries", async () => {
    const service = {
      listListingMedias: vi.fn(async () => [
        mediaRow("media-1", "listing-1", 0),
        mediaRow("media-2", "listing-1", 1),
      ]),
      // Newest first, as requested from the database.
      listModerationDecisions: vi.fn(async () => [
        decisionRow("listing-1", "changes_requested"),
        decisionRow("listing-1", "under_review"),
      ]),
    };

    const [first, second] = await presentListings(
      [
        { id: "listing-1", title: "Глечик" },
        { id: "listing-2", title: "Миска" },
      ],
      service,
    );

    expect(service.listListingMedias).toHaveBeenCalledTimes(1);
    expect(service.listModerationDecisions).toHaveBeenCalledTimes(1);
    expect(first).toEqual({
      ...emptyListingFields,
      id: "listing-1",
      title: "Глечик",
      published_version: null,
      media: [
        {
          id: "media-1",
          position: 0,
          mime_type: "image/webp",
          width: 10,
          height: 20,
          size_bytes: 30,
          created_at: "2026-12-11T00:00:00.000Z",
        },
        expect.objectContaining({ id: "media-2", position: 1 }),
      ],
      latest_decision: {
        to_state: "changes_requested",
        rationale: "Додайте фото",
        created_at: "2026-12-11T00:00:00.000Z",
      },
    });
    expect(second).toEqual({
      ...emptyListingFields,
      id: "listing-2",
      title: "Миска",
      published_version: null,
      media: [],
      latest_decision: null,
    });
  });

  it("normalizes legacy formats without changing stored multi-select fields", async () => {
    const serviceFields = {
      ...emptyListingFields,
      service_format: "on_site",
      service_formats: ["on_site", "online"],
      service_participation: ["individual", "group"],
      min_participants: 1,
      max_participants: 8,
      price_unit: "per_person",
    };
    const variants = [{ label: "Стандарт", price_uah: 200 }];
    const [legacy, multi, product] = await presentListings(
      [
        { id: "legacy", service_format: "online", service_formats: null },
        { id: "multi", ...serviceFields },
        { id: "product", price_variants: variants },
      ],
      {
        listListingMedias: async () => [],
        listModerationDecisions: async () => [],
      },
    );
    expect(legacy).toMatchObject({
      ...emptyListingFields,
      service_format: "online",
      service_formats: ["online"],
    });
    expect(multi).toMatchObject(serviceFields);
    expect(product).toMatchObject({
      ...emptyListingFields,
      price_variants: variants,
    });
    expect(product?.["price_variants"]).toEqual([
      { label: "Стандарт", price_uah: 200, free: false, description: null },
    ]);
  });

  it("keeps explicit free price variants in the response contract", async () => {
    const [listing] = await presentListings(
      [
        {
          id: "listing-1",
          price_variants: [
            { label: "Безкоштовно", price_uah: 0, free: true },
            { label: "Платно", price_uah: 450, free: false },
          ],
        },
      ],
      {
        listListingMedias: async () => [],
        listModerationDecisions: async () => [],
      },
    );

    expect(listing?.["price_variants"]).toEqual([
      {
        label: "Безкоштовно",
        price_uah: 0,
        free: true,
        description: null,
      },
      { label: "Платно", price_uah: 450, free: false, description: null },
    ]);
  });

  it("keeps legacy free and paid options visible when free was not explicit", async () => {
    const [listing] = await presentListings(
      [
        {
          id: "listing-1",
          price_variants: [
            { label: " Безкоштовний пробник ", price_uah: 0 },
            { label: " Платний набір ", price_uah: 500 },
          ],
        },
      ],
      {
        listListingMedias: async () => [],
        listModerationDecisions: async () => [],
      },
    );

    expect(listing?.["price_variants"]).toEqual([
      {
        label: "Безкоштовний пробник",
        price_uah: 0,
        free: true,
        description: null,
      },
      {
        label: "Платний набір",
        price_uah: 500,
        free: false,
        description: null,
      },
    ]);
  });

  it("never leaks storage keys or reviewers from loaded relations", async () => {
    const presented = await presentListings(
      [
        {
          id: "listing-1",
          media: [mediaRow("media-1", "listing-1", 0)],
          moderation_decisions: [decisionRow("listing-1", "rejected")],
        },
      ],
      {
        listListingMedias: async () => [mediaRow("media-1", "listing-1", 0)],
        listModerationDecisions: async () => [
          decisionRow("listing-1", "rejected"),
        ],
      },
    );

    const json = JSON.stringify(presented);
    expect(json).not.toContain("secret");
    expect(json).not.toContain("storage_key");
    expect(json).not.toContain("reviewer_id");
  });

  it("includes a sanitized decision history only when an admin opts in", async () => {
    const service = {
      listListingMedias: async () => [],
      listModerationDecisions: async () => [
        decisionRow("listing-1", "approved"),
        {
          ...decisionRow("listing-1", "changes_requested"),
          rationale: "Додайте фото",
        },
      ],
    };
    const listing = [{ id: "listing-1", title: "Глечик" }];

    const [adminListing] = await presentListings(listing, service, {
      includeDecisionHistory: true,
    });
    const [vendorListing] = await presentListings(listing, service);

    expect(adminListing?.["decision_history"]).toEqual([
      {
        to_state: "approved",
        rationale: "Додайте фото",
        created_at: "2026-12-11T00:00:00.000Z",
      },
      {
        to_state: "changes_requested",
        rationale: "Додайте фото",
        created_at: "2026-12-11T00:00:00.000Z",
      },
    ]);
    expect(JSON.stringify(adminListing)).not.toContain("reviewer_id");
    expect(vendorListing).not.toHaveProperty("decision_history");
  });

  it("skips the database for an empty list", async () => {
    const service = {
      listListingMedias: vi.fn(),
      listModerationDecisions: vi.fn(),
    };

    expect(await presentListings([], service)).toEqual([]);
    expect(service.listListingMedias).not.toHaveBeenCalled();
  });
});
