import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { assertStaffRole } from "../../../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import type { AuthenticatedReq } from "../../../../../../types/service-types.js";

const inputSchema = z
  .object({
    action: z.enum(["record_request", "anonymize"]),
    confirmation: z.string().optional(),
  })
  .strict();
const CONFIRMATION = "ANONYMIZE_ARTISAN_APPLICATION";

type MarketplaceService = {
  manageArtisanApplicationPrivacy: (input: {
    applicationId: string;
    actorId: string;
    action: "record_request" | "anonymize";
  }) => Promise<{
    application_id: string;
    requested_at: Date;
    anonymized_at: Date | null;
    already_done: boolean;
  }>;
};

/** Records an applicant request, then permits an explicit, audited anonymization. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  await assertStaffRole(
    reqWithAuth.auth_context,
    "compliance_reviewer",
    req.scope,
  );
  const parsed = inputSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid privacy request.",
    );
  }
  if (
    parsed.data.action === "anonymize" &&
    parsed.data.confirmation !== CONFIRMATION
  ) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Explicit confirmation required: ${CONFIRMATION}.`,
    );
  }

  const service = req.scope.resolve(MARKETPLACE_MODULE) as MarketplaceService;
  const result = await service.manageArtisanApplicationPrivacy({
    applicationId: String(req.params["id"]),
    actorId: reqWithAuth.auth_context?.actor_id || "compliance_reviewer",
    action: parsed.data.action,
  });
  res.status(200).json({
    application_id: result.application_id,
    request_recorded: true,
    requested_at: result.requested_at,
    anonymized: result.anonymized_at !== null,
    anonymized_at: result.anonymized_at,
    already_done: result.already_done,
  });
}
