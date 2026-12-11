import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { assertStaffRole } from "../../../../modules/marketplace/authorization.js";
import type { AuthenticatedReq } from "../../../../types/service-types.js";

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const assignment = await assertStaffRole(
    (req as unknown as AuthenticatedReq).auth_context,
    "compliance_reviewer",
    req.scope,
  );

  const userService = req.scope.resolve(Modules.USER) as unknown as {
    retrieveUser: (id: string) => Promise<{ id: string; email: string }>;
  };
  const user = await userService.retrieveUser(assignment.user_id);

  res.status(200).json({
    user: { id: user.id, email: user.email },
    role: assignment.role,
  });
}
