import { z } from "zod";

import {
  artisanListingDetailsSchema,
  normalizeArtisanListingDetails,
} from "@/schema/artisan-cabinet";

// ---------------------------------------------------------------------------
// Requests (validated in the browser and again in the BFF route handlers)
// ---------------------------------------------------------------------------

export const TEAM_PAGE_SIZE = 20;
export const REVIEWER_NOTES_MAX = 1000;
export const RATIONALE_MAX = 2000;

const TEAM_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Ids end up in an upstream URL path, so only a conservative charset passes. */
export function isTeamResourceId(value: string): boolean {
  return TEAM_ID_REGEX.test(value);
}

export const teamLoginSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, "Вкажіть електронну пошту")
      .max(254, "Електронна пошта занадто довга")
      .email("Вкажіть коректну адресу електронної пошти"),
    password: z
      .string()
      .min(1, "Вкажіть пароль")
      .max(256, "Пароль занадто довгий"),
  })
  .strict();

export type TeamLoginInput = z.infer<typeof teamLoginSchema>;

export const teamApplicationStatuses = [
  "pending",
  "under_review",
  "approved",
  "rejected",
] as const;
export type TeamApplicationStatus = (typeof teamApplicationStatuses)[number];

export const teamListingFilterStates = [
  "submitted",
  "under_review",
  "changes_requested",
  "approved",
] as const;
export type TeamListingFilterState = (typeof teamListingFilterStates)[number];

const paginationShape = {
  limit: z.coerce.number().int().min(1).max(100).default(TEAM_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
};

export const teamApplicationsQuerySchema = z.object({
  status: z.enum(teamApplicationStatuses).optional(),
  ...paginationShape,
});

export const teamListingsQuerySchema = z.object({
  state: z.enum(teamListingFilterStates).optional(),
  ...paginationShape,
});

export const teamApplicationReviewSchema = z
  .object({
    status: z.enum(["under_review", "approved", "rejected"]),
    reviewer_notes: z.string().trim().max(REVIEWER_NOTES_MAX).optional(),
  })
  .strict();

export type TeamApplicationReviewInput = z.infer<
  typeof teamApplicationReviewSchema
>;
export type TeamApplicationTargetStatus = TeamApplicationReviewInput["status"];

export const teamListingModerationSchema = z
  .object({
    target_state: z.enum([
      "under_review",
      "changes_requested",
      "approved",
      "rejected",
    ]),
    rationale: z.string().trim().max(RATIONALE_MAX).optional(),
    expected_updated_at: z.string().datetime(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      (data.target_state === "changes_requested" ||
        data.target_state === "rejected") &&
      !data.rationale
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Поясніть рішення для майстра",
        path: ["rationale"],
      });
    }
  });

export type TeamListingModerationInput = z.infer<
  typeof teamListingModerationSchema
>;
export type TeamListingTargetState = TeamListingModerationInput["target_state"];

// ---------------------------------------------------------------------------
// Responses. Only identifiers are mandatory: the commerce side evolves
// independently, and a missing optional field must not blank the whole queue.
// ---------------------------------------------------------------------------

const text = z.string().catch("");
const nullableText = z.string().nullable().catch(null);

export const teamRoles = ["compliance_reviewer", "platform_admin"] as const;
export type TeamRole = (typeof teamRoles)[number];

export const teamMeSchema = z.object({
  user: z.object({ id: z.string().min(1), email: text }),
  role: z.enum(teamRoles),
});
export type TeamMe = z.infer<typeof teamMeSchema>;

export const teamApplicationSchema = z.object({
  id: z.string().min(1),
  name: text,
  workshop_name: text,
  category: text,
  description: text,
  email: text,
  phone: text,
  portfolio_url: nullableText,
  status: text,
  reviewer_notes: nullableText,
  created_at: nullableText,
});
export type TeamApplication = z.infer<typeof teamApplicationSchema>;

const teamMediaSchema = z.object({
  id: z.string().refine(isTeamResourceId),
  width: z.number().nullable().catch(null),
  height: z.number().nullable().catch(null),
});
export type TeamMedia = z.infer<typeof teamMediaSchema>;

export const teamListingSchema = z
  .object({
    id: z.string().min(1),
    updated_at: z.string().datetime(),
    title: text,
    description: text,
    listing_type: z.enum(["product", "service"]).catch("product"),
    category_slug: nullableText,
    price_uah: z.number().nullable().catch(null),
    ...artisanListingDetailsSchema.shape,
    duration: nullableText,
    state: text,
    submitted_at: nullableText,
    vendor: z.object({ id: text, name: text }).nullable().catch(null),
    media: z.array(teamMediaSchema).catch([]),
    latest_decision: z
      .object({
        to_state: text,
        rationale: nullableText,
        created_at: nullableText,
      })
      .nullable()
      .catch(null),
    decision_history: z
      .array(
        z.object({
          to_state: text,
          rationale: nullableText,
          created_at: nullableText,
        }),
      )
      .optional()
      .catch([]),
    automated_flag: z
      .object({
        reasons: z.array(z.string()).catch([]),
        risk_level: nullableText,
        created_at: nullableText,
      })
      .nullable()
      .optional()
      .catch(null),
  })
  .transform((listing) => ({
    ...listing,
    ...normalizeArtisanListingDetails(listing),
  }));
export type TeamListing = z.infer<typeof teamListingSchema>;

export const teamApplicationsResponseSchema = z.object({
  artisan_applications: z.array(teamApplicationSchema),
  count: z.number().int().min(0),
});

export const teamListingsResponseSchema = z.object({
  listings: z.array(teamListingSchema),
  count: z.number().int().min(0),
});

// An unknown outcome is treated as "skipped": telling the moderator to write
// personally is safer than promising a letter nobody queued.
export const teamDecisionResponseSchema = z.object({
  notification: z.enum(["queued", "skipped"]).catch("skipped"),
});
export const teamListingModerationResponseSchema =
  teamDecisionResponseSchema.extend({
    listing: z.object({
      id: z.string().min(1),
      state: text,
      updated_at: z.string().datetime(),
    }),
  });
export type TeamNotification = z.infer<
  typeof teamDecisionResponseSchema
>["notification"];
export type TeamListingModerationResult = z.infer<
  typeof teamListingModerationResponseSchema
>;

// ---------------------------------------------------------------------------
// Labels and available actions
// ---------------------------------------------------------------------------

export const teamRoleLabels: Record<TeamRole, string> = {
  compliance_reviewer: "Модератор",
  platform_admin: "Адміністратор",
};

export const teamApplicationStatusLabels: Record<string, string> = {
  pending: "Нова",
  under_review: "На розгляді",
  approved: "Схвалено",
  rejected: "Відхилено",
};

export const teamListingStateLabels: Record<string, string> = {
  submitted: "Нова",
  under_review: "На розгляді",
  changes_requested: "На доопрацюванні",
  approved: "Схвалено",
  rejected: "Відхилено",
};

export function teamApplicationActions(
  status: string,
): TeamApplicationTargetStatus[] {
  switch (status) {
    case "pending":
      return ["under_review", "approved", "rejected"];
    case "under_review":
      return ["approved", "rejected"];
    default:
      return [];
  }
}

export function teamListingActions(state: string): TeamListingTargetState[] {
  switch (state) {
    case "submitted":
      return ["under_review", "approved", "changes_requested", "rejected"];
    case "under_review":
      return ["approved", "changes_requested", "rejected"];
    case "approved":
      return ["rejected"];
    default:
      return [];
  }
}

/** Only absolute http(s) URLs may become links; anything else stays text. */
export function toSafeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}
