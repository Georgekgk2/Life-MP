import { z } from "zod";

export const artisanCategoryValues = [
  "pottery",
  "textile",
  "care",
  "home",
  "gastronomy",
  "art",
  "services",
  "other",
] as const;

export type ArtisanCategory = (typeof artisanCategoryValues)[number];

export const categoryOptions: readonly {
  readonly value: ArtisanCategory;
  readonly label: string;
}[] = [
  { value: "pottery", label: "Кераміка, гончарство та посуд" },
  { value: "textile", label: "Текстиль, вишивка та одяг" },
  { value: "care", label: "Натуральний догляд і косметика" },
  { value: "home", label: "Дім, декор, свічки та затишок" },
  { value: "gastronomy", label: "Крафтова гастрономія та мед" },
  { value: "art", label: "Мистецтво, графіка та сувеніри" },
  { value: "services", label: "Крафтові послуги, майстер-класи та навчання" },
  { value: "other", label: "Інше локальне ремесло" },
];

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

export const artisanApplicationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Вкажіть ваше ім'я та прізвище (не менше 2 символів)")
    .max(100, "Ім'я занадто довге (максимум 100 символів)"),
  workshopName: z
    .string()
    .trim()
    .min(2, "Вкажіть назву вашої майстерні чи бренду (не менше 2 символів)")
    .max(100, "Назва майстерні занадто довга (максимум 100 символів)"),
  category: z.enum(artisanCategoryValues, {
    error: "Оберіть категорію виробів чи послуг",
  }),
  description: z
    .string()
    .trim()
    .min(
      20,
      "Опишіть ваші вироби чи послуги та матеріали (не менше 20 символів)",
    )
    .max(1000, "Опис занадто довгий (максимум 1000 символів)"),
  email: z
    .string()
    .trim()
    .email("Введіть коректну адресу електронної пошти")
    .max(254, "Електронна пошта занадто довга"),
  phone: z
    .string()
    .trim()
    .min(10, "Введіть номер телефону (не менше 10 символів)")
    .max(20, "Номер телефону занадто довгий")
    .regex(
      /^[+]?[0-9\s\-()]{10,20}$/,
      "Введіть коректний номер телефону (наприклад, +380 67 123 45 67)",
    ),
  portfolioUrl: z
    .string()
    .trim()
    .max(200, "Посилання занадто довге (максимум 200 символів)")
    .transform((value, ctx) => {
      const normalized = normalizePortfolioValue(value);
      if (normalized === null) {
        ctx.addIssue({
          code: "custom",
          message:
            "Введіть коректне посилання (https://...) або нікнейм соцмережі (@handle)",
        });
        return z.NEVER;
      }
      return normalized;
    })
    .optional()
    .or(z.literal("")),
  acceptedTerms: z.literal(true, {
    error: "Необхідно підтвердити згоду з правилами спільноти",
  }),
  acceptedPrivacy: z.literal(true, {
    error: "Потрібно надати згоду на обробку персональних даних",
  }),
});

export type ArtisanApplicationInput = z.infer<typeof artisanApplicationSchema>;
