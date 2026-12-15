import { z } from "zod";

import {
  customerAddressDtoSchema,
  customerDtoSchema,
  type CustomerDtoParsed,
} from "@/schema/customer-account";
import {
  buyerInquiryThreadSchema,
  inquiryMessageSchema,
  inquiryStatusSchema,
  type BuyerInquiryThread,
  type InquiryMessage,
  type InquiryStatus,
} from "@/schema/inquiry-chat";

export type { BuyerInquiryThread, InquiryStatus };

const REQUEST_TIMEOUT_MS = 10_000;
const CUSTOMER_API_BASE = "/account/api";

export type CustomerDto = {
  id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  company_name?: string | null;
};

export type CustomerAddressDto = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  company?: string | null;
  address_1?: string | null;
  address_2?: string | null;
  city?: string | null;
  province?: string | null;
  postal_code?: string | null;
  country_code?: string | null;
  phone?: string | null;
  [k: string]: unknown;
};

export type CustomerAddressInput = {
  first_name?: string | null;
  last_name?: string | null;
  company?: string | null;
  address_1?: string | null;
  address_2?: string | null;
  city?: string | null;
  province?: string | null;
  postal_code?: string | null;
  country_code?: string | null;
  phone?: string | null;
  metadata?: Record<string, unknown> | null;
  [k: string]: unknown;
};

export type CustomerApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "validation"
  | "not_found"
  | "conflict"
  | "inquiry_closed"
  | "rate_limited"
  | "invalid_token"
  | "cross_site"
  | "unavailable"
  | "service_unavailable"
  | "network"
  | "server";

export class CustomerApiError extends Error {
  readonly status: number;
  readonly code: CustomerApiErrorCode;

  constructor(status: number, code: CustomerApiErrorCode, message: string) {
    super(message);
    this.name = "CustomerApiError";
    this.status = status;
    this.code = code;
  }
}

const MESSAGES: Record<CustomerApiErrorCode, string> = {
  unauthorized:
    "Сесія завершилася або ви ще не увійшли. Увійдіть ще раз, щоб продовжити.",
  forbidden: "Немає доступу до цього облікового запису.",
  validation: "Перевірте дані та спробуйте ще раз.",
  not_found: "Запис не знайдено. Оновіть сторінку та спробуйте ще раз.",
  conflict: "Такий обліковий запис уже існує. Спробуйте увійти.",
  inquiry_closed:
    "Діалог архівовано — нові повідомлення недоступні. Відгук можна залишити на сторінці діалогу за посиланням із листа.",
  rate_limited: "Забагато спроб. Зачекайте кілька хвилин і спробуйте ще раз.",
  invalid_token:
    "Посилання для скидання пароля недійсне або застаріле. Запросіть нове посилання.",
  cross_site: "Запит заблоковано. Спробуйте ще раз зі сторінки сайту.",
  unavailable: "Тимчасово недоступно. Спробуйте ще раз трохи згодом.",
  service_unavailable:
    "Сервіс тимчасово недоступний. Спробуйте ще раз трохи згодом.",
  network:
    "Не вдалося з’єднатися із сервером. Перевірте інтернет-з’єднання та спробуйте ще раз.",
  server: "Тимчасова помилка сервера. Спробуйте ще раз за хвилину.",
};

function serverError(): CustomerApiError {
  return new CustomerApiError(502, "server", MESSAGES.server);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      credentials: "include",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new CustomerApiError(0, "network", MESSAGES.network);
  }
}

async function safeJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

const KNOWN_CODES = new Set<string>(Object.keys(MESSAGES));

async function mapResponseToError(
  response: Response,
): Promise<CustomerApiError> {
  const status = response.status;
  const body = await safeJson<{ code?: unknown }>(response);
  const serverCode =
    typeof body?.code === "string" && KNOWN_CODES.has(body.code)
      ? (body.code as CustomerApiErrorCode)
      : undefined;

  if (serverCode === "invalid_token") {
    return new CustomerApiError(401, "invalid_token", MESSAGES.invalid_token);
  }
  if (serverCode === "unavailable") {
    return new CustomerApiError(503, "unavailable", MESSAGES.unavailable);
  }
  if (serverCode === "service_unavailable") {
    return new CustomerApiError(
      503,
      "service_unavailable",
      MESSAGES.service_unavailable,
    );
  }
  if (serverCode) {
    return new CustomerApiError(status, serverCode, MESSAGES[serverCode]);
  }

  switch (status) {
    case 400:
    case 422:
      return new CustomerApiError(status, "validation", MESSAGES.validation);
    case 401:
      return new CustomerApiError(401, "unauthorized", MESSAGES.unauthorized);
    case 403:
      return new CustomerApiError(403, "forbidden", MESSAGES.forbidden);
    case 404:
      return new CustomerApiError(404, "not_found", MESSAGES.not_found);
    case 409:
      return new CustomerApiError(409, "conflict", MESSAGES.conflict);
    case 429:
      return new CustomerApiError(429, "rate_limited", MESSAGES.rate_limited);
    case 503:
      return new CustomerApiError(
        503,
        "service_unavailable",
        MESSAGES.service_unavailable,
      );
    default:
      return serverError();
  }
}

export function getCustomerApiBase(): string {
  return CUSTOMER_API_BASE;
}

function toCustomerDto(input: CustomerDtoParsed): CustomerDto {
  return {
    id: input.id,
    email: input.email,
    first_name: input.first_name ?? null,
    last_name: input.last_name ?? null,
    phone: input.phone ?? null,
    company_name: input.company_name ?? null,
  };
}

async function parseCustomerResponse(response: Response): Promise<CustomerDto> {
  const data = await safeJson<{ customer?: unknown }>(response);
  const parsed = customerDtoSchema.safeParse(data?.customer);
  if (!parsed.success) throw serverError();
  return toCustomerDto(parsed.data);
}

async function postJson(url: string, body?: unknown): Promise<Response> {
  return fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

export async function loginCustomer(input: {
  email: string;
  password: string;
}): Promise<CustomerDto> {
  const res = await postJson(`${CUSTOMER_API_BASE}/login`, input);
  if (!res.ok) throw await mapResponseToError(res);
  return parseCustomerResponse(res);
}

export async function registerCustomer(input: {
  email: string;
  password: string;
  first_name?: string;
  last_name?: string;
  phone?: string;
}): Promise<CustomerDto> {
  const res = await postJson(`${CUSTOMER_API_BASE}/register`, input);
  if (!res.ok) throw await mapResponseToError(res);
  return parseCustomerResponse(res);
}

export async function logoutCustomer(): Promise<void> {
  const res = await postJson(`${CUSTOMER_API_BASE}/logout`);
  if (!res.ok && res.status !== 401) {
    throw await mapResponseToError(res);
  }
}

/**
 * Resolves to `null` when there is no session cookie (the BFF answers
 * `200 {customer: null}` for anonymous probes so the header probe on public
 * pages does not emit a browser console 401). Throws on real errors.
 */
export async function fetchCustomerMe(): Promise<CustomerDto | null> {
  const res = await fetchWithTimeout(`${CUSTOMER_API_BASE}/me`, {
    method: "GET",
  });
  if (!res.ok) throw await mapResponseToError(res);
  const data = await safeJson<{ customer?: unknown }>(res);
  if (data?.customer === null) return null;
  const parsed = customerDtoSchema.safeParse(data?.customer);
  if (!parsed.success) throw serverError();
  return toCustomerDto(parsed.data);
}

export async function updateCustomerMe(
  input: Partial<
    Pick<CustomerDto, "first_name" | "last_name" | "phone" | "company_name">
  >,
): Promise<CustomerDto> {
  const res = await postJson(`${CUSTOMER_API_BASE}/me`, input);
  if (!res.ok) throw await mapResponseToError(res);
  return parseCustomerResponse(res);
}

export async function fetchCustomerAddresses(): Promise<CustomerAddressDto[]> {
  const res = await fetchWithTimeout(`${CUSTOMER_API_BASE}/addresses`, {
    method: "GET",
  });
  if (!res.ok) throw await mapResponseToError(res);
  const data = await safeJson<{ addresses?: unknown }>(res);
  if (!Array.isArray(data?.addresses)) throw serverError();
  const addresses: CustomerAddressDto[] = [];
  for (const entry of data.addresses) {
    const parsed = customerAddressDtoSchema.safeParse(entry);
    if (!parsed.success) throw serverError();
    addresses.push(parsed.data as CustomerAddressDto);
  }
  return addresses;
}

export async function createCustomerAddress(
  input: CustomerAddressInput,
): Promise<CustomerDto> {
  const res = await postJson(`${CUSTOMER_API_BASE}/addresses`, input);
  if (!res.ok) throw await mapResponseToError(res);
  return parseCustomerResponse(res);
}

export async function updateCustomerAddress(
  id: string,
  input: CustomerAddressInput,
): Promise<CustomerDto> {
  const res = await postJson(
    `${CUSTOMER_API_BASE}/addresses/${encodeURIComponent(id)}`,
    input,
  );
  if (!res.ok) throw await mapResponseToError(res);
  return parseCustomerResponse(res);
}

export async function deleteCustomerAddress(
  id: string,
): Promise<{ id: string; deleted: true }> {
  const res = await fetchWithTimeout(
    `${CUSTOMER_API_BASE}/addresses/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  if (!res.ok) throw await mapResponseToError(res);
  const data = await safeJson<{ id?: unknown; deleted?: unknown }>(res);
  if (data?.deleted !== true || typeof data.id !== "string") {
    throw serverError();
  }
  return { id: data.id, deleted: true };
}

export async function fetchCustomerOrders(): Promise<unknown> {
  const res = await fetchWithTimeout(`${CUSTOMER_API_BASE}/orders`, {
    method: "GET",
  });
  if (!res.ok) throw await mapResponseToError(res);
  const data = await safeJson<unknown>(res);
  if (data === null) throw serverError();
  return data;
}

export async function requestCustomerPasswordReset(
  email: string,
): Promise<void> {
  const res = await postJson(`${CUSTOMER_API_BASE}/password-reset/request`, {
    email,
  });
  if (!res.ok) throw await mapResponseToError(res);
}

export async function confirmCustomerPasswordReset(input: {
  token: string;
  password: string;
}): Promise<void> {
  const res = await postJson(
    `${CUSTOMER_API_BASE}/password-reset/confirm`,
    input,
  );
  if (!res.ok) throw await mapResponseToError(res);
}

// --- Buyer cabinet inquiries (account-scoped thread list/detail/messages) --

/** Message DTO mirrors the shared inquiry-chat message shape. */
export type BuyerInquiryMessageDto = InquiryMessage;

/** One row of the cabinet inquiry list as returned by Commerce. */
export type CustomerInquirySummaryDto = {
  id: string;
  listing_id: string;
  listing_title: string;
  vendor_name: string;
  status: InquiryStatus;
  quote_label: string | null;
  quote_price_uah: number | null;
  last_message_at: string;
  created_at: string;
  completed_at: string | null;
  latest_message_preview: string;
  unread_count: number;
};

const customerInquirySummarySchema = z.object({
  id: z.string(),
  listing_id: z.string(),
  listing_title: z.string().catch(""),
  vendor_name: z.string().catch(""),
  status: inquiryStatusSchema,
  quote_label: z.string().nullable().catch(null),
  quote_price_uah: z.number().nullable().catch(null),
  last_message_at: z.string().catch(""),
  created_at: z.string().catch(""),
  completed_at: z.string().nullable().catch(null),
  latest_message_preview: z.string().nullable().catch(""),
  unread_count: z.number().int().min(0).catch(0),
});

function asRecord(data: unknown): Record<string, unknown> | null {
  return data && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : null;
}

/**
 * Commerce's message serializer may omit `inquiry_id`; fill it from the
 * parent thread (same tolerance as inquiry-api) before schema parsing.
 */
function withMessageInquiryId(message: unknown, inquiryId: string): unknown {
  const record = asRecord(message);
  if (!record) return message;
  return typeof record["inquiry_id"] === "string" && record["inquiry_id"]
    ? message
    : { ...record, inquiry_id: inquiryId };
}

/**
 * True only when the buyer cookie thread (`fetchBuyerInquiryThread`) is the
 * very thread selected in the cabinet. The token-flow review CTA on
 * /inquiry acts on the cookie thread, so it must be offered only for that
 * thread — never for a different account thread.
 */
export function isCookieInquiryThread(
  cookieThreadId: string | null | undefined,
  selectedThreadId: string,
): boolean {
  return (
    typeof cookieThreadId === "string" &&
    cookieThreadId.length > 0 &&
    cookieThreadId === selectedThreadId
  );
}

export async function fetchCustomerInquiries(input?: {
  limit?: number;
  cursor?: string | null;
}): Promise<{
  inquiries: CustomerInquirySummaryDto[];
  next_cursor: string | null;
}> {
  const query = new URLSearchParams();
  if (
    input?.limit !== undefined &&
    Number.isFinite(input.limit) &&
    input.limit > 0
  ) {
    query.set("limit", String(Math.trunc(input.limit)));
  }
  if (input?.cursor) {
    query.set("cursor", input.cursor);
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const res = await fetchWithTimeout(
    `${CUSTOMER_API_BASE}/inquiries${suffix}`,
    {
      method: "GET",
    },
  );
  if (!res.ok) throw await mapResponseToError(res);
  const data = await safeJson<{ inquiries?: unknown; next_cursor?: unknown }>(
    res,
  );
  if (!Array.isArray(data?.inquiries)) throw serverError();
  return {
    inquiries: data.inquiries.flatMap((item) => {
      const parsed = customerInquirySummarySchema.safeParse(item);
      if (!parsed.success) return [];
      return [
        {
          ...parsed.data,
          latest_message_preview: parsed.data.latest_message_preview ?? "",
        },
      ];
    }),
    next_cursor: typeof data.next_cursor === "string" ? data.next_cursor : null,
  };
}

export async function fetchCustomerInquiry(
  id: string,
): Promise<{ thread: BuyerInquiryThread; messages: BuyerInquiryMessageDto[] }> {
  const res = await fetchWithTimeout(
    `${CUSTOMER_API_BASE}/inquiries/${encodeURIComponent(id)}`,
    { method: "GET" },
  );
  if (!res.ok) throw await mapResponseToError(res);
  const data = await safeJson<unknown>(res);
  const record = asRecord(data);
  if (!record) throw serverError();
  const rawThread = asRecord(record["thread"]) ?? record;
  const threadId =
    typeof rawThread["id"] === "string" && rawThread["id"]
      ? rawThread["id"]
      : id;
  const rawMessages = Array.isArray(record["messages"])
    ? record["messages"]
    : Array.isArray(rawThread["messages"])
      ? rawThread["messages"]
      : [];
  const parsed = buyerInquiryThreadSchema.safeParse({
    ...rawThread,
    id: threadId,
    messages: rawMessages.map((message) =>
      withMessageInquiryId(message, threadId),
    ),
  });
  if (!parsed.success) throw serverError();
  return { thread: parsed.data, messages: parsed.data.messages };
}

export async function postCustomerInquiryMessage(
  id: string,
  body: string,
): Promise<{ message: BuyerInquiryMessageDto; thread_status: string }> {
  const res = await postJson(
    `${CUSTOMER_API_BASE}/inquiries/${encodeURIComponent(id)}/messages`,
    { body },
  );
  if (!res.ok) throw await mapResponseToError(res);
  const data = await safeJson<unknown>(res);
  const record = asRecord(data);
  if (!record) throw serverError();
  const message = inquiryMessageSchema.safeParse(
    withMessageInquiryId(record["message"], id),
  );
  if (!message.success) throw serverError();
  const rawStatus = record["thread_status"] ?? record["status"];
  const status = inquiryStatusSchema.safeParse(rawStatus);
  return {
    message: message.data,
    thread_status: status.success ? status.data : "in_progress",
  };
}
