import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { MARKETPLACE_MODULE } from "./constants.js";
import { isAutoApproveEnabled } from "./authorization.js";
import {
  notifyApplicationDecision,
  notifyStaffOfSubmission,
} from "../../utils/artisan-email.js";
import type {
  ArtisanApplicationWithConsentInput,
  ArtisanApplicationWithConsentResult,
} from "../../types/service-types.js";

export const ARTISAN_PRIVACY_NOTICE_VERSION = "2026-12-14-v2";

const SOCIAL_HANDLE_RE = /^@[A-Za-z0-9._-]{2,64}$/;
const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const ASCII_HOSTNAME_RE = /^[a-zA-Z0-9.-]+$/;

export function normalizePortfolioValue(raw: string): string | null {
  const value = raw.trim();
  if (value === "" || SOCIAL_HANDLE_RE.test(value)) {
    return value;
  }
  if (/\s/.test(value) || value.startsWith("//")) {
    return null;
  }
  if (URI_SCHEME_RE.test(value)) {
    if (value.length > 200) {
      return null;
    }
    try {
      const parsed = new URL(value);
      return (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.hostname.length > 0
        ? value
        : null;
    } catch {
      return null;
    }
  }

  const candidate = `https://${value}`;
  if (candidate.length > 200) {
    return null;
  }
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol === "https:" &&
      parsed.hostname.includes(".") &&
      !parsed.hostname.startsWith(".") &&
      !parsed.hostname.endsWith(".") &&
      !parsed.hostname.includes("..") &&
      ASCII_HOSTNAME_RE.test(parsed.hostname)
    ) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export const CreateArtisanApplicationInput = z
  .object({
    name: z.string().trim().min(2, "Вкажіть ім'я та прізвище майстра").max(100),
    workshop_name: z.string().trim().min(2, "Вкажіть назву майстерні").max(100),
    category: z.string().trim().min(2, "Оберіть категорію").max(50),
    description: z
      .string()
      .trim()
      .min(20, "Опишіть ремесло та матеріали (не менше 20 символів)")
      .max(1000),
    email: z
      .string()
      .trim()
      .email("Введіть коректну електронну пошту")
      .max(254),
    phone: z
      .string()
      .trim()
      .min(10, "Введіть коректний номер телефону")
      .max(20),
    portfolio_url: z
      .string()
      .trim()
      .max(200)
      .transform((value, ctx) => {
        const normalized = normalizePortfolioValue(value);
        if (normalized === null) {
          ctx.addIssue({
            code: "custom",
            message:
              "Вкажіть коректне посилання (https://...) або нікнейм соцмережі (@handle)",
          });
          return z.NEVER;
        }
        return normalized;
      })
      .optional()
      .nullable(),
    accepted_terms: z.literal(true, {
      error: "Необхідно підтвердити згоду з правилами спільноти",
    }),
    accepted_privacy_policy: z.literal(true, {
      error: "Потрібно надати згоду на обробку персональних даних",
    }),
  })
  .strict();

export type CreateArtisanApplicationPayload = z.infer<
  typeof CreateArtisanApplicationInput
>;

export async function handleCreateArtisanApplication(
  req: MedusaRequest,
  res: MedusaResponse,
) {
  const parseResult = CreateArtisanApplicationInput.safeParse(req.body);

  if (!parseResult.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Invalid application payload: ${JSON.stringify(parseResult.error.issues)}`,
    );
  }

  const {
    name,
    workshop_name,
    category,
    description,
    email,
    phone,
    portfolio_url,
  } = parseResult.data;

  const marketplaceService = req.scope.resolve(MARKETPLACE_MODULE) as {
    createArtisanApplicationWithConsent: (
      input: ArtisanApplicationWithConsentInput,
    ) => Promise<ArtisanApplicationWithConsentResult>;
    updateArtisanApplications: (
      input: {
        id: string;
        status: string;
        reviewer_notes?: string | null;
        reviewed_by?: string;
        reviewed_at?: Date;
      }[],
    ) => Promise<Record<string, unknown>[]>;
    createAuditEvents: (data: Record<string, unknown>) => Promise<unknown>;
  };

  const { application, privacyPolicyVersion, consentAcceptedAt } =
    await marketplaceService.createArtisanApplicationWithConsent({
      name,
      workshopName: workshop_name,
      category,
      description,
      email,
      phone,
      portfolioUrl: portfolio_url || null,
      privacyPolicyVersion: ARTISAN_PRIVACY_NOTICE_VERSION,
    });

  let status = application.status;
  let autoApproved = false;
  if (isAutoApproveEnabled()) {
    try {
      const [updated] = await marketplaceService.updateArtisanApplications([
        {
          id: application.id,
          status: "approved",
          reviewed_by: "system:auto-approve",
          reviewed_at: new Date(),
        },
      ]);
      status =
        typeof updated?.["status"] === "string"
          ? updated["status"]
          : "approved";
      autoApproved = status === "approved";
    } catch {
      // Manual review remains the fallback; never fail the intake request.
      console.warn(
        "[auto-approve] artisan application approval failed: auto_approve_failed",
      );
    }
  }

  if (autoApproved) {
    try {
      await marketplaceService.createAuditEvents({
        actor_id: "system:auto-approve",
        actor_type: "staff_user",
        action: "artisan_application_approved",
        tenant_id: null,
        listing_id: null,
        payload: {
          application_id: application.id,
          from_status: application.status,
          to_status: "approved",
        },
      });
    } catch {
      console.warn(
        "[auto-approve] artisan application audit failed: auto_approve_failed",
      );
    }
    notifyApplicationDecision(req.scope, {
      id: application.id,
      email,
      status: "approved",
    });
  } else {
    notifyStaffOfSubmission(req.scope, {
      kind: "application",
      id: application.id,
      title: workshop_name,
      submittedKey: "initial",
    });
  }

  res.status(201).json({
    artisan_application: {
      id: application.id,
      name: application.name,
      workshop_name: application.workshop_name,
      category: application.category,
      status,
      created_at: application.created_at,
      privacy_policy_version: privacyPolicyVersion,
      privacy_consent_accepted_at: consentAcceptedAt,
    },
    message: "Заявку успішно прийнято на розгляд спільноти Life-MP.",
  });
}
