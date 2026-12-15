import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants";
import { resolveVendorMembershipFromAuthContext } from "../../../../modules/marketplace/authorization";
import { VendorMarketplaceRegistrationInput } from "../../../../modules/marketplace/vendor-account";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../types/service-types";

// Open registration (owner decision 2026-12-16): vendor account creation
// requires no invite code. ARTISAN_CABINET_MODE / ARTISAN_BETA_INVITE_CODE
// no longer gate this endpoint.

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const authContext = (req as unknown as AuthenticatedReq).auth_context;
  if (authContext?.actor_id) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Ця auth identity вже зареєстрована як актор.",
    );
  }
  if (!authContext?.auth_identity_id) {
    throw new MedusaError(
      MedusaError.Types.UNAUTHORIZED,
      "Потрібна автентифікована auth identity.",
    );
  }

  const parsed = VendorMarketplaceRegistrationInput.safeParse(req.body);
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Некоректні дані реєстрації майстерні.",
    );
  }

  const marketplaceService = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceServiceType;
  let registered: Awaited<
    ReturnType<MarketplaceServiceType["registerVendorAccount"]>
  >;
  try {
    registered = await marketplaceService.registerVendorAccount({
      authIdentityId: authContext.auth_identity_id,
      workshopName: parsed.data.workshop_name,
      displayName: parsed.data.display_name,
      handle: parsed.data.handle,
      summary: parsed.data.summary,
      location: parsed.data.location,
    });
  } catch (error) {
    if (
      error instanceof MedusaError &&
      error.type === MedusaError.Types.DUPLICATE_ERROR
    ) {
      res.status(409).json({
        type: "conflict",
        message: "Така коротка адреса майстерні або профіль уже зайняті.",
      });
      return;
    }
    throw error;
  }

  const authService = req.scope.resolve(Modules.AUTH) as unknown as {
    retrieveAuthIdentity: (id: string) => Promise<{
      app_metadata?: Record<string, unknown> | null;
    }>;
    updateAuthIdentities: (input: {
      id: string;
      app_metadata: Record<string, unknown>;
    }) => Promise<unknown>;
  };
  const authIdentity = await authService.retrieveAuthIdentity(
    authContext.auth_identity_id,
  );
  await authService.updateAuthIdentities({
    id: authContext.auth_identity_id,
    app_metadata: {
      ...(authIdentity.app_metadata ?? {}),
      vendor_id: registered.vendor.id,
    },
  });

  // Verify the newly assigned identity still resolves through the same tenant boundary.
  const membership = await resolveVendorMembershipFromAuthContext(
    { auth_identity_id: authContext.auth_identity_id },
    req.scope,
  );
  if (membership.vendor_id !== registered.vendor.id) {
    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      "Не вдалося підтвердити членство створеної майстерні.",
    );
  }

  res.status(201).json({
    vendor: {
      id: registered.vendor.id,
      handle: registered.vendor.handle,
      name: registered.vendor.name,
      status: registered.vendor.status,
    },
    profile: {
      id: registered.profile.id,
      display_name: registered.profile.display_name,
      summary: registered.profile.summary,
      location: registered.profile.location,
    },
    membership: {
      id: registered.membership.id,
      role: registered.membership.role,
      active: registered.membership.active,
    },
  });
}
