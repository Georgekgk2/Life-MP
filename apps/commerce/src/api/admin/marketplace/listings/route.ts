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
    if (since === undefined || !Number.isFinite(created)) continue;
    if (Number.isFinite(since) && created < since) continue;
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

  const flagEvents = listings.length
    ? await marketplaceService.listAuditEvents(
        {
          listing_id: listings.map((listing) => listing["id"]),
          action: "auto_moderation_flagged",
        },
        {
          select: ["listing_id", "payload", "created_at"],
          order: { created_at: "DESC" },
          take: 500,
        },
      )
    : [];
  const flagByListing = pickAutomatedFlags(listings, flagEvents);

  const presented = await presentListings(listings, marketplaceService, {
    includeDecisionHistory: true,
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
