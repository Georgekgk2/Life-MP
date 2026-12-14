const listingVersionFields = [
  "title",
  "description",
  "listing_type",
  "category_slug",
  "service_format",
  "service_formats",
  "service_participation",
  "min_participants",
  "max_participants",
  "price_unit",
  "duration",
  "price_uah",
  "price_variants",
  "published_at",
] as const;

export type ApprovedListingSnapshot = Record<string, unknown> & {
  media: Record<string, unknown>[];
};

export function parseApprovedListingSnapshot(
  value: unknown,
): ApprovedListingSnapshot | null {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const snapshot = parsed as Record<string, unknown>;
  // Media entries may carry optional source/moderation fields (newer
  // snapshots) or omit them entirely (older snapshots); both parse here and
  // the public projection below strips those fields either way.
  return Array.isArray(snapshot["media"])
    ? (snapshot as ApprovedListingSnapshot)
    : null;
}

export function createApprovedListingSnapshot(
  listing: Record<string, unknown>,
  media: Record<string, unknown>[],
): ApprovedListingSnapshot {
  return {
    ...Object.fromEntries(
      listingVersionFields.map((field) => [field, listing[field] ?? null]),
    ),
    media: media
      .slice()
      .sort(
        (left, right) => Number(left["position"]) - Number(right["position"]),
      )
      .map((entry) => ({
        id: entry["id"],
        storage_key: entry["storage_key"],
        mime_type: entry["mime_type"],
        width: entry["width"],
        height: entry["height"],
        size_bytes: entry["size_bytes"],
        position: entry["position"],
        created_at: entry["created_at"],
        // Optional for backwards compatibility with snapshots taken before
        // generated/moderated media existed; defaults mirror the DB columns.
        source: entry["source"] ?? "upload",
        generation_model: entry["generation_model"] ?? null,
        moderation_status: entry["moderation_status"] ?? "ok",
        moderation_categories: entry["moderation_categories"] ?? null,
        moderation_advisory: entry["moderation_advisory"] ?? null,
        moderated_at: entry["moderated_at"] ?? null,
      })),
  };
}

export function applyApprovedListingSnapshot(
  snapshot: ApprovedListingSnapshot,
): Record<string, unknown> {
  return Object.fromEntries(
    listingVersionFields.map((field) => [field, snapshot[field] ?? null]),
  );
}

export function publicApprovedListingSnapshot(
  snapshot: ApprovedListingSnapshot,
) {
  return {
    ...Object.fromEntries(
      listingVersionFields.map((field) => [field, snapshot[field] ?? null]),
    ),
    // Strictly public projection: source/generation/moderation fields and
    // storage keys are never copied into the public snapshot.
    media: snapshot.media.map((entry) => ({
      id: entry["id"],
      width: entry["width"],
      height: entry["height"],
      position: entry["position"],
      mime_type: entry["mime_type"],
      size_bytes: entry["size_bytes"],
      created_at: entry["created_at"],
    })),
  };
}
