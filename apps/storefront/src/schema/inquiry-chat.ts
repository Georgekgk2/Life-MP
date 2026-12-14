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
