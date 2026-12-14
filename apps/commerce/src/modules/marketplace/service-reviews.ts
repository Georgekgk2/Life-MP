import { z } from "zod";
import { findHighRiskComplianceReasons } from "../ai-draft/listing-compliance-guard.js";
import {
  isInquiryChatEnabled,
  sanitizeInquiryMessageBody,
} from "./inquiry-chat.js";

export type ServiceReviewModerationStatus = "pending" | "approved" | "hidden";

export type ServiceReviewRow = Record<string, unknown>;

export type RatingSummary = {
  average_rating: number;
  review_count: number;
  breakdown: { 1: number; 2: number; 3: number; 4: number; 5: number };
};

export type PublicServiceReview = {
  id: unknown;
  rating: unknown;
  body: unknown;
  author_display_name: unknown;
  published_at: unknown;
};

export type BuyerOwnReview = {
  id: unknown;
  rating: unknown;
  body: unknown;
  author_display_name: unknown;
  moderation_status: unknown;
  created_at: unknown;
  published_at: unknown;
};

export const SERVICE_REVIEW_WINDOW_DAYS = 90;

export function isServiceReviewsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env["SERVICE_REVIEWS_ENABLED"] === "true" && isInquiryChatEnabled(env);
}

export const submitServiceReviewInputSchema = z.strictObject({
  rating: z.number().int().min(1).max(5),
  body: z
    .string()
    .transform((value) => sanitizeInquiryMessageBody(value))
    .pipe(z.string().min(3).max(1000)),
  display_name: z
    .string()
    .transform((value) => sanitizeInquiryMessageBody(value))
    .pipe(z.string().min(1).max(80))
    .optional(),
});

export const moderateServiceReviewInputSchema = z.strictObject({
  target_status: z.enum(["approved", "hidden"]),
  rationale: z
    .string()
    .transform((value) => sanitizeInquiryMessageBody(value))
    .pipe(z.string().min(3).max(1000)),
});

export class ServiceReviewError extends Error {
  readonly statusCode: 403 | 404 | 409 | 422 | 503;
  readonly code: string;

  constructor(
    statusCode: 403 | 404 | 409 | 422 | 503,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "ServiceReviewError";
    this.statusCode = statusCode;
    this.code = code;
  }

  get status(): number {
    return this.statusCode;
  }
}

export function serviceReviewNotFoundError(): ServiceReviewError {
  return new ServiceReviewError(404, "review_not_found", "Відгук не знайдено.");
}

/**
 * Prefill/priority hint for the staff queue only. NEVER auto-approves:
 * every submitted review stays `pending` regardless of the result.
 */
export function prefillServiceReviewComplianceReasons(body: string): string[] {
  return findHighRiskComplianceReasons({
    title: "",
    description: body,
    listing_type: "service",
    price_variants: [],
  });
}

function dateOrNull(value: unknown): Date | string | null {
  if (value instanceof Date) return value;
  if (typeof value === "string") return value;
  return null;
}

/** STRICT allow-list: never inquiry_id, contacts, moderation internals. */
export function toPublicServiceReview(
  row: ServiceReviewRow,
): PublicServiceReview {
  return {
    id: row["id"] ?? null,
    rating: row["rating"] ?? null,
    body: row["body"] ?? null,
    author_display_name: row["author_display_name"] ?? null,
    published_at: dateOrNull(row["published_at"]),
  };
}

export function toBuyerOwnReview(row: ServiceReviewRow): BuyerOwnReview {
  return {
    id: row["id"] ?? null,
    rating: row["rating"] ?? null,
    body: row["body"] ?? null,
    author_display_name: row["author_display_name"] ?? null,
    moderation_status: row["moderation_status"] ?? null,
    created_at: dateOrNull(row["created_at"]),
    published_at: dateOrNull(row["published_at"]),
  };
}

export function toAdminServiceReview(
  row: ServiceReviewRow,
  listingTitle: string | null,
  vendorName: string | null,
): Record<string, unknown> {
  return {
    id: row["id"] ?? null,
    listing_id: row["listing_id"] ?? null,
    listing_title: listingTitle ?? row["listing_title"] ?? null,
    vendor_id: row["vendor_id"] ?? null,
    vendor_name: vendorName ?? row["vendor_name"] ?? null,
    inquiry_id: row["inquiry_id"] ?? null,
    rating: row["rating"] ?? null,
    body: row["body"] ?? null,
    author_display_name: row["author_display_name"] ?? null,
    moderation_status: row["moderation_status"] ?? null,
    moderation_reason: row["moderation_reason"] ?? null,
    compliance_flags: row["compliance_flags"] ?? null,
    created_at: dateOrNull(row["created_at"]),
    published_at: dateOrNull(row["published_at"]),
    moderated_by: row["moderated_by"] ?? null,
    moderated_at: dateOrNull(row["moderated_at"]),
  };
}

export function computeRatingSummary(ratings: number[]): RatingSummary | null {
  if (ratings.length === 0) return null;
  const breakdown: RatingSummary["breakdown"] = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };
  let sum = 0;
  for (const rating of ratings) {
    sum += rating;
    if (
      rating === 1 ||
      rating === 2 ||
      rating === 3 ||
      rating === 4 ||
      rating === 5
    ) {
      breakdown[rating] += 1;
    }
  }
  const count = ratings.length;
  return {
    average_rating: Math.round((sum / count) * 10) / 10,
    review_count: count,
    breakdown,
  };
}
