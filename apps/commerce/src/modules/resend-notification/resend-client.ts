import { z } from "zod";

export const RESEND_EMAILS_URL = "https://api.resend.com/emails";
export const RESEND_TIMEOUT_MS = 10_000;

export type ResendEmail = {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string | undefined;
  idempotencyKey?: string | undefined;
};

/**
 * Deliberately carries a short code only: the message ends up in logs and in
 * Medusa notification errors, so it must never include the recipient, the
 * request body, the provider response or the API key.
 */
export class ResendEmailError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "ResendEmailError";
  }
}

const resendResponseSchema = z.object({ id: z.string().max(200) });

export async function sendResendEmail(
  email: ResendEmail,
): Promise<{ id?: string }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${email.apiKey}`,
    "Content-Type": "application/json",
  };
  if (email.idempotencyKey) {
    headers["Idempotency-Key"] = email.idempotencyKey;
  }

  let response: Response;
  try {
    response = await fetch(RESEND_EMAILS_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        from: email.from,
        to: [email.to],
        subject: email.subject,
        html: email.html,
        text: email.text,
        ...(email.replyTo ? { reply_to: email.replyTo } : {}),
      }),
      redirect: "error",
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
  } catch (error) {
    const name =
      error && typeof error === "object"
        ? (error as { name?: unknown }).name
        : undefined;
    throw new ResendEmailError(
      name === "TimeoutError" || name === "AbortError"
        ? "resend_timeout"
        : "resend_network_error",
    );
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new ResendEmailError(`resend_http_${response.status}`);
  }

  const parsed = resendResponseSchema.safeParse(
    await response.json().catch(() => null),
  );
  return parsed.success ? { id: parsed.data.id } : {};
}
