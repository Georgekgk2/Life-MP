import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { assertStaffRole } from "../../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants.js";
import type { AuthenticatedReq } from "../../../../../types/service-types.js";

const inputSchema = z
  .object({
    execute: z.boolean().default(false),
    confirmation: z.string().optional(),
  })
  .strict();
const CONFIRMATION = "ANONYMIZE_EXPIRED_ARCHIVED_INQUIRIES";
const RETENTION_MONTHS = 12;

type MarketplaceService = {
  anonymizeExpiredArchivedInquiries: (input: {
    actorId: string;
    execute: boolean;
  }) => Promise<{
    eligibleCount: number;
    anonymizedCount: number;
    cutoff: Date;
  }>;
};

/** Operator-run, dry-run by default. Execution is transactional and audited. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  await assertStaffRole(
    reqWithAuth.auth_context,
    "compliance_reviewer",
    req.scope,
  );
  const parsed = inputSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid retention request.",
    );
  }
  if (parsed.data.execute && parsed.data.confirmation !== CONFIRMATION) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Explicit confirmation required: ${CONFIRMATION}.`,
    );
  }

  const service = req.scope.resolve(MARKETPLACE_MODULE) as MarketplaceService;
  const result = await service.anonymizeExpiredArchivedInquiries({
    actorId: reqWithAuth.auth_context?.actor_id || "compliance_reviewer",
    execute: parsed.data.execute,
  });
  res.status(200).json({
    dry_run: !parsed.data.execute,
    eligible_count: result.eligibleCount,
    anonymized_count: result.anonymizedCount,
    cutoff: result.cutoff.toISOString(),
    retention_months: RETENTION_MONTHS,
    batch_limit: 500,
    has_more_possible: result.eligibleCount === 500,
  });
}
