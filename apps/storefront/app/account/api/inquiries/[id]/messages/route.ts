import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { isValidResourceId, safeParseJson } from "@/lib/artisan-bff";
import {
  customerError,
  customerJson,
  fetchCustomerUpstream,
  invalidUpstreamResponse,
  rejectCustomerCrossSiteRequest,
  resolveCustomerSession,
  sanitizeUpstreamErrorResponse,
} from "@/lib/customer-bff";
import {
  inquiryMessageSchema,
  inquiryStatusSchema,
} from "@/schema/inquiry-chat";

type RouteContext = { params: Promise<{ id: string }> };

const postMessageBodySchema = z
  .object({
    body: z.string().trim().min(1).max(2000),
  })
  .strict();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const rejected = rejectCustomerCrossSiteRequest(request);
  if (rejected) return rejected;

  const { id } = await context.params;
  if (!isValidResourceId(id)) return customerError("not_found");

  const session = resolveCustomerSession(request);
  if (session instanceof NextResponse) return session;

  const parsedBody = postMessageBodySchema.safeParse(
    await safeParseJson<unknown>(request),
  );
  if (!parsedBody.success) return customerError("validation");

  const upstream = await fetchCustomerUpstream(
    request,
    `/store/customer/inquiries/${encodeURIComponent(id)}/messages`,
    { method: "POST", token: session.token, body: parsedBody.data },
  );
  if (!upstream) return customerError("service_unavailable");
  if (!upstream.ok) {
    if (upstream.status === 409) {
      // Archived thread: only an explicit upstream `inquiry_closed` code is
      // forwarded (as a sanitized code); anything else collapses to the
      // generic conflict so raw upstream text can never leak.
      const data = await safeParseJson<unknown>(upstream);
      if (isRecord(data) && data["code"] === "inquiry_closed") {
        return customerError("inquiry_closed");
      }
    }
    return sanitizeUpstreamErrorResponse(upstream.status);
  }

  const data = await safeParseJson<unknown>(upstream);
  if (!isRecord(data) || !isRecord(data["message"])) {
    return invalidUpstreamResponse();
  }
  const rawMessage = data["message"];
  const message = inquiryMessageSchema.safeParse({
    ...rawMessage,
    inquiry_id:
      typeof rawMessage["inquiry_id"] === "string" && rawMessage["inquiry_id"]
        ? rawMessage["inquiry_id"]
        : id,
  });
  if (!message.success) return invalidUpstreamResponse();

  const rawStatus = data["thread_status"] ?? data["status"];
  const status = inquiryStatusSchema.safeParse(rawStatus);
  return customerJson(
    {
      message: message.data,
      // Commerce returns the thread status alongside the message (mirroring
      // the token flow); fall back to in_progress rather than failing a
      // stored message if a bare-message envelope arrives without one.
      thread_status: status.success ? status.data : "in_progress",
    },
    201,
  );
}
