import {
  createWorkflow,
  createStep,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { MARKETPLACE_MODULE } from "../modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../types/service-types.js";

export type SubmitCatalogListingInput = {
  listingId: string;
  vendorId: string;
  actorId: string;
};

export const submitCatalogListingStep = createStep(
  "submit-catalog-listing-step",
  async (input: SubmitCatalogListingInput, { container }) => {
    const marketplaceService = container.resolve(
      MARKETPLACE_MODULE,
    ) as MarketplaceServiceType;

    // The service locks and transitions the row in one transaction. This also
    // makes duplicate submits serialize before any provider call is made.
    const listing = await marketplaceService.submitCatalogListing(input);
    return new StepResponse(listing);
  },
);

export const submitCatalogListingWorkflow = createWorkflow(
  "submit-catalog-listing-workflow",
  (input: SubmitCatalogListingInput) => {
    const result = submitCatalogListingStep(input);
    return new WorkflowResponse(result);
  },
);
