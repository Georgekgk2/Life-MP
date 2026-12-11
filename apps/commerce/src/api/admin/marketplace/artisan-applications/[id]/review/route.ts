import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { assertStaffRole } from "../../../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace/constants.js";
import type { AuthenticatedReq } from "../../../../../../types/service-types.js";
import { notifyApplicationDecision } from "../../../../../../utils/artisan-email.js";

export const ArtisanApplicationReviewInput = z
  .object({
    status: z.enum(["under_review", "approved", "rejected"]),
    reviewer_notes: z.string().max(1000).optional(),
  })
  .strict();

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  await assertStaffRole(
    reqWithAuth.auth_context,
    "compliance_reviewer",
    req.scope,
  );

  const parseResult = ArtisanApplicationReviewInput.safeParse(req.body);
  if (!parseResult.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Invalid review payload: ${JSON.stringify(parseResult.error.issues)}`,
    );
  }

  const { id } = req.params;
  const reviewerId =
    reqWithAuth.auth_context?.actor_id || "compliance_reviewer";

  const marketplaceService = req.scope.resolve(MARKETPLACE_MODULE) as {
    listArtisanApplications: (
      query: Record<string, unknown>,
    ) => Promise<Record<string, unknown>[]>;
    updateArtisanApplications: (
      input: {
        id: string;
        status: string;
        reviewer_notes?: string | null;
        reviewed_by?: string;
        reviewed_at?: Date;
      }[],
    ) => Promise<Record<string, unknown>[]>;
    createAuditEvents: (data: Record<string, unknown>) => Promise<unknown>;
  };

  const [application] = await marketplaceService.listArtisanApplications({
    id: id as string,
  });
  if (!application) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Artisan application ${id} not found.`,
    );
  }

  const currentStatus = String(application["status"] ?? "");
  if (currentStatus !== "pending" && currentStatus !== "under_review") {
    throw new MedusaError(
      MedusaError.Types.CONFLICT,
      "Заявку вже розглянуто або її статус не дозволяє оновлення.",
    );
  }

  const [updated] = await marketplaceService.updateArtisanApplications([
    {
      id: id as string,
      status: parseResult.data.status,
      reviewer_notes: parseResult.data.reviewer_notes || null,
      reviewed_by: reviewerId,
      reviewed_at: new Date(),
    },
  ]);

  await marketplaceService.createAuditEvents({
    actor_id: reviewerId,
    actor_type: "staff_user",
    action: `artisan_application_${parseResult.data.status}`,
    tenant_id: null,
    listing_id: null,
    payload: {
      application_id: id,
      from_status: currentStatus,
      to_status: parseResult.data.status,
    },
  });

  const notification = notifyApplicationDecision(req.scope, {
    id: String(id),
    email: application["email"],
    status: parseResult.data.status,
  });

  res.status(200).json({
    artisan_application: updated,
    notification,
  });
}
