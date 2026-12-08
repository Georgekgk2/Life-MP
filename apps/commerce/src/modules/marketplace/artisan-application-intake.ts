import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";
import { MARKETPLACE_MODULE } from "./constants.js";

const UNSAFE_URL_SCHEME_RE = /^\s*(javascript|data|vbscript):/i;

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
        (value) => value === "" || !UNSAFE_URL_SCHEME_RE.test(value),
        "Неприпустимий формат посилання на портфоліо",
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

  res.status(201).json({
    artisan_application: {
      id: created.id,
      name: created.name,
      workshop_name: created.workshop_name,
      category: created.category,
      status: created.status,
      created_at: created.created_at,
    },
    message: "Заявку успішно прийнято на розгляд спільноти Life-MP.",
  });
}
