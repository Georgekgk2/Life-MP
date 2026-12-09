import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  CreateArtisanApplicationInput,
  handleCreateArtisanApplication,
} from "../../../modules/marketplace/artisan-application-intake.js";

export const StoreCreateArtisanApplicationInput = CreateArtisanApplicationInput;

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  return handleCreateArtisanApplication(req, res);
}
