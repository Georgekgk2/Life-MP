import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { handleCreateArtisanApplication } from "../../../modules/marketplace/artisan-application-intake.js";

export async function OPTIONS(_req: MedusaRequest, res: MedusaResponse) {
  res.status(204).end();
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  return handleCreateArtisanApplication(req, res);
}
