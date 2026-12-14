import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { isPublicContacts, type PublicContacts } from "@life/types";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants";
import { resolveVendorMembershipFromAuthContext } from "../../../../modules/marketplace/authorization";
import {
  getMediaUploadInfo,
  toVendorProfilePhoto,
} from "../../../../modules/marketplace/listing-media";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../types/service-types";

export const VendorProfileUpdateInput = z
  .object({
    display_name: z.string().trim().min(2).max(100).optional(),
    summary: z.string().trim().max(1000).nullable().optional(),
    location: z.string().trim().max(120).nullable().optional(),
    public_contacts: z
      .custom<PublicContacts>(
        isPublicContacts,
        "Вкажіть коректні контакти й основний спосіб зв’язку.",
      )
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Надайте хоча б одне поле профілю для оновлення.",
  });

export async function getVendorProfilePayload(
  service: MarketplaceServiceType,
  vendorId: string,
  membership: Record<string, unknown>,
) {
  const vendor = await service.retrieveVendor(vendorId);
  const [profile] = await service.listVendorProfiles({ vendor_id: vendorId });
  if (!vendor || !profile) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "Профіль майстерні не знайдено.",
    );
  }
  return {
    vendor: {
      id: vendor.id,
      handle: vendor.handle,
      name: vendor.name,
      status: vendor.status,
    },
    profile: {
      id: profile.id,
      display_name: profile.display_name,
      summary: profile.summary,
      location: profile.location,
      photo: toVendorProfilePhoto(profile),
      ...(isPublicContacts(profile.public_contacts)
        ? { public_contacts: profile.public_contacts }
        : {}),
    },
    membership: {
      id: membership.id,
      role: membership.role,
      active: membership.active,
    },
    media_upload: getMediaUploadInfo(),
  };
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const membership = await resolveVendorMembershipFromAuthContext(
    (req as unknown as AuthenticatedReq).auth_context,
    req.scope,
  );
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  res
    .status(200)
    .json(
      await getVendorProfilePayload(service, membership.vendor_id, membership),
    );
}

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const membership = await resolveVendorMembershipFromAuthContext(
    (req as unknown as AuthenticatedReq).auth_context,
    req.scope,
  );
  const parsed = VendorProfileUpdateInput.safeParse(req.body);
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Некоректні дані профілю: ${parsed.error.message}`,
    );
  }

  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  const [profile] = await service.listVendorProfiles({
    vendor_id: membership.vendor_id,
  });
  if (!profile) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "Профіль майстерні не знайдено.",
    );
  }
  if (
    !parsed.data.public_contacts &&
    !isPublicContacts(profile.public_contacts)
  ) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Вкажіть хоча б один публічний контакт.",
    );
  }
  await service.updateVendorProfile(
    membership.vendor_id,
    String(profile.id),
    parsed.data,
  );
  const authContext = (req as unknown as AuthenticatedReq).auth_context;
  await service.createAuditEvents({
    actor_id: authContext?.actor_id || authContext?.auth_identity_id,
    actor_type: "vendor_member",
    action: "vendor_profile.updated",
    tenant_id: membership.vendor_id,
    listing_id: null,
    payload: { fields: Object.keys(parsed.data) },
  });

  res
    .status(200)
    .json(
      await getVendorProfilePayload(service, membership.vendor_id, membership),
    );
}
