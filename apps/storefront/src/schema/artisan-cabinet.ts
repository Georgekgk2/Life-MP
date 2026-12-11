import { z } from "zod";

import { vendorCategoryOptions } from "@/schema/vendor-product";

export type ArtisanListingType = "product" | "service";
export type ArtisanServiceFormat = "offline_studio" | "online" | "on_site";
export type ArtisanListingState =
  | "draft"
  | "submitted"
  | "under_review"
  | "changes_requested"
  | "approved"
  | "published"
  | "rejected"
  | "archived";

export type ArtisanCategorySlug =
  (typeof vendorCategoryOptions)[number]["value"];

export const artisanListingTypeLabels: Record<ArtisanListingType, string> = {
  product: "Виріб",
  service: "Послуга",
};

export const artisanServiceFormatLabels: Record<ArtisanServiceFormat, string> =
  {
    offline_studio: "Офлайн у майстерні",
    online: "Онлайн",
    on_site: "Виїзна послуга",
  };

export const artisanListingStateLabels: Record<ArtisanListingState, string> = {
  draft: "Чернетка",
  submitted: "Надіслано на перевірку",
  under_review: "На перевірці",
  changes_requested: "Потрібні зміни",
  approved: "Схвалено",
  published: "Опубліковано",
  rejected: "Відхилено",
  archived: "Архівовано",
};

export const artisanVendorStatusLabels: Record<string, string> = {
  pending: "Очікує верифікації",
  active: "Активна майстерня",
  verified: "Перевірена майстерня",
  suspended: "Призупинено",
};

export function isArtisanCategorySlug(
  value: string,
): value is ArtisanCategorySlug {
  return vendorCategoryOptions.some((option) => option.value === value);
}

const HANDLE_REGEX = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/;

export const artisanRegisterSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, "Вкажіть електронну пошту")
      .max(254, "Електронна пошта занадто довга")
      .email("Вкажіть коректну адресу електронної пошти"),
    password: z
      .string()
      .min(8, "Пароль має містити щонайменше 8 символів")
      .max(128, "Пароль занадто довгий (максимум 128 символів)"),
    passwordConfirm: z.string().min(1, "Підтвердіть пароль"),
    workshopName: z
      .string()
      .trim()
      .min(2, "Вкажіть назву майстерні (не менше 2 символів)")
      .max(100, "Назва майстерні занадто довга (максимум 100 символів)"),
    displayName: z
      .string()
      .trim()
      .min(2, "Вкажіть ім’я майстра (не менше 2 символів)")
      .max(100, "Ім’я занадто довге (максимум 100 символів)"),
    handle: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value ? value.toLowerCase() : undefined))
      .refine(
        (value) => value === undefined || HANDLE_REGEX.test(value),
        "Коротка адреса має містити 3–60 символів: малі латинські літери, цифри та дефіс усередині",
      ),
    location: z
      .string()
      .trim()
      .max(120, "Назва населеного пункту занадто довга (максимум 120 символів)")
      .optional()
      .transform((value) => (value ? value : undefined)),
    summary: z
      .string()
      .trim()
      .max(1000, "Опис майстерні занадто довгий (максимум 1000 символів)")
      .optional()
      .transform((value) => (value ? value : undefined)),
    inviteCode: z
      .string()
      .trim()
      .min(3, "Вкажіть код запрошення для закритої бети")
      .max(128, "Код запрошення занадто довгий"),
    acceptedTerms: z.literal(true, {
      error: "Потрібно підтвердити правила спільноти майстрів Life-MP",
    }),
    acceptedPrivacy: z.literal(true, {
      error: "Потрібно надати згоду на обробку персональних даних",
    }),
  })
  .superRefine((data, ctx) => {
    if (data.password !== data.passwordConfirm) {
      ctx.addIssue({
        code: "custom",
        message: "Паролі не збігаються",
        path: ["passwordConfirm"],
      });
    }
  });

export type ArtisanRegisterInput = z.infer<typeof artisanRegisterSchema>;

export const artisanLoginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Вкажіть електронну пошту")
    .email("Вкажіть коректну адресу електронної пошти"),
  password: z.string().min(1, "Вкажіть пароль"),
});

export type ArtisanLoginInput = z.infer<typeof artisanLoginSchema>;

export const artisanForgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Вкажіть електронну пошту")
    .max(254, "Електронна пошта занадто довга")
    .email("Вкажіть коректну адресу електронної пошти"),
});

const newPasswordSchema = z
  .string()
  .min(8, "Пароль має містити щонайменше 8 символів")
  .max(128, "Пароль занадто довгий (максимум 128 символів)");

export const artisanResetPasswordSchema = z
  .object({
    password: newPasswordSchema,
    passwordConfirm: z.string().min(1, "Повторіть новий пароль"),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    message: "Паролі не збігаються",
    path: ["passwordConfirm"],
  });

/** Payload accepted by the password reset BFF route. The token is a JWT. */
export const artisanPasswordResetConfirmSchema = z
  .object({
    token: z
      .string()
      .max(4096)
      .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
    password: newPasswordSchema,
  })
  .strict();

export const artisanProfileUpdateSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, "Вкажіть ім’я майстра або публічну назву (не менше 2 символів)")
    .max(100, "Ім’я занадто довге (максимум 100 символів)"),
  location: z
    .string()
    .trim()
    .max(120, "Назва населеного пункту занадто довга (максимум 120 символів)")
    .optional()
    .transform((value) => (value ? value : undefined)),
  summary: z
    .string()
    .trim()
    .max(1000, "Опис майстерні занадто довгий (максимум 1000 символів)")
    .optional()
    .transform((value) => (value ? value : undefined)),
});

export type ArtisanProfileUpdateInput = z.infer<
  typeof artisanProfileUpdateSchema
>;

export const artisanListingSchema = z
  .object({
    type: z.enum(["product", "service"]).default("product"),
    title: z
      .string()
      .trim()
      .min(2, "Вкажіть назву (не менше 2 символів)")
      .max(160, "Назва занадто довга (максимум 160 символів)"),
    categorySlug: z.enum(
      ["odiah", "dim", "knyhy", "kanzeliariia", "podarunky", "maisteria"],
      {
        error: "Оберіть категорію каталогу",
      },
    ),
    description: z
      .string()
      .trim()
      .min(20, "Опишіть виріб або послугу (не менше 20 символів)")
      .max(5000, "Опис занадто довгий (максимум 5000 символів)"),
    priceUah: z
      .number({ error: "Вкажіть коректну ціну у гривнях" })
      .int("Ціна повинна бути цілим числом")
      .min(1, "Ціна повинна бути не менше 1 ₴")
      .max(100000, "Максимальна ціна — 100 000 ₴"),
    serviceFormat: z.enum(["offline_studio", "online", "on_site"]).optional(),
    duration: z
      .string()
      .trim()
      .max(50, "Опис тривалості занадто довгий (максимум 50 символів)")
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "service") {
      if (!data.serviceFormat) {
        ctx.addIssue({
          code: "custom",
          message: "Оберіть формат надання послуги",
          path: ["serviceFormat"],
        });
      }
      if (!data.duration || data.duration.length < 2) {
        ctx.addIssue({
          code: "custom",
          message: "Вкажіть тривалість (наприклад, «2 години»)",
          path: ["duration"],
        });
      }
    }
  });

export type ArtisanListingInput = z.infer<typeof artisanListingSchema>;

export const artisanListingMediaSchema = z.object({
  id: z.string().min(1),
  position: z.number().catch(0),
  width: z.number().positive().nullable().catch(null),
  height: z.number().positive().nullable().catch(null),
});

export type ArtisanListingMedia = z.infer<typeof artisanListingMediaSchema>;

export const artisanListingDecisionSchema = z.object({
  to_state: z.string(),
  rationale: z.string().nullable().catch(null),
  created_at: z.string().nullable().catch(null),
});

export type ArtisanListingDecision = z.infer<
  typeof artisanListingDecisionSchema
>;

/** Photo limits. Uploads stay off until the backend explicitly enables them. */
export const artisanMediaUploadSchema = z.object({
  enabled: z.boolean().catch(false),
  max_files: z.number().int().positive().catch(5),
  max_bytes: z.number().int().positive().catch(8_388_608),
  mime_types: z
    .array(z.string())
    .nonempty()
    .catch(["image/jpeg", "image/png", "image/webp"]),
});

export type ArtisanMediaUpload = z.infer<typeof artisanMediaUploadSchema>;

/**
 * Photo and moderation fields are newer than the listing itself. A backend
 * that does not send them must not break the cabinet.
 */
export const artisanListingExtrasSchema = z.object({
  media: z.array(artisanListingMediaSchema).catch([]),
  latest_decision: artisanListingDecisionSchema.nullable().catch(null),
});
