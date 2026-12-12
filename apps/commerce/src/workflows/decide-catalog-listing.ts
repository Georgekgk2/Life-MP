import {
  createWorkflow,
  createStep,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { MedusaError } from "@medusajs/framework/utils";
import { isArtisanCabinetClosedBetaMode } from "../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../modules/marketplace/constants.js";
import type { ListingState } from "../modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../types/service-types.js";

export type DecideCatalogListingInput = {
  listingId: string;
  reviewerId: string;
  reviewerRole: "platform_admin" | "compliance_reviewer";
  targetState: ListingState;
  rationale?: string | undefined;
  expectedUpdatedAt?: string;
  expectedState?: string;
};

export const decideCatalogListingStep = createStep(
  "decide-catalog-listing-step",
  async (input: DecideCatalogListingInput, { container }) => {
    if (isArtisanCabinetClosedBetaMode() && input.targetState === "published") {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "У режимі закритої бети публікація у відкритий каталог вимкнена.",
      );
    }

    const marketplaceService = container.resolve(
      MARKETPLACE_MODULE,
    ) as MarketplaceServiceType;
    const result = await marketplaceService.decideCatalogListing(input);
    return new StepResponse(result);
  },
);

export const decideCatalogListingWorkflow = createWorkflow(
  "decide-catalog-listing-workflow",
  (input: DecideCatalogListingInput) => {
    const result = decideCatalogListingStep(input);
    return new WorkflowResponse(result);
  },
);
