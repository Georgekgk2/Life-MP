import { afterEach, describe, expect, it, vi } from "vitest";
import reviewArtisanListing from "../src/scripts/review-artisan-listing.js";
import { MARKETPLACE_MODULE } from "../src/modules/marketplace/constants.js";

describe("review artisan listing operator script", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("sends decisions through the atomic moderation service with the current revision", async () => {
    vi.stubEnv("LISTING_ACTION", "decide");
    vi.stubEnv("LISTING_ID", "listing_1");
    vi.stubEnv("TARGET_STATE", "approved");
    vi.stubEnv("REVIEWER_ID", "staff_1");
    vi.stubEnv("RATIONALE", "Перевірено");
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const decideCatalogListing = vi.fn().mockResolvedValue({});
    const updateCatalogListings = vi.fn();
    const createModerationDecisions = vi.fn();
    const service = {
      retrieveCatalogListing: vi.fn().mockResolvedValue({
        id: "listing_1",
        vendor_id: "vendor_1",
        state: "submitted",
        updated_at: new Date("2026-12-13T10:00:00.123Z"),
      }),
      decideCatalogListing,
      updateCatalogListings,
      createModerationDecisions,
    };
    const container = {
      resolve: vi.fn((key: string) => {
        if (key === MARKETPLACE_MODULE) return service;
        throw new Error("Unexpected service " + key);
      }),
    };

    await reviewArtisanListing({ container } as never);

    expect(decideCatalogListing).toHaveBeenCalledWith({
      listingId: "listing_1",
      reviewerId: "staff_1",
      reviewerRole: "compliance_reviewer",
      targetState: "approved",
      rationale: "Перевірено",
      expectedState: "submitted",
      expectedUpdatedAt: "2026-12-13T10:00:00.123Z",
    });
    expect(updateCatalogListings).not.toHaveBeenCalled();
    expect(createModerationDecisions).not.toHaveBeenCalled();
  });
});
