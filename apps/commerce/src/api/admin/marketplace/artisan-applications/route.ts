import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "zod";
import {
  adminPaginationFields,
  parseAdminQuery,
} from "../../../../modules/marketplace/admin-query.js";
import { assertStaffRole } from "../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../modules/marketplace/constants.js";
import type { AuthenticatedReq } from "../../../../types/service-types.js";

const applicationsQuerySchema = z
  .object({
    status: z
      .enum(["pending", "under_review", "approved", "rejected"])
      .optional(),
    ...adminPaginationFields,
  })
  .strict();

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const reqWithAuth = req as unknown as AuthenticatedReq;
  await assertStaffRole(
    reqWithAuth.auth_context,
    "compliance_reviewer",
    req.scope,
  );

  const query = parseAdminQuery(applicationsQuerySchema, req.query);

  const marketplaceService = req.scope.resolve(MARKETPLACE_MODULE) as {
    listAndCountArtisanApplications: (
      filter: Record<string, unknown>,
      config?: Record<string, unknown>,
    ) => Promise<[Record<string, unknown>[], number]>;
  };

  const filter: Record<string, unknown> = {};
  if (query.status) {
    filter["status"] = query.status;
  }

  const [applications, count] =
    await marketplaceService.listAndCountArtisanApplications(filter, {
      order: { created_at: "DESC", id: "DESC" },
      take: query.limit,
      skip: query.offset,
    });

  res.status(200).json({
    artisan_applications: applications,
    count,
  });
}
