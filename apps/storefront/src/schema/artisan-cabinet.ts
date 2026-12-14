import { z } from "zod";
import { isPublicContacts, type PublicContacts } from "@life/types";

import { vendorCategorySlugSchema } from "@/schema/vendor-product";

export type ArtisanListingType = "product" | "service";
export const artisanServiceFormatSchema = z.enum([
  "offline_studio",
  "online",
  "on_site",
]);
export const artisanServiceParticipationSchema = z.enum([
  "individual",
  "group",
]);
export const artisanServicePriceUnitSchema = z.enum([
  "per_person",
  "per_session",
]);
export type ArtisanServiceFormat = z.infer<typeof artisanServiceFormatSchema>;
export type ArtisanServiceParticipation = z.infer<
  typeof artisanServiceParticipationSchema
>;
export type ArtisanServicePriceUnit = z.infer<
  typeof artisanServicePriceUnitSchema
>;
export type ArtisanPriceVariant = {
  label: string;
  priceUah: number;
  free?: boolean;
};
export type ArtisanListingState =
  | "draft"
  | "submitted"
  | "under_review"
  | "changes_requested"
  | "approved"
  | "published"
  | "rejected"
  | "archived";

export type ArtisanCategorySlug = z.infer<typeof vendorCategorySlugSchema>;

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

export const artisanServiceParticipationLabels: Record<
  ArtisanServiceParticipation,
  string
> = {
  individual: "Індивідуально",
  group: "У групі",
};

export const artisanServicePriceUnitLabels: Record<
  ArtisanServicePriceUnit,
  string
> = {
  per_person: "За 1 людину",
  per_session: "За сеанс / групу",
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
  return vendorCategorySlugSchema.safeParse(value).success;
}

const HANDLE_REGEX = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/;

export const artisanRegisterSchema = z.object({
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
    error: "Потрібно підтвердити правила спільноти майстрів ЛАЙФ",
  }),
  acceptedPrivacy: z.literal(true, {
    error: "Потрібно надати згоду на обробку персональних даних",
  }),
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
  publicContacts: z.custom<PublicContacts>(isPublicContacts).optional(),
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

export const MAX_ARTISAN_PRICE_VARIANTS = 10;

const listingPriceSchema = z
  .number({ error: "Вкажіть коректну ціну у гривнях" })
  .int("Ціна повинна бути цілим числом")
  .min(1, "Ціна повинна бути не менше 1 ₴")
  .max(100_000, "Максимальна ціна — 100 000 ₴");

const variantLabelSchema = z
  .string()
  .trim()
  .min(1, "Вкажіть назву варіанта")
  .max(60, "Назва варіанта має містити до 60 символів");

const participantCountSchema = z
  .number({ error: "Вкажіть кількість учасників" })
  .int("Кількість учасників повинна бути цілим числом")
  .min(1, "Має бути щонайменше 1 учасник")
  .max(200, "Максимальна кількість учасників — 200");

const listingFields = z.object({
  title: z
    .string()
    .trim()
    .min(2, "Вкажіть назву (не менше 2 символів)")
    .max(160, "Назва занадто довга (максимум 160 символів)"),
  categorySlug: vendorCategorySlugSchema,
  description: z
    .string()
    .trim()
    .min(20, "Опишіть виріб або послугу (не менше 20 символів)")
    .max(5000, "Опис занадто довгий (максимум 5000 символів)"),
});

const variantDescriptionSchema = z
  .string()
  .trim()
  .max(500, "Опис варіанта занадто довгий (максимум 500 символів)");

const priceVariantSchema = z
  .object({
    label: variantLabelSchema,
    priceUah: z
      .number({ error: "Вкажіть коректну ціну у гривнях" })
      .int("Ціна повинна бути цілим числом")
      .min(0, "Ціна не може бути від’ємною")
      .max(100_000, "Максимальна ціна — 100 000 ₴"),
    free: z.boolean().default(false),
    description: variantDescriptionSchema.optional(),
  })
  .superRefine((variant, ctx) => {
    if (!variant.free && variant.priceUah < 1) {
      ctx.addIssue({
        code: "custom",
        message: "Ціна має бути не менше 1 ₴ або позначте варіант безкоштовним",
        path: ["priceUah"],
      });
    }
    if (variant.free && variant.priceUah !== 0) {
      ctx.addIssue({
        code: "custom",
        message: "Для безкоштовного варіанта ціна має дорівнювати 0 ₴",
        path: ["priceUah"],
      });
    }
  });

const listingPricingFields = {
  priceUah: z.unknown().optional(),
  priceVariants: z
    .array(priceVariantSchema)
    .max(MAX_ARTISAN_PRICE_VARIANTS, "Можна додати до 10 варіантів")
    .optional(),
};

function requirePriceOrVariants(
  data: { priceUah?: unknown; priceVariants?: unknown[] | undefined },
  ctx: z.RefinementCtx,
) {
  if (data.priceVariants?.length) return;
  const price = listingPriceSchema.safeParse(data.priceUah);
  if (!price.success) {
    for (const issue of price.error.issues) {
      ctx.addIssue({ ...issue, path: ["priceUah"] });
    }
  }
}

const productListingSchema = listingFields
  .extend({
    type: z.literal("product"),
    ...listingPricingFields,
  })
  .superRefine(requirePriceOrVariants);

const serviceListingSchema = listingFields
  .extend({
    type: z.literal("service"),
    ...listingPricingFields,
    serviceFormats: z
      .array(artisanServiceFormatSchema)
      .min(1, "Оберіть хоча б один формат проведення")
      .prefault([]),
    duration: z
      .string()
      .trim()
      .min(2, "Вкажіть тривалість (наприклад, «2 години»)")
      .max(80, "Опис тривалості занадто довгий (максимум 80 символів)")
      .prefault(""),
    serviceParticipation: z.array(artisanServiceParticipationSchema).optional(),
    minParticipants: participantCountSchema.optional(),
    maxParticipants: participantCountSchema.optional(),
    priceUnit: artisanServicePriceUnitSchema.optional(),
  })
  .superRefine((data, ctx) => {
    requirePriceOrVariants(data, ctx);
    if (
      data.minParticipants !== undefined &&
      data.maxParticipants !== undefined &&
      data.maxParticipants < data.minParticipants
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Кількість «До» має бути не меншою за кількість «Від»",
        path: ["maxParticipants"],
      });
    }
  });

export const artisanListingSchema = z
  .preprocess(
    (value) =>
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (!("type" in value) || value.type === undefined)
        ? { ...value, type: "product" }
        : value,
    z.discriminatedUnion("type", [productListingSchema, serviceListingSchema]),
  )
  .transform((data) => ({
    ...data,
    priceUah: data.priceVariants?.length
      ? Math.min(...data.priceVariants.map(({ priceUah }) => priceUah))
      : (data.priceUah as number), // Validated by requirePriceOrVariants.
  }));

export type ArtisanListingInput = z.infer<typeof artisanListingSchema>;

/** Optional metadata may be absent on legacy listing responses. */
export const artisanListingDetailsSchema = z.object({
  price_variants: z
    .array(
      z
        .object({
          label: variantLabelSchema,
          price_uah: z.number().int().min(0).max(100_000),
          free: z.boolean().optional().default(false),
          description: variantDescriptionSchema
            .nullable()
            .optional()
            .catch(null),
        })
        .superRefine((variant, ctx) => {
          if (
            (variant.free && variant.price_uah !== 0) ||
            (!variant.free && variant.price_uah === 0)
          ) {
            ctx.addIssue({
              code: "custom",
              message: "Ціна безкоштовного варіанта має дорівнювати нулю",
              path: ["price_uah"],
            });
          }
        }),
    )
    .max(MAX_ARTISAN_PRICE_VARIANTS)
    .nullable()
    .catch(null),
  service_format: artisanServiceFormatSchema.nullable().catch(null),
  service_formats: z.array(artisanServiceFormatSchema).nullable().catch(null),
  service_participation: z
    .array(artisanServiceParticipationSchema)
    .nullable()
    .catch(null),
  min_participants: participantCountSchema.nullable().catch(null),
  max_participants: participantCountSchema.nullable().catch(null),
  price_unit: artisanServicePriceUnitSchema.nullable().catch(null),
});

export function normalizeArtisanListingDetails(input: unknown) {
  const details = artisanListingDetailsSchema.parse(input);
  return {
    ...details,
    service_formats:
      details.service_formats ??
      (details.service_format ? [details.service_format] : []),
  };
}

export type ArtisanListingDetails = ReturnType<
  typeof normalizeArtisanListingDetails
>;

export const artisanListingMediaSchema = z.object({
  id: z.string().min(1),
  position: z.number().catch(0),
  width: z.number().positive().nullable().catch(null),
  height: z.number().positive().nullable().catch(null),
  source: z.enum(["upload", "generated"]).optional().catch(undefined),
  moderation_status: z
    .enum(["ok", "flagged", "hard", "unavailable"])
    .optional()
    .catch(undefined),
  moderation_advisory: z.string().nullable().optional().catch(null),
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
  image_generation_enabled: z.boolean().optional().catch(false),
});

export type ArtisanMediaUpload = z.infer<typeof artisanMediaUploadSchema>;

export const artisanGeneratedImagePreviewSchema = z.object({
  preview_data_url: z.string().min(1),
  preview_token: z.string().min(1),
  expires_at: z.string().min(1),
  model: z.string().min(1),
  remaining_vendor_daily: z.number().int().min(0),
  vendor_daily_limit: z.number().int().positive().optional().catch(undefined),
  quota_reset_at: z.string().min(1).optional().catch(undefined),
});

export type ArtisanGeneratedImagePreview = z.infer<
  typeof artisanGeneratedImagePreviewSchema
>;

/**
 * Photo and moderation fields are newer than the listing itself. A backend
 * that does not send them must not break the cabinet.
 */
export const artisanListingExtrasSchema = z.object({
  media: z.array(artisanListingMediaSchema).catch([]),
  latest_decision: artisanListingDecisionSchema.nullable().catch(null),
});

export const artisanInsightPrioritySchema = z.enum(["high", "medium", "low"]);

export const artisanInsightCardSchema = z.object({
  title: z.string(),
  why: z.string(),
  action: z.string(),
  priority: artisanInsightPrioritySchema.catch("medium"),
  metric_label: z.string(),
});

export const artisanInsightAdviceSchema = z.object({
  summary: z.string(),
  cards: z.array(artisanInsightCardSchema).catch([]),
});

export const artisanInsightRunSchema = z.object({
  id: z.string(),
  day_utc: z.string(),
  advice: artisanInsightAdviceSchema,
  updated_at: z.string(),
});

export const artisanInsightMetricsSchema = z
  .object({
    window_days: z.number().int().catch(30),
    profile: z.object({
      summary_missing: z.boolean().catch(false),
      location_missing: z.boolean().catch(false),
      public_contacts_missing: z.boolean().catch(false),
      profile_photo_missing: z.boolean().catch(false),
    }),
    listings: z
      .object({
        total: z.number().int().catch(0),
        approved_public: z.number().int().catch(0),
        approved_without_media: z.number().int().catch(0),
      })
      .passthrough(),
    inquiries_30d: z
      .object({
        new_threads: z.number().int().catch(0),
        unread_threads: z.number().int().catch(0),
        completed_threads: z.number().int().catch(0),
      })
      .passthrough(),
    reviews: z.object({
      average_rating: z.number().nullable().catch(null),
      review_count: z.number().int().catch(0),
    }),
  })
  .passthrough();

export const artisanAiInsightsResponseSchema = z.object({
  run: artisanInsightRunSchema.nullable().catch(null),
  stale: z.boolean().catch(false),
  has_updates_since_run: z.boolean().optional().catch(false),
  metrics: artisanInsightMetricsSchema,
  generations_used: z.number().int().min(0).catch(0),
  generations_limit: z.number().int().positive().catch(6),
  generations_left: z.number().int().min(0).catch(0),
});

export type ArtisanInsightCard = z.infer<typeof artisanInsightCardSchema>;
export type ArtisanInsightRun = z.infer<typeof artisanInsightRunSchema>;
export type ArtisanAiInsightsResponse = z.infer<
  typeof artisanAiInsightsResponseSchema
>;
