import { NextResponse, type NextRequest } from "next/server";

import { isValidResourceId, safeParseJson } from "@/lib/artisan-bff";
import {
  customerError,
  customerJson,
  fetchCustomerUpstream,
  invalidUpstreamResponse,
  resolveCustomerSession,
  sanitizeUpstreamErrorResponse,
} from "@/lib/customer-bff";
import { buyerInquiryThreadSchema } from "@/schema/inquiry-chat";

type RouteContext = { params: Promise<{ id: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Commerce's message serializer may omit `inquiry_id`; fill it from the
 * parent thread (mirrors inquiry-bff) so valid messages never fail parsing.
 */
function withMessageInquiryId(message: unknown, inquiryId: string): unknown {
  if (!isRecord(message)) return message;
  return typeof message["inquiry_id"] === "string" && message["inquiry_id"]
    ? message
    : { ...message, inquiry_id: inquiryId };
}

/** Accepts `{thread, messages}`, `{thread}` and bare-thread envelopes. */
function normalizeDetail(data: unknown, fallbackId: string) {
  if (!isRecord(data)) return null;
  const rawThread = isRecord(data["thread"])
    ? data["thread"]
    : isRecord(data["inquiry"])
      ? data["inquiry"]
      : data;
  const threadId =
    typeof rawThread["id"] === "string" && rawThread["id"]
      ? rawThread["id"]
      : fallbackId;
  const rawMessages = Array.isArray(data["messages"])
    ? data["messages"]
    : Array.isArray(rawThread["messages"])
      ? rawThread["messages"]
      : [];
  const thread = {
    ...rawThread,
    id: threadId,
    messages: rawMessages.map((message) =>
      withMessageInquiryId(message, threadId),
    ),
  };
  const parsed = buyerInquiryThreadSchema.safeParse(thread);
  return parsed.success ? parsed.data : null;
}

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const { id } = await context.params;
  if (!isValidResourceId(id)) return customerError("not_found");

  const session = resolveCustomerSession(request);
  if (session instanceof NextResponse) return session;

  const upstream = await fetchCustomerUpstream(
    request,
    `/store/customer/inquiries/${encodeURIComponent(id)}`,
    { method: "GET", token: session.token },
  );
  if (!upstream) return customerError("service_unavailable");
  // Ownership is enforced Commerce-side; a foreign/missing thread is a
  // sanitized 404 passthrough here.
  if (!upstream.ok) return sanitizeUpstreamErrorResponse(upstream.status);

  const thread = normalizeDetail(await safeParseJson<unknown>(upstream), id);
  if (!thread) return invalidUpstreamResponse();
  return customerJson({ thread, messages: thread.messages }, 200);
}
