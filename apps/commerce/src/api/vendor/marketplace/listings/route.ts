import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "zod";
import { isGeminiDraftEnabled } from "../../../../modules/ai-draft/config";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants";
import {
  catalogCategorySlugs,
  listingTypes,
  serviceFormats,
} from "../../../../modules/marketplace/constants";
import { resolveVendorMembershipFromAuthContext } from "../../../../modules/marketplace/authorization";
import { getMediaUploadInfo } from "../../../../modules/marketplace/listing-media";
import { presentListings } from "../../../../modules/marketplace/listing-presenter";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
  ProductServiceType,
  RemoteLinkType,
} from "../../../../types/service-types";

export const VendorListingCreateInput = z
  .object({
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(5000),
    listing_type: z.enum(listingTypes).default("product"),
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
    } else {
      if (value.service_format == null) {
        ctx.addIssue({
          code: "custom",
          path: ["service_format"],
          message: "Service listings require a service format.",
        });
      }
      if (value.duration == null) {
        ctx.addIssue({
          code: "custom",
          path: ["duration"],
          message: "Service listings require a duration.",
        });
      }
    }
  });

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );

  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const listings = await marketplaceService.listCatalogListings({
    vendor_id: membership.vendor_id,
  });

  res.status(200).json({
    listings: await presentListings(listings, marketplaceService),
    media_upload: getMediaUploadInfo(),
    ai_draft: { enabled: isGeminiDraftEnabled() },
  });
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  const membership = await resolveVendorMembershipFromAuthContext(
    reqWithAuth.auth_context,
    req.scope,
  );

  const parseResult = VendorListingCreateInput.safeParse(req.body);
  if (!parseResult.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Invalid listing creation input: ${parseResult.error.message}`,
    );
  }

  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const productService = req.scope.resolve(
    Modules.PRODUCT,
  ) as unknown as ProductServiceType;
  const remoteLink = req.scope.resolve(
    "remoteLink",
  ) as unknown as RemoteLinkType;

  const vendorHandleSuffix = membership.vendor_id
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(-8);
  const generatedHandle = `vendor-${vendorHandleSuffix}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

  const product = await productService.createProducts({
    title: parseResult.data.title,
    handle: generatedHandle,
    status: "draft",
  });

  const listing = await marketplaceService.createCatalogListings({
    vendor_id: membership.vendor_id,
    title: parseResult.data.title,
    description: parseResult.data.description,
    state: "draft",
    visibility: "internal",
    synthetic: false,
    listing_type: parseResult.data.listing_type,
    category_slug: parseResult.data.category_slug ?? null,
    price_uah: parseResult.data.price_uah ?? null,
    service_format: parseResult.data.service_format ?? null,
    duration: parseResult.data.duration ?? null,
  });

  if (remoteLink && typeof remoteLink.create === "function") {
    await remoteLink.create({
      [MARKETPLACE_MODULE]: { catalog_listing_id: listing["id"] },
      [Modules.PRODUCT]: { product_id: product["id"] },
    });
  }

  await marketplaceService.createAuditEvents({
    actor_id:
      reqWithAuth.auth_context?.actor_id ||
      reqWithAuth.auth_context?.auth_identity_id,
    actor_type: "vendor_member",
    action: "create_catalog_listing",
    tenant_id: membership.vendor_id,
    listing_id: listing["id"],
    payload: {
      title: listing["title"],
      product_id: product["id"],
    },
  });

  const [presentedListing] = await presentListings(
    [listing],
    marketplaceService,
  );
  res
    .status(201)
    .json({ listing: presentedListing, product_id: product["id"] });
}
