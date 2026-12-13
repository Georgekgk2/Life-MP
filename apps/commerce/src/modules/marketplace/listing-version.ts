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
