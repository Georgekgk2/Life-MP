import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "zod";
import { presentListings } from "../../../../modules/marketplace/listing-presenter.js";
import {
  adminPaginationFields,
  parseAdminQuery,
} from "../../../../modules/marketplace/admin-query.js";
import { assertStaffRole } from "../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants.js";
import { reviewableListingStates } from "../../../../modules/marketplace/moderation-policy.js";
import type { AuthenticatedReq } from "../../../../types/service-types.js";

const listingsQuerySchema = z
  .object({
    state: z.enum([...reviewableListingStates, "rejected"]).optional(),
    ...adminPaginationFields,
  })
  .strict();

type ListingService = Parameters<typeof presentListings>[1] & {
  listAndCountCatalogListings: (
    filter: Record<string, unknown>,
    config: Record<string, unknown>,
  ) => Promise<[Record<string, unknown>[], number]>;
  listVendors: (
    query: Record<string, unknown>,
    config: Record<string, unknown>,
  ) => Promise<{ id: string; name: string }[]>;
  listAuditEvents: (
    query: Record<string, unknown>,
    config: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
};

export type AutomatedFlag = {
  reasons: string[];
  risk_level: string | null;
  created_at: string;
};

function toTime(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  return typeof value === "string" ? new Date(value).getTime() : NaN;
}

/**
 * Latest automatic flag raised for the listing's current submission. Flags
 * from earlier submissions are dropped: the artisan has changed the text since.
 * Moderation decisions keep `submitted_at`; only withdrawing a submission,
 * restoring the published version, or editing media of an approved listing
 * clear it (plus legacy rows that never had it). Such a listing has no
 * current submission, so any flag it has is stale and none is shown.
 */
export function pickAutomatedFlags(
  listings: Record<string, unknown>[],
  events: Record<string, unknown>[],
): Map<unknown, AutomatedFlag> {
  const submittedAt = new Map(
    listings.map((listing) => [listing["id"], toTime(listing["submitted_at"])]),
  );
  const flags = new Map<unknown, AutomatedFlag>();
  for (const event of events) {
    const listingId = event["listing_id"];
    const created = toTime(event["created_at"]);
    const since = submittedAt.get(listingId);
    if (
      since === undefined ||
      !Number.isFinite(since) ||
      !Number.isFinite(created) ||
      created < since
    ) {
      continue;
    }
    const current = flags.get(listingId);
    if (current && toTime(current.created_at) >= created) continue;
    const payload = (event["payload"] ?? {}) as Record<string, unknown>;
    const reasons = Array.isArray(payload["reasons"])
      ? payload["reasons"]
          .filter((reason): reason is string => typeof reason === "string")
          .map((reason) => reason.trim().slice(0, 240))
          .filter(Boolean)
          .slice(0, 5)
      : [];
    flags.set(listingId, {
      reasons,
      risk_level:
        typeof payload["risk_level"] === "string"
          ? payload["risk_level"]
          : null,
      created_at: new Date(created).toISOString(),
    });
  }
  return flags;
}

const FLAG_LOOKUP_CONCURRENCY = 10;

/**
 * Newest flag per listing, read as one bounded query per listing (take 1,
 * created at or after the current submission). A shared `take` across the
 * page could let one noisy listing crowd out the others' flags. The page size
 * is capped at 100 by `adminPaginationFields`, so this is at most 100 small
 * indexed reads, run a few at a time.
 */
export async function loadAutomatedFlags(
  service: Pick<ListingService, "listAuditEvents">,
  listings: Record<string, unknown>[],
): Promise<Map<unknown, AutomatedFlag>> {
  const submitted = listings.filter((listing) =>
    Number.isFinite(toTime(listing["submitted_at"])),
  );
  const events: Record<string, unknown>[] = [];
  for (let i = 0; i < submitted.length; i += FLAG_LOOKUP_CONCURRENCY) {
    const batch = submitted.slice(i, i + FLAG_LOOKUP_CONCURRENCY);
    const results = await Promise.all(
      batch.map((listing) =>
        service.listAuditEvents(
          {
            listing_id: listing["id"],
            action: "auto_moderation_flagged",
            created_at: {
              $gte: new Date(toTime(listing["submitted_at"])),
            },
          },
          {
            select: ["listing_id", "payload", "created_at"],
            order: { created_at: "DESC" },
            take: 1,
          },
        ),
      ),
    );
    for (const rows of results) events.push(...rows);
  }
  return pickAutomatedFlags(submitted, events);
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  await assertStaffRole(
    (req as unknown as AuthenticatedReq).auth_context,
    "compliance_reviewer",
    req.scope,
  );
  const query = parseAdminQuery(listingsQuerySchema, req.query);
  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as unknown as ListingService;

  const [listings, count] =
    await marketplaceService.listAndCountCatalogListings(
      { state: query.state ?? [...reviewableListingStates] },
      {
        order: { submitted_at: "DESC", id: "DESC" },
        take: query.limit,
        skip: query.offset,
      },
    );

  const vendorIds = listings.map((listing) => listing["vendor_id"]);
  const vendors = vendorIds.length
    ? await marketplaceService.listVendors(
        { id: vendorIds },
        { select: ["id", "name"] },
      )
    : [];
  const vendorById = new Map(
    vendors.map(({ id, name }) => [id as unknown, { id, name }]),
  );

  const flagByListing = await loadAutomatedFlags(marketplaceService, listings);

  const presented = await presentListings(listings, marketplaceService, {
    includeDecisionHistory: true,
    mediaAudience: "admin",
  });
  res.status(200).json({
    listings: presented.map((listing) => ({
      ...listing,
      vendor: vendorById.get(listing["vendor_id"]) ?? null,
      automated_flag: flagByListing.get(listing["id"]) ?? null,
    })),
    count,
  });
}
