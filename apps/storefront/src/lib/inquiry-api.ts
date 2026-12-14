import { z } from "zod";

import {
  buyerInquiryThreadSchema,
  inquiryMessageSchema,
  inquiryStatusSchema,
  vendorInquirySummarySchema,
  vendorInquiryThreadSchema,
  type BuyerInquiryThread,
  type InquiryMessage,
  type InquiryStatus,
  type VendorInquirySummary,
  type VendorInquiryThread,
} from "@/schema/inquiry-chat";

export type {
  BuyerInquiryThread,
  InquiryMessage,
  InquiryStatus,
  VendorInquirySummary,
  VendorInquiryThread,
} from "@/schema/inquiry-chat";

const REQUEST_TIMEOUT_MS = 10_000;
const BUYER_API_BASE = "/inquiry/api";
const VENDOR_API_BASE = "/artisan/api/inquiries";

export type InquiryApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "validation"
  | "not_found"
  | "conflict"
  | "payload_too_large"
  | "rate_limited"
  | "network"
  | "server";

export class InquiryApiError extends Error {
  readonly status: number;
  readonly code: InquiryApiErrorCode;

  constructor(status: number, code: InquiryApiErrorCode, message: string) {
    super(message);
    this.name = "InquiryApiError";
    this.status = status;
    this.code = code;
  }
}

function serverError(): InquiryApiError {
  return new InquiryApiError(
    502,
    "server",
    "Тимчасова помилка сервера. Спробуйте ще раз за хвилину.",
  );
}

function mapStatusToError(status: number): InquiryApiError {
  switch (status) {
    case 400:
    case 422:
      return new InquiryApiError(
        status,
        "validation",
        "Перевірте повідомлення та спробуйте ще раз.",
      );
    case 401:
      return new InquiryApiError(
        401,
        "unauthorized",
        "Сесія завершилася. Увійдіть ще раз або відкрийте діалог за посиланням із листа.",
      );
    case 403:
      return new InquiryApiError(
        403,
        "forbidden",
        "Немає доступу до цього діалогу.",
      );
    case 404:
      return new InquiryApiError(
        404,
        "not_found",
        "Діалог не знайдено. Можливо, посилання застаріло або діалог уже видалено.",
      );
    case 409:
      return new InquiryApiError(
        409,
        "conflict",
        "Діалог уже завершено або архівовано — нові повідомлення недоступні.",
      );
    case 413:
      return new InquiryApiError(
        413,
        "payload_too_large",
        "Повідомлення завелике. Скоротіть текст і спробуйте ще раз.",
      );
    case 429:
      return new InquiryApiError(
        429,
        "rate_limited",
        "Забагато запитів. Зачекайте кілька хвилин і спробуйте ще раз.",
      );
    case 503:
      return new InquiryApiError(
        503,
        "server",
        "Діалог тимчасово недоступний. Спробуйте ще раз за хвилину.",
      );
    case 0:
      return new InquiryApiError(
        0,
        "network",
        "Не вдалося з’єднатися із сервером. Перевірте інтернет-з’єднання та спробуйте ще раз.",
      );
    default:
      return new InquiryApiError(
        status,
        "server",
        "Тимчасова помилка сервера. Спробуйте ще раз за хвилину.",
      );
  }
}

async function requestJson(
  path: string,
  init: { method: "GET" | "POST" | "PATCH"; body?: unknown },
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method,
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(init.body !== undefined
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(init.body),
          }
        : {}),
    });
  } catch {
    throw mapStatusToError(0);
  }
  if (!response.ok) {
    throw mapStatusToError(response.status);
  }
  try {
    return (await response.json()) as unknown;
  } catch {
    throw serverError();
  }
}

function parseOrThrow<Schema extends z.ZodType>(
  schema: Schema,
  data: unknown,
): z.infer<Schema> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw serverError();
  }
  return parsed.data;
}

function asRecord(data: unknown): Record<string, unknown> | null {
  return data && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : null;
}

/**
 * Commerce's message serializer may omit `inquiry_id` even though the shared
 * schema requires it. Fill it from the parent thread when known so a valid
 * stored message is never mistaken for a malformed response.
 */
function withMessageInquiryId(message: unknown, inquiryId: string): unknown {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return message;
  }
  const record = message as Record<string, unknown>;
  return typeof record["inquiry_id"] === "string" && record["inquiry_id"]
    ? message
    : { ...record, inquiry_id: inquiryId };
}

function withThreadMessages(data: unknown, fallbackId: string): unknown {
  const record = asRecord(data);
  if (!record || !Array.isArray(record["messages"])) {
    return data;
  }
  const threadId =
    typeof record["id"] === "string" && record["id"]
      ? record["id"]
      : fallbackId;
  return {
    ...record,
    messages: record["messages"].map((message) =>
      withMessageInquiryId(message, threadId),
    ),
  };
}

function withSingleMessage(data: unknown, inquiryId: string): unknown {
  const record = asRecord(data);
  if (!record || !("message" in record)) {
    return data;
  }
  return {
    ...record,
    message: withMessageInquiryId(record["message"], inquiryId),
  };
}

/** Commerce wraps threads differently per endpoint; accept every envelope. */
function unwrapThread(data: unknown): unknown {
  const record = asRecord(data);
  if (!record) {
    return data;
  }
  if ("thread" in record) {
    return record["thread"];
  }
  if ("inquiry" in record) {
    return record["inquiry"];
  }
  return data;
}

const buyerPostMessageSchema = z.object({
  message: inquiryMessageSchema,
  thread_status: inquiryStatusSchema,
});

const buyerPostMessageStatusSchema = z.object({
  message: inquiryMessageSchema,
  status: inquiryStatusSchema,
});

const vendorPostMessageSchema = z.object({
  message: inquiryMessageSchema,
  status: inquiryStatusSchema,
});

const vendorPostMessageThreadStatusSchema = z.object({
  message: inquiryMessageSchema,
  thread_status: inquiryStatusSchema,
});

const vendorStatusUpdateSchema = z.object({
  id: z.string(),
  status: inquiryStatusSchema,
  completed_at: z.string().nullable().catch(null),
});

/**
 * Exchanges the fragment token from the buyer's e-mail link for an httpOnly
 * cookie on the BFF. The token itself is never returned to the caller.
 */
export async function exchangeBuyerInquiryToken(
  token: string,
): Promise<BuyerInquiryThread> {
  const data = await requestJson(`${BUYER_API_BASE}/exchange`, {
    method: "POST",
    body: { token },
  });
  return parseOrThrow(
    buyerInquiryThreadSchema,
    withThreadMessages(unwrapThread(data), ""),
  );
}

export async function fetchBuyerInquiryThread(
  since?: string,
): Promise<BuyerInquiryThread> {
  const suffix = since ? `?since=${encodeURIComponent(since)}` : "";
  const data = await requestJson(`${BUYER_API_BASE}/thread${suffix}`, {
    method: "GET",
  });
  return parseOrThrow(
    buyerInquiryThreadSchema,
    withThreadMessages(unwrapThread(data), ""),
  );
}

export async function postBuyerInquiryMessage(
  body: string,
): Promise<{ message: InquiryMessage; thread_status: InquiryStatus }> {
  // The single-message response carries no parent inquiry id, so the fallback
  // is empty when the server omits the field (the message itself is valid).
  const rawData = await requestJson(`${BUYER_API_BASE}/thread`, {
    method: "POST",
    body: { body },
  });
  const data = withSingleMessage(rawData, "");
  const parsed = buyerPostMessageSchema.safeParse(data);
  if (parsed.success) {
    return parsed.data;
  }
  const parsedWithStatus = buyerPostMessageStatusSchema.safeParse(data);
  if (parsedWithStatus.success) {
    return {
      message: parsedWithStatus.data.message,
      thread_status: parsedWithStatus.data.status,
    };
  }
  throw serverError();
}

export async function fetchVendorInquiries(filters?: {
  listingId?: string;
  status?: InquiryStatus;
}): Promise<{ inquiries: VendorInquirySummary[]; chat_enabled: boolean }> {
  const query = new URLSearchParams();
  if (filters?.listingId) {
    query.set("listing_id", filters.listingId);
  }
  if (filters?.status) {
    query.set("status", filters.status);
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const data = await requestJson(`${VENDOR_API_BASE}${suffix}`, {
    method: "GET",
  });

  if (Array.isArray(data)) {
    return {
      inquiries: data.flatMap((item) => {
        const parsed = vendorInquirySummarySchema.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      }),
      chat_enabled: false,
    };
  }

  const record = asRecord(data);
  const rawInquiries = record?.["inquiries"];
  if (!Array.isArray(rawInquiries)) {
    throw serverError();
  }
  return {
    inquiries: rawInquiries.flatMap((item) => {
      const parsed = vendorInquirySummarySchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }),
    chat_enabled: record?.["chat_enabled"] === true,
  };
}

export async function fetchVendorInquiryThread(
  inquiryId: string,
): Promise<VendorInquiryThread> {
  const data = await requestJson(
    `${VENDOR_API_BASE}/${encodeURIComponent(inquiryId)}`,
    { method: "GET" },
  );
  return parseOrThrow(
    vendorInquiryThreadSchema,
    withThreadMessages(unwrapThread(data), inquiryId),
  );
}

export async function postVendorInquiryMessage(
  inquiryId: string,
  body: string,
): Promise<{ message: InquiryMessage; status: InquiryStatus }> {
  const rawData = await requestJson(
    `${VENDOR_API_BASE}/${encodeURIComponent(inquiryId)}/messages`,
    { method: "POST", body: { body } },
  );
  const data = withSingleMessage(rawData, inquiryId);
  const parsed = vendorPostMessageSchema.safeParse(data);
  if (parsed.success) {
    return parsed.data;
  }
  const parsedWithThreadStatus =
    vendorPostMessageThreadStatusSchema.safeParse(data);
  if (parsedWithThreadStatus.success) {
    return {
      message: parsedWithThreadStatus.data.message,
      status: parsedWithThreadStatus.data.thread_status,
    };
  }
  throw serverError();
}

export async function updateVendorInquiryStatus(
  inquiryId: string,
  status: "in_progress" | "completed" | "archived",
): Promise<{ id: string; status: InquiryStatus; completed_at: string | null }> {
  const data = await requestJson(
    `${VENDOR_API_BASE}/${encodeURIComponent(inquiryId)}/status`,
    { method: "PATCH", body: { status } },
  );
  return parseOrThrow(vendorStatusUpdateSchema, unwrapThread(data));
}
