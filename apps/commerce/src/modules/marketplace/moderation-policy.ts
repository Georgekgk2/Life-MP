import type { ListingState } from "./constants.js";

/** Listing states that staff can see in the moderation queue by default. */
export const reviewableListingStates = [
  "submitted",
  "under_review",
  "changes_requested",
  "approved",
] as const satisfies readonly ListingState[];

/** Decisions available to staff in closed beta. Publishing is not one. */
export const staffModerationTargetStates = [
  "under_review",
  "changes_requested",
  "approved",
  "rejected",
] as const satisfies readonly ListingState[];
export type StaffModerationTargetState =
  (typeof staffModerationTargetStates)[number];

export const staffModerationTransitions: Record<
  string,
  readonly StaffModerationTargetState[]
> = {
  submitted: ["under_review", "changes_requested", "approved", "rejected"],
  under_review: ["changes_requested", "approved", "rejected"],
  approved: ["rejected"],
};

/** The artisan sees this rationale, so these decisions must explain why. */
export function isRationaleRequired(targetState: string): boolean {
  return targetState === "changes_requested" || targetState === "rejected";
}
