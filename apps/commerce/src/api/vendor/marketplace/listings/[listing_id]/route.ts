import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants";
import {
  catalogCategorySlugs,
  listingTypes,
  serviceFormats,
} from "../../../../../modules/marketplace/constants";
import {
  resolveVendorMembershipFromAuthContext,
  assertVendorListingAccess,
} from "../../../../../modules/marketplace/authorization";
import { getMediaUploadInfo } from "../../../../../modules/marketplace/listing-media";
import { presentListings } from "../../../../../modules/marketplace/listing-presenter";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../../types/service-types";

export const VendorListingUpdateInput = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().min(1).max(5000).optional(),
    listing_type: z.enum(listingTypes).optional(),
    category_slug: z.enum(catalogCategorySlugs).nullable().optional(),
    price_uah: z.number().int().min(1).max(100000).nullable().optional(),
    service_format: z.enum(serviceFormats).nullable().optional(),
    duration: z.string().trim().min(2).max(50).nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.listing_type === "product") {
      if (value.service_format != null || value.duration != null) {
        ctx.addIssue({
          code: "custom",
          path: ["service_format"],
          message: "Product listings cannot include service details.",
        });
      }
    }
  });

export function resolveVendorListingUpdate(
  input: unknown,
  current: {
    listing_type?: string;
    service_format?: string | null;
    duration?: string | null;
  },
) {
  const parsed = VendorListingUpdateInput.safeParse(input);
  if (!parsed.success) return parsed;

  const update = parsed.data;
  const nextType = update.listing_type ?? current.listing_type ?? "product";
  const serviceFormat =
    nextType === "product"
      ? (update.service_format ?? null)
      : (update.service_format ?? current.service_format ?? null);
  const duration =
    nextType === "product"
      ? (update.duration ?? null)
      : (update.duration ?? current.duration ?? null);

  if (nextType === "service" && (!serviceFormat || !duration)) {
    return {
      success: false as const,
      error: new z.ZodError([
        {
          code: "custom",
          path: [!serviceFormat ? "service_format" : "duration"],
          message: "Service listings require both service format and duration.",
        },
      ]),
    };
  }
  if (nextType === "product" && (serviceFormat != null || duration != null)) {
    return {
      success: false as const,
      error: new z.ZodError([
        {
          code: "custom",
          path: ["service_format"],
          message: "Product listings cannot include service details.",
        },
      ]),
    };
  }

  return {
    success: true as const,
    data: {
      ...update,
      listing_type: nextType,
      service_format: serviceFormat,
      duration,
    },
  };
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );

  const listingId = req.params["listing_id"] as string;
  const listing = await assertVendorListingAccess(
    membership,
    listingId,
    req.scope,
  );

  const [presentedListing] = await presentListings(
    [listing],
    req.scope.resolve(MARKETPLACE_MODULE) as MarketplaceServiceType,
  );
  res
    .status(200)
    .json({ listing: presentedListing, media_upload: getMediaUploadInfo() });
}

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );

  const listingId = req.params["listing_id"] as string;
  const listing = await assertVendorListingAccess(
    membership,
    listingId,
    req.scope,
  );

  if (listing.state === "submitted" || listing.state === "under_review") {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Неможливо редагувати виріб під час перевірки.",
    );
  }

  const parseResult = resolveVendorListingUpdate(req.body, {
    listing_type: listing.listing_type,
    service_format: listing.service_format,
    duration: listing.duration,
  });
  if (!parseResult.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Invalid listing update input: ${parseResult.error.message}`,
    );
  }

  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;

  const updateData: Record<string, unknown> = { id: listing.id };
  if (parseResult.data.title !== undefined)
    updateData["title"] = parseResult.data.title;
  if (parseResult.data.description !== undefined)
    updateData["description"] = parseResult.data.description;
  if (parseResult.data.listing_type !== undefined)
    updateData["listing_type"] = parseResult.data.listing_type;
  if (parseResult.data.category_slug !== undefined)
    updateData["category_slug"] = parseResult.data.category_slug;
  if (parseResult.data.price_uah !== undefined)
    updateData["price_uah"] = parseResult.data.price_uah;
  if (parseResult.data.service_format !== undefined)
    updateData["service_format"] = parseResult.data.service_format;
  if (parseResult.data.duration !== undefined)
    updateData["duration"] = parseResult.data.duration;

  const wasApprovedOrPublished =
    listing.state === "approved" || listing.state === "published";

  if (wasApprovedOrPublished) {
    updateData["state"] = "draft";
    updateData["published_at"] = null;
  }

  const updatedListing =
    await marketplaceService.updateCatalogListings(updateData);

  if (wasApprovedOrPublished) {
    await marketplaceService.createAuditEvents({
      actor_id:
        reqWithAuth.auth_context?.actor_id ||
        reqWithAuth.auth_context?.auth_identity_id,
      actor_type: "vendor_member",
      action: "content_changed_reset_to_draft",
      tenant_id: membership.vendor_id,
      listing_id: listing.id,
      payload: {
        from_state: listing.state,
        to_state: "draft",
      },
    });
  }

  const [presentedListing] = await presentListings(
    [updatedListing],
    marketplaceService,
  );
  res.status(200).json({ listing: presentedListing });
}
