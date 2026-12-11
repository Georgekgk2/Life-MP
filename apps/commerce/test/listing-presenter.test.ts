import { describe, expect, it, vi } from "vitest";
import { presentListings } from "../src/modules/marketplace/listing-presenter.js";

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
      id: "listing-1",
      title: "Глечик",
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
      id: "listing-2",
      title: "Миска",
      media: [],
      latest_decision: null,
    });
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

  it("skips the database for an empty list", async () => {
    const service = {
      listListingMedias: vi.fn(),
      listModerationDecisions: vi.fn(),
    };

    expect(await presentListings([], service)).toEqual([]);
    expect(service.listListingMedias).not.toHaveBeenCalled();
  });
});
