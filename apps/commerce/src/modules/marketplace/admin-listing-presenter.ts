type ListingRecord = Record<string, unknown>;

type DecisionService = {
  listModerationDecisions: (
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
};

/**
 * integration: lane A1 — replace with `presentListings` from
 * `./listing-presenter.js` (same signature), which also fills `media`.
 */
export async function presentAdminListings(
  listings: ListingRecord[],
  marketplaceService: DecisionService,
): Promise<ListingRecord[]> {
  const ids = listings.map((listing) => listing["id"]);
  const decisions = ids.length
    ? await marketplaceService.listModerationDecisions(
        { listing_id: ids },
        { order: { created_at: "DESC" } },
      )
    : [];

  const latest = new Map<unknown, Record<string, unknown>>();
  for (const decision of decisions) {
    if (!latest.has(decision["listing_id"])) {
      latest.set(decision["listing_id"], {
        to_state: decision["to_state"],
        rationale: decision["rationale"] ?? null,
        created_at: decision["created_at"],
      });
    }
  }

  return listings.map((listing) => ({
    ...listing,
    media: [], // integration: lane A1
    latest_decision: latest.get(listing["id"]) ?? null,
  }));
}
