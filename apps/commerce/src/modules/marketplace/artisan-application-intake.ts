import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { MARKETPLACE_MODULE } from "./constants.js";

export const ARTISAN_PRIVACY_NOTICE_VERSION = "2026-12-08-v1";

const SOCIAL_HANDLE_RE = /^@[A-Za-z0-9._-]{2,64}$/;

function isAllowedPortfolioValue(value: string): boolean {
  if (value === "" || SOCIAL_HANDLE_RE.test(value)) {
    return true;
  }
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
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
      .refine(
        (value) => isAllowedPortfolioValue(value),
        "Вкажіть коректне посилання (https://...) або нікнейм соцмережі (@handle)",
      )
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

type CreatedArtisanApplicationRecord = {
  id: string;
  name: string;
  workshop_name: string;
  category: string;
  status: string;
  created_at?: string | Date;
};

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
    createArtisanApplications: (
      data: Record<string, unknown>,
    ) => Promise<CreatedArtisanApplicationRecord>;
    createAuditEvents: (data: Record<string, unknown>) => Promise<unknown>;
  };

  const created = await marketplaceService.createArtisanApplications({
    name,
    workshop_name,
    category,
    description,
    email,
    phone,
    portfolio_url: portfolio_url || null,
    status: "pending",
  });

  const consentAcceptedAt = new Date().toISOString();
  await marketplaceService.createAuditEvents({
    actor_id: created.id,
    actor_type: "artisan_applicant",
    action: "artisan_application.privacy_consent_accepted",
    tenant_id: null,
    listing_id: null,
    correlation_id: created.id,
    payload: {
      application_id: created.id,
      accepted_terms: true,
      accepted_privacy_policy: true,
      privacy_policy_version: ARTISAN_PRIVACY_NOTICE_VERSION,
      accepted_at: consentAcceptedAt,
    },
  });

  res.status(201).json({
    artisan_application: {
      id: created.id,
      name: created.name,
      workshop_name: created.workshop_name,
      category: created.category,
      status: created.status,
      created_at: created.created_at,
      privacy_policy_version: ARTISAN_PRIVACY_NOTICE_VERSION,
      privacy_consent_accepted_at: consentAcceptedAt,
    },
    message: "Заявку успішно прийнято на розгляд спільноти Life-MP.",
  });
}
