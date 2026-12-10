import crypto from "node:crypto";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants";
import {
  isArtisanCabinetClosedBetaMode,
  resolveVendorMembershipFromAuthContext,
} from "../../../../modules/marketplace/authorization";
import { VendorMarketplaceRegistrationInput } from "../../../../modules/marketplace/vendor-account";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
} from "../../../../types/service-types";

export type BetaInviteValidationResult =
  | { ok: true }
  | { ok: false; status: 403 | 503; code: string; message: string };

export function validateBetaInviteCode(
  provided: string | undefined,
): BetaInviteValidationResult {
  const configuredCode = (process.env["ARTISAN_BETA_INVITE_CODE"] || "").trim();
  const closedBeta = isArtisanCabinetClosedBetaMode();

  if (closedBeta && !configuredCode) {
    return {
      ok: false,
      status: 503,
      code: "invite_not_configured",
      message: "Реєстрація в закритій беті тимчасово недоступна.",
    };
  }

  const required = closedBeta || configuredCode.length > 0;
  if (!required) {
    return { ok: true };
  }

  const candidate = (provided || "").trim();
  if (!candidate) {
    return {
      ok: false,
      status: 403,
      code: "invalid_invite_code",
      message: "Неправильний або відсутній код запрошення для закритої бети.",
    };
  }

  const expectedDigest = crypto
    .createHash("sha256")
    .update(configuredCode)
    .digest();
  const providedDigest = crypto.createHash("sha256").update(candidate).digest();

  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return {
      ok: false,
      status: 403,
      code: "invalid_invite_code",
      message: "Неправильний або відсутній код запрошення для закритої бети.",
    };
  }

  return { ok: true };
}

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

  const inviteCheck = validateBetaInviteCode(parsed.data.invite_code);
  if (!inviteCheck.ok) {
    res.status(inviteCheck.status).json({
      type: inviteCheck.code,
      message: inviteCheck.message,
    });
    return;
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
