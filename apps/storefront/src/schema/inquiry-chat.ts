import { z } from "zod";

export const inquiryStatusSchema = z.enum([
  "new",
  "in_progress",
  "completed",
  "archived",
]);

export const inquiryMessageSchema = z.object({
  id: z.string(),
  inquiry_id: z.string(),
  sender: z.enum(["buyer", "vendor"]),
  body: z.string(),
  created_at: z.string(),
});

export const serviceReviewModerationStatusSchema = z.enum([
  "pending",
  "approved",
  "hidden",
]);

export const buyerOwnReviewSchema = z.object({
  id: z.string(),
  rating: z.number().int().min(1).max(5),
  body: z.string(),
  author_display_name: z.string(),
  moderation_status: serviceReviewModerationStatusSchema,
  created_at: z.string(),
  published_at: z.string().nullable().catch(null),
});

export const buyerReviewStateSchema = z.object({
  enabled: z.boolean().catch(false),
  eligible: z.boolean().catch(false),
  reason: z
    .enum([
      "ok",
      "disabled",
      "not_completed",
      "window_closed",
      "not_service",
      "already_submitted",
    ])
    .catch("disabled"),
  existing_review: buyerOwnReviewSchema.nullable().catch(null),
});

export const ratingSummarySchema = z.object({
  average_rating: z.number().min(1).max(5),
  review_count: z.number().int().min(1),
  breakdown: z
    .record(z.string(), z.number().int().min(0))
    .optional()
    .catch(undefined),
});

export const publicServiceReviewSchema = z.object({
  id: z.string(),
  rating: z.number().int().min(1).max(5),
  body: z.string(),
  author_display_name: z.string(),
  published_at: z.string(),
});

export const adminServiceReviewSchema = z.object({
  id: z.string(),
  listing_id: z.string(),
  listing_title: z.string().catch(""),
  vendor_id: z.string(),
  vendor_name: z.string().catch(""),
  inquiry_id: z.string(),
  rating: z.number().int().min(1).max(5),
  body: z.string(),
  author_display_name: z.string(),
  moderation_status: serviceReviewModerationStatusSchema,
  moderation_reason: z.string().nullable().catch(null),
  compliance_flags: z.array(z.string()).nullable().catch(null),
  created_at: z.string(),
  published_at: z.string().nullable().catch(null),
  moderated_by: z.string().nullable().catch(null),
  moderated_at: z.string().nullable().catch(null),
});

export const buyerInquiryThreadSchema = z.object({
  id: z.string(),
  listing_id: z.string(),
  listing_title: z.string().catch(""),
  listing_type: z.enum(["product", "service"]).catch("service"),
  vendor_name: z.string().catch(""),
  buyer_name: z.string(),
  quote_label: z.string().nullable().catch(null),
  quote_price_uah: z.number().nullable().catch(null),
  status: inquiryStatusSchema,
  completed_at: z.string().nullable().catch(null),
  last_message_at: z.string(),
  messages: z.array(inquiryMessageSchema).catch([]),
  review_state: buyerReviewStateSchema.optional().catch(undefined),
});

export const vendorInquirySummarySchema = z.object({
  id: z.string(),
  listing_id: z.string(),
  listing_title: z.string().catch(""),
  buyer_name: z.string(),
  buyer_contact_channel: z.enum([
    "email",
    "phone",
    "telegram",
    "viber",
    "whatsapp",
    "messenger",
  ]),
  buyer_contact_value: z.string(),
  quote_label: z.string().nullable().catch(null),
  quote_price_uah: z.number().nullable().catch(null),
  status: inquiryStatusSchema,
  completed_at: z.string().nullable().catch(null),
  last_message_at: z.string(),
  latest_message_preview: z.string().catch(""),
  unread_count: z.number().int().min(0).catch(0),
  created_at: z.string(),
});

export const vendorInquiryThreadSchema = vendorInquirySummarySchema
  .omit({ latest_message_preview: true, unread_count: true })
  .extend({
    messages: z.array(inquiryMessageSchema).catch([]),
  });

export type InquiryStatus = z.infer<typeof inquiryStatusSchema>;
export type InquiryMessage = z.infer<typeof inquiryMessageSchema>;
export type BuyerInquiryThread = z.infer<typeof buyerInquiryThreadSchema>;
export type VendorInquirySummary = z.infer<typeof vendorInquirySummarySchema>;
export type VendorInquiryThread = z.infer<typeof vendorInquiryThreadSchema>;
export type ServiceReviewModerationStatus = z.infer<
  typeof serviceReviewModerationStatusSchema
>;
export type BuyerOwnReview = z.infer<typeof buyerOwnReviewSchema>;
export type BuyerReviewState = z.infer<typeof buyerReviewStateSchema>;
export type RatingSummary = z.infer<typeof ratingSummarySchema>;
export type PublicServiceReview = z.infer<typeof publicServiceReviewSchema>;
export type AdminServiceReview = z.infer<typeof adminServiceReviewSchema>;
