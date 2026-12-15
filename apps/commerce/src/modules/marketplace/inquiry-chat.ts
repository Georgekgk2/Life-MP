import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

export type InquiryStatus = "new" | "in_progress" | "completed" | "archived";

export const inquiryStatuses: InquiryStatus[] = [
  "new",
  "in_progress",
  "completed",
  "archived",
];

export const isInquiryStatuses: readonly string[] = inquiryStatuses;

export type BuyerContactChannel =
  "email" | "phone" | "telegram" | "viber" | "whatsapp" | "messenger";

export type InquiryMessageSender = "buyer" | "vendor";

export type InquiryRow = Record<string, unknown>;

export type InquiryListingInfo = {
  listing_title?: unknown;
  title?: unknown;
  listing_type?: unknown;
  vendor_name?: unknown;
  name?: unknown;
} | null;

export const INQUIRY_TOKEN_TTL_DAYS = 365;
export const INQUIRY_MESSAGE_HOURLY_CAP = 20;
export const INQUIRY_MESSAGE_DAILY_CAP = 100;

export function isInquiryChatEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env["INQUIRY_CHAT_ENABLED"] === "true";
}

export function generateBuyerThreadToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashBuyerThreadToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

/**
 * Strips ASCII control characters except newline and tab. CRLF (and a lone
 * CR) become LF before stripping, then the result is trimmed.
 */
export function sanitizeInquiryMessageBody(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let result = "";
  for (const char of normalized) {
    const code = char.codePointAt(0) ?? 0;
    const isAsciiControl = code <= 0x1f || code === 0x7f;
    if (isAsciiControl && char !== "\n" && char !== "\t") continue;
    result += char;
  }
  return result.trim();
}

export const inquiryMessageInputSchema = z.strictObject({
  body: z
    .string()
    .transform((value) => sanitizeInquiryMessageBody(value))
    .pipe(z.string().min(1).max(2000)),
});

export const vendorInquiryStatusSchema = z.strictObject({
  status: z.enum(["in_progress", "completed", "archived"]),
});

export const buyerExchangeInputSchema = z.strictObject({
  token: z.string().trim().min(20).max(128),
});

export class InquiryChatError extends Error {
  readonly statusCode: 404 | 409 | 422 | 429 | 503;
  readonly code: string;

  constructor(
    statusCode: 404 | 409 | 422 | 429 | 503,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "InquiryChatError";
    this.statusCode = statusCode;
    this.code = code;
  }

  /** Alias mirroring the HTTP status field name used elsewhere. */
  get status(): number {
    return this.statusCode;
  }
}

export function inquiryNotFoundError(): InquiryChatError {
  return new InquiryChatError(
    404,
    "inquiry_not_found",
    "Звернення не знайдено.",
  );
}

/**
 * Status state machine. `archived` is terminal (archived -> archived is the
 * only, idempotent, way out is none). `completed -> completed` is an
 * idempotent no-op that keeps the original `completed_at`.
 */
export function canTransitionInquiryStatus(
  from: InquiryStatus | string,
  to: InquiryStatus | string,
): boolean {
  const allowed: Record<string, string[]> = {
    new: ["in_progress", "completed", "archived"],
    in_progress: ["in_progress", "completed", "archived"],
    completed: ["completed", "archived"],
    archived: ["archived"],
  };
  return allowed[from]?.includes(to) ?? false;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function dateOrNull(value: unknown): Date | string | null {
  if (value instanceof Date) return value;
  if (typeof value === "string") return value;
  return null;
}

function listingTitleOf(
  listingInfo: InquiryListingInfo,
  fallback?: unknown,
): string | null {
  if (listingInfo) {
    const title = stringOrNull(listingInfo.listing_title ?? listingInfo.title);
    if (title !== null) return title;
  }
  return stringOrNull(fallback);
}

export function serializeInquiryMessage(row: InquiryRow): {
  id: unknown;
  inquiry_id: unknown;
  sender: unknown;
  body: unknown;
  created_at: unknown;
} {
  return {
    id: row["id"] ?? null,
    inquiry_id: row["inquiry_id"] ?? null,
    sender: row["sender"] ?? null,
    body: row["body"] ?? null,
    created_at: row["created_at"] ?? null,
  };
}

export function toVendorInquirySummary(
  row: InquiryRow,
  listingTitle: string | null,
  latestPreview: string | null,
  unreadCount: number,
): Record<string, unknown> {
  return {
    id: row["id"] ?? null,
    listing_id: row["listing_id"] ?? null,
    listing_title: listingTitle ?? stringOrNull(row["listing_title"]),
    buyer_name: row["buyer_name"] ?? null,
    buyer_contact_channel: row["buyer_contact_channel"] ?? null,
    buyer_contact_value: row["buyer_contact_value"] ?? null,
    quote_label: stringOrNull(row["quote_label"]),
    quote_price_uah: numberOrNull(row["quote_price_uah"]),
    status: row["status"] ?? null,
    completed_at: dateOrNull(row["completed_at"]),
    last_message_at: dateOrNull(row["last_message_at"]),
    latest_message_preview:
      typeof latestPreview === "string" ? latestPreview.slice(0, 120) : null,
    unread_count: unreadCount,
    created_at: dateOrNull(row["created_at"]),
  };
}

export function toBuyerInquirySummary(
  row: InquiryRow,
  listingTitle: string | null,
  vendorName: string | null,
  latestPreview: string | null,
  unreadCount: number,
): Record<string, unknown> {
  // Buyer-safe allow-list: never the token hash, vendor_id, or the buyer's
  // own stored contact value (the customer already knows their own contact
  // details; echoing them back here is unnecessary exposure).
  return {
    id: row["id"] ?? null,
    listing_id: row["listing_id"] ?? null,
    listing_title: listingTitle ?? stringOrNull(row["listing_title"]),
    vendor_name: vendorName ?? stringOrNull(row["vendor_name"]),
    status: row["status"] ?? null,
    quote_label: stringOrNull(row["quote_label"]),
    quote_price_uah: numberOrNull(row["quote_price_uah"]),
    last_message_at: dateOrNull(row["last_message_at"]),
    created_at: dateOrNull(row["created_at"]),
    completed_at: dateOrNull(row["completed_at"]),
    latest_message_preview:
      typeof latestPreview === "string" ? latestPreview.slice(0, 120) : null,
    unread_count: unreadCount,
  };
}

export type BuyerInquiryCursor = {
  last_message_at: string;
  id: string;
};

export function encodeBuyerInquiryCursor(cursor: BuyerInquiryCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeBuyerInquiryCursor(
  raw: string,
): BuyerInquiryCursor | null {
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    const lastMessageAt = parsed["last_message_at"];
    const id = parsed["id"];
    if (typeof lastMessageAt !== "string" || typeof id !== "string") {
      return null;
    }
    const time = new Date(lastMessageAt).getTime();
    if (!Number.isFinite(time) || id.length === 0) return null;
    return { last_message_at: new Date(time).toISOString(), id };
  } catch {
    return null;
  }
}

export function toBuyerInquiryThread(
  inquiry: InquiryRow,
  listingInfo: InquiryListingInfo,
  messages: InquiryRow[],
): Record<string, unknown> {
  // Strict allow-list: never vendor_id, buyer contact internals beyond the
  // buyer's own name, or buyer_token_hash (and never a raw token).
  return {
    id: inquiry["id"] ?? null,
    listing_id: inquiry["listing_id"] ?? null,
    listing_title: listingTitleOf(listingInfo, inquiry["listing_title"]),
    listing_type: listingInfo
      ? stringOrNull(listingInfo.listing_type)
      : stringOrNull(inquiry["listing_type"]),
    vendor_name: listingInfo
      ? stringOrNull(listingInfo.vendor_name ?? listingInfo.name)
      : stringOrNull(inquiry["vendor_name"]),
    buyer_name: inquiry["buyer_name"] ?? null,
    quote_label: stringOrNull(inquiry["quote_label"]),
    quote_price_uah: numberOrNull(inquiry["quote_price_uah"]),
    status: inquiry["status"] ?? null,
    completed_at: dateOrNull(inquiry["completed_at"]),
    last_message_at: dateOrNull(inquiry["last_message_at"]),
    messages: messages.map((message) => serializeInquiryMessage(message)),
  };
}

export function toVendorInquiryThread(
  inquiry: InquiryRow,
  listingInfo: InquiryListingInfo,
  messages: InquiryRow[],
): Record<string, unknown> {
  // Strict allow-list: buyer contact is visible to its own vendor only.
  // buyer_token_hash is never included.
  return {
    id: inquiry["id"] ?? null,
    listing_id: inquiry["listing_id"] ?? null,
    listing_title: listingTitleOf(listingInfo, inquiry["listing_title"]),
    listing_type: listingInfo
      ? stringOrNull(listingInfo.listing_type)
      : stringOrNull(inquiry["listing_type"]),
    vendor_name: listingInfo
      ? stringOrNull(listingInfo.vendor_name ?? listingInfo.name)
      : stringOrNull(inquiry["vendor_name"]),
    buyer_name: inquiry["buyer_name"] ?? null,
    buyer_contact_channel: inquiry["buyer_contact_channel"] ?? null,
    buyer_contact_value: inquiry["buyer_contact_value"] ?? null,
    quote_variant_index: numberOrNull(inquiry["quote_variant_index"]),
    quote_label: stringOrNull(inquiry["quote_label"]),
    quote_price_uah: numberOrNull(inquiry["quote_price_uah"]),
    status: inquiry["status"] ?? null,
    completed_at: dateOrNull(inquiry["completed_at"]),
    last_message_at: dateOrNull(inquiry["last_message_at"]),
    created_at: dateOrNull(inquiry["created_at"]),
    messages: messages.map((message) => serializeInquiryMessage(message)),
  };
}
