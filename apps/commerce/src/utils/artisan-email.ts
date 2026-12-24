import { createHash } from "node:crypto";
import { Modules } from "@medusajs/framework/utils";
import {
  isDeliverableEmail,
  readArtisanEmailConfig,
  readStaffNotifyEmail,
} from "../modules/resend-notification/config.js";
import { sendResendEmail } from "../modules/resend-notification/resend-client.js";
import {
  renderBuyerInquiryThreadEmail,
  renderBuyerServiceCompletedEmail,
  renderInquiryEmail,
  renderInquiryMessageNotificationEmail,
  renderPasswordResetEmail,
  type ArtisanEmailTemplate,
  type InquiryAudience,
  type InquiryEmailInput,
} from "../modules/resend-notification/templates.js";
import { MARKETPLACE_MODULE } from "../modules/marketplace/constants.js";

export type EmailOutcome = "queued" | "skipped";

type ContainerScope = { resolve: (key: string) => unknown };

type NotificationService = {
  createNotifications: (data: Record<string, unknown>) => Promise<unknown>;
};

type MemberService = {
  listVendorMembers: (
    query: Record<string, unknown>,
  ) => Promise<Record<string, unknown>[]>;
};

type ProviderIdentity = {
  entity_id?: string;
  auth_identity?: { app_metadata?: Record<string, unknown> | null } | null;
};

type AuthService = {
  listProviderIdentities: (
    query: Record<string, unknown>,
    config?: Record<string, unknown>,
  ) => Promise<ProviderIdentity[]>;
};

/**
 * Logs our own short error code only. The error itself can carry a recipient,
 * a token or a provider response, so its message never reaches the log.
 */
function logEmailFailure(event: string, error: unknown): void {
  const message = error instanceof Error ? error.message : "";
  const code =
    /\bresend_(?:http_\d{3}|[a-z_]+)\b/.exec(message)?.[0] ??
    "unexpected_error";
  console.warn(`[artisan-email] ${event} failed: ${code}`);
}

/** Runs in the background: email must never fail or slow down the caller. */
function runInBackground(event: string, task: () => Promise<unknown>): void {
  void Promise.resolve()
    .then(task)
    .catch((error: unknown) => logEmailFailure(event, error));
}

export type ArtisanEmailInput = {
  to: unknown;
  template: ArtisanEmailTemplate;
  data?: Record<string, unknown>;
  idempotencyKey: string;
};

/**
 * Queues one email through the Medusa Notification module. `to` and `data`
 * are persisted there, so never pass tokens or invite codes in `data`.
 */
export function sendArtisanEmail(
  container: ContainerScope,
  input: ArtisanEmailInput,
): EmailOutcome {
  if (!readArtisanEmailConfig() || !isDeliverableEmail(input.to)) {
    return "skipped";
  }

  let service: NotificationService;
  try {
    service = container.resolve(Modules.NOTIFICATION) as NotificationService;
  } catch (error) {
    logEmailFailure(input.template, error);
    return "skipped";
  }

  runInBackground(input.template, () =>
    service.createNotifications({
      to: input.to,
      channel: "email",
      template: input.template,
      data: input.data ?? {},
      idempotency_key: input.idempotencyKey,
    }),
  );
  return "queued";
}

/**
 * Sends the reset link directly through Resend. It bypasses the Notification
 * module on purpose: that module would store the link (and the token) in the
 * database. The token travels in the URL fragment so proxies never log it.
 */
export function sendPasswordResetEmail(
  container: ContainerScope,
  input: { identifier: string; token: string },
): EmailOutcome {
  const config = readArtisanEmailConfig();
  if (!config || !isDeliverableEmail(input.identifier)) {
    return "skipped";
  }

  runInBackground("password-reset", async () => {
    if (await isNonVendorIdentity(container, input.identifier)) return;
    const resetUrl = `${config.storefrontUrl}/artisan/reset-password#token=${encodeURIComponent(input.token)}`;
    await sendResendEmail({
      apiKey: config.apiKey,
      from: config.from,
      to: input.identifier,
      ...renderPasswordResetEmail(resetUrl),
      idempotencyKey: `password-reset/${createHash("sha256").update(input.token).digest("hex")}`,
    });
  });
  return "queued";
}

/**
 * Emailpass identities are shared between actor types, so the vendor reset
 * route also issues tokens for staff and customer emails. Those accounts must
 * not be recoverable through the artisan flow.
 */
async function isNonVendorIdentity(
  container: ContainerScope,
  identifier: string,
): Promise<boolean> {
  const authService = container.resolve(Modules.AUTH) as AuthService;
  const [identity] = await authService.listProviderIdentities(
    { entity_id: identifier, provider: "emailpass" },
    { relations: ["auth_identity"] },
  );
  const metadata = identity?.auth_identity?.app_metadata ?? {};
  return Boolean(metadata["user_id"] || metadata["customer_id"]);
}

export async function listVendorMemberEmails(
  container: ContainerScope,
  vendorId: string,
): Promise<string[]> {
  const marketplaceService = container.resolve(
    MARKETPLACE_MODULE,
  ) as MemberService;
  const members = await marketplaceService.listVendorMembers({
    vendor_id: vendorId,
    active: true,
  });
  const authIdentityIds = members.map((member) => member["auth_identity_id"]);
  if (authIdentityIds.length === 0) return [];

  const authService = container.resolve(Modules.AUTH) as AuthService;
  const identities = await authService.listProviderIdentities({
    auth_identity_id: authIdentityIds,
    provider: "emailpass",
  });
  return [...new Set(identities.map((identity) => identity.entity_id))].filter(
    isDeliverableEmail,
  );
}

export function notifyApplicationDecision(
  container: ContainerScope,
  application: { id: string; email: unknown; status: string },
): EmailOutcome {
  if (application.status !== "approved" && application.status !== "rejected") {
    return "skipped";
  }
  return sendArtisanEmail(container, {
    to: application.email,
    template: `artisan-application-${application.status}`,
    idempotencyKey: `artisan-application/${application.id}/${application.status}`,
  });
}

const listingDecisionTemplates: Record<string, ArtisanEmailTemplate> = {
  approved: "artisan-listing-approved",
  changes_requested: "artisan-listing-changes-requested",
  rejected: "artisan-listing-rejected",
};

export async function notifyListingDecision(
  container: ContainerScope,
  input: {
    decisionId: string;
    vendorId: string;
    listingTitle: string;
    targetState: string;
    rationale: string | null;
  },
): Promise<EmailOutcome> {
  const template = listingDecisionTemplates[input.targetState];
  if (!template || !readArtisanEmailConfig()) return "skipped";

  try {
    const emails = await listVendorMemberEmails(container, input.vendorId);
    const outcomes = emails.map((to, index) =>
      sendArtisanEmail(container, {
        to,
        template,
        data: {
          listing_title: input.listingTitle,
          ...(input.rationale ? { rationale: input.rationale } : {}),
        },
        idempotencyKey: `listing-decision/${input.decisionId}/${index}`,
      }),
    );
    return outcomes.includes("queued") ? "queued" : "skipped";
  } catch (error) {
    logEmailFailure(template, error);
    return "skipped";
  }
}

/**
 * Tells the team that something waits in the moderation queue. The alert
 * carries only the title, never the description, contacts or photos.
 */
export function notifyStaffOfSubmission(
  container: ContainerScope,
  input: {
    kind: "listing" | "application";
    id: string;
    title: string;
    submittedKey: string;
  },
): EmailOutcome {
  const to = readStaffNotifyEmail();
  if (!to) return "skipped";
  return sendArtisanEmail(container, {
    to,
    template:
      input.kind === "listing"
        ? "staff-listing-submitted"
        : "staff-application-submitted",
    data: { listing_title: input.title },
    idempotencyKey: `staff-submission/${input.kind}/${input.id}/${input.submittedKey}`,
  });
}

/**
 * Warns the team that a listing was not auto-approved and needs a manual
 * look. Carries only the title and short compliance reasons, never the
 * description, contacts or photos.
 */
export function notifyStaffModerationWarning(
  container: ContainerScope,
  input: {
    listingId: string;
    title: string;
    reasons: string[];
    submittedKey?: string;
  },
): EmailOutcome {
  const to = readStaffNotifyEmail();
  if (!to) return "skipped";
  const reasons = input.reasons
    .map((reason) => reason.trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((reason) => reason.slice(0, 120));
  const rationale = reasons.length
    ? reasons.join("; ")
    : "Автоматична перевірка позначила позицію як підозрілу.";
  const submittedKey =
    input.submittedKey ??
    createHash("sha256")
      .update(JSON.stringify([input.listingId, reasons]))
      .digest("hex");
  return sendArtisanEmail(container, {
    to,
    template: "staff-moderation-warning",
    data: { listing_title: input.title, rationale },
    idempotencyKey: `staff-moderation-warning/${input.listingId}/${submittedKey}`,
  });
}

/**
 * Sends a buyer inquiry to the artisan, with a copy to the team. Unlike the
 * other emails it is awaited, because the buyer must learn about a failure.
 * The idempotency key is derived from the content, so a double submit or a
 * retry does not produce a second email, while the same text about another
 * variant or price does. Only its hash leaves this function.
 */
export async function sendListingInquiry(
  container: ContainerScope,
  input: Omit<InquiryEmailInput, "listingUrl" | "quote"> & {
    quote: InquiryEmailInput["quote"] & { variant_index: number | null };
    listingId: string;
    listingPath: string;
    vendorId: string;
  },
): Promise<"sent" | "unavailable" | "failed"> {
  const config = readArtisanEmailConfig();
  if (!config) return "unavailable";

  const artisanEmails = await listVendorMemberEmails(container, input.vendorId);
  const staffEmail = readStaffNotifyEmail();
  const legacyKey = [
    input.listingId,
    input.name,
    input.email,
    input.message,
    input.quote.variant_index,
    input.quote.label,
    input.quote.price_uah,
  ];
  const key = createHash("sha256")
    .update(
      JSON.stringify(
        input.reply_contact
          ? [
              ...legacyKey,
              input.reply_contact.channel,
              input.reply_contact.value,
            ]
          : legacyKey,
      ),
    )
    .digest("hex");
  const content = {
    ...input,
    listingUrl: `${config.storefrontUrl}${input.listingPath}`,
  };
  const send = (to: string, audience: InquiryAudience, slot: string) =>
    sendResendEmail({
      apiKey: config.apiKey,
      from: config.from,
      to,
      ...(input.reply_contact ? {} : { replyTo: input.email ?? undefined }),
      ...renderInquiryEmail(audience, content),
      idempotencyKey: `inquiry/${key}/${slot}`,
    });

  const deliver = async (mails: Promise<unknown>[]) => {
    const results = await Promise.allSettled(mails);
    for (const result of results) {
      if (result.status === "rejected") {
        logEmailFailure("inquiry", result.reason);
      }
    }
    return results.some((result) => result.status === "fulfilled");
  };

  const artisanReached = await deliver(
    artisanEmails.map((to, index) => send(to, "artisan", `artisan-${index}`)),
  );
  // Second, so the copy can say that the artisan still has to be told.
  const staffReached = await deliver(
    staffEmail
      ? [
          artisanReached
            ? send(staffEmail, "staff", "staff")
            : send(staffEmail, "staff-undelivered", "staff-undelivered"),
        ]
      : [],
  );
  return artisanReached || staffReached ? "sent" : "failed";
}

function utcHourBucket(now: Date = new Date()): string {
  return now.toISOString().slice(0, 13);
}

async function deliverBestEffort(
  event: string,
  mails: Promise<unknown>[],
): Promise<void> {
  const results = await Promise.allSettled(mails);
  for (const result of results) {
    if (result.status === "rejected") {
      logEmailFailure(event, result.reason);
    }
  }
}

export type PersistedInquiryNotificationInput = {
  inquiryId: string;
  listingId: string;
  listingPath: string;
  listingTitle: string;
  workshopName?: string;
  vendorId: string;
  name: string;
  email: string | null;
  reply_contact?: InquiryEmailInput["reply_contact"];
  buyerContactChannel: string;
  buyerContactValue: string;
  message: string;
  quote: { label: string | null; price_uah: number | null };
  rawToken: string;
};

/**
 * Best-effort notifications for a persisted inquiry. Never throws: once the
 * inquiry is stored, an email failure must not fail the HTTP response. The
 * buyer's thread link carries the raw token in the URL fragment and is sent
 * directly through Resend, bypassing the Notification module, so the token
 * is never persisted in the database and never logged.
 */
export async function notifyPersistedInquiryCreated(
  container: ContainerScope,
  input: PersistedInquiryNotificationInput,
): Promise<void> {
  const config = readArtisanEmailConfig();
  if (!config) return;

  const cabinetUrl = `${config.storefrontUrl}/artisan/cabinet#inquiries`;
  const threadUrl = `${config.storefrontUrl}/inquiry#t=${input.rawToken}`;
  const mails: Promise<unknown>[] = [];

  try {
    const artisanEmails = await listVendorMemberEmails(
      container,
      input.vendorId,
    );
    const content: InquiryEmailInput = {
      listingTitle: input.listingTitle,
      listingUrl: `${config.storefrontUrl}${input.listingPath}`,
      workshopName: input.workshopName ?? "",
      name: input.name,
      email: input.email,
      ...(input.reply_contact ? { reply_contact: input.reply_contact } : {}),
      message: input.message,
      quote: input.quote,
      cabinetUrl,
    };
    const tokenHash = createHash("sha256").update(input.rawToken).digest("hex");
    for (const [index, to] of artisanEmails.entries()) {
      mails.push(
        sendResendEmail({
          apiKey: config.apiKey,
          from: config.from,
          to,
          ...(input.reply_contact ? {} : { replyTo: input.email ?? undefined }),
          ...renderInquiryEmail("artisan", content),
          idempotencyKey: `inquiry-chat/${tokenHash}/artisan-${index}`,
        }),
      );
    }
  } catch (error) {
    logEmailFailure("inquiry-chat-created", error);
  }

  if (
    input.buyerContactChannel === "email" &&
    isDeliverableEmail(input.buyerContactValue)
  ) {
    const tokenHash = createHash("sha256").update(input.rawToken).digest("hex");
    mails.push(
      sendResendEmail({
        apiKey: config.apiKey,
        from: config.from,
        to: input.buyerContactValue,
        ...renderBuyerInquiryThreadEmail(threadUrl, input.listingTitle),
        idempotencyKey: `inquiry-thread/${tokenHash}`,
      }),
    );
  }

  await deliverBestEffort("inquiry-chat-created", mails);
}

/**
 * Body-free artisan notification for a buyer reply. Best-effort: never
 * throws and never carries the message body or the buyer's contact.
 */
export async function notifyArtisanOfBuyerReply(
  container: ContainerScope,
  input: { vendorId: string; inquiryId: string; listingTitle?: string | null },
): Promise<void> {
  const config = readArtisanEmailConfig();
  if (!config) return;
  try {
    const emails = await listVendorMemberEmails(container, input.vendorId);
    const cabinetUrl = `${config.storefrontUrl}/artisan/cabinet#inquiries`;
    const idempotencyKey = `inquiry-msg/${input.inquiryId}/vendor/${utcHourBucket()}`;
    await deliverBestEffort(
      "inquiry-buyer-reply",
      emails.map((to) =>
        sendResendEmail({
          apiKey: config.apiKey,
          from: config.from,
          to,
          ...renderInquiryMessageNotificationEmail({
            audience: "artisan",
            actionUrl: cabinetUrl,
            listingTitle: input.listingTitle ?? null,
          }),
          idempotencyKey,
        }),
      ),
    );
  } catch (error) {
    logEmailFailure("inquiry-buyer-reply", error);
  }
}

/**
 * Body-free buyer notification for a vendor reply. Only sent when the buyer
 * chose email as the contact channel. The vendor never sees the raw token
 * (it is not stored), so the buyer is reminded to open their saved `/inquiry`
 * dialogue link instead of receiving a new secret.
 */
export async function notifyBuyerOfVendorReply(
  container: ContainerScope,
  input: {
    buyerContactChannel: string;
    buyerContactValue: string;
    inquiryId: string;
    listingTitle?: string | null;
  },
): Promise<void> {
  void container;
  if (input.buyerContactChannel !== "email") return;
  if (!isDeliverableEmail(input.buyerContactValue)) return;
  const config = readArtisanEmailConfig();
  if (!config) return;
  try {
    await deliverBestEffort("inquiry-vendor-reply", [
      sendResendEmail({
        apiKey: config.apiKey,
        from: config.from,
        to: input.buyerContactValue,
        ...renderInquiryMessageNotificationEmail({
          audience: "buyer",
          actionUrl: `${config.storefrontUrl}/inquiry`,
          listingTitle: input.listingTitle ?? null,
        }),
        idempotencyKey: `inquiry-msg/${input.inquiryId}/buyer/${utcHourBucket()}`,
      }),
    ]);
  } catch (error) {
    logEmailFailure("inquiry-vendor-reply", error);
  }
}

/**
 * Body-free invite to review a completed service. Sent directly through
 * Resend in the background (best-effort, never blocks the caller) with no
 * token: the buyer uses their saved `/inquiry` link.
 */
export function notifyBuyerServiceCompleted(input: {
  buyerEmail: string;
  listingTitle?: string | null;
  storefrontBaseUrl?: string;
  inquiryId: string;
}): EmailOutcome {
  if (!isDeliverableEmail(input.buyerEmail)) return "skipped";
  const config = readArtisanEmailConfig();
  if (!config) return "skipped";
  const base = (input.storefrontBaseUrl ?? config.storefrontUrl).replace(
    /\/+$/,
    "",
  );
  runInBackground("inquiry-completed", () =>
    sendResendEmail({
      apiKey: config.apiKey,
      from: config.from,
      to: input.buyerEmail,
      ...renderBuyerServiceCompletedEmail({
        actionUrl: `${base}/inquiry`,
        listingTitle: input.listingTitle ?? null,
      }),
      idempotencyKey: `inquiry-completed/${input.inquiryId}`,
    }),
  );
  return "queued";
}
