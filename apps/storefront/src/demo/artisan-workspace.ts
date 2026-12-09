import { z } from "zod";

import { vendorCategoryOptions } from "@/schema/vendor-product";

export type ArtisanDemoListingType = "product" | "service";
export type ArtisanDemoServiceFormat = "offline_studio" | "online" | "on_site";

export const artisanDemoListingTypeLabels: Record<
  ArtisanDemoListingType,
  string
> = {
  product: "Виріб",
  service: "Послуга",
};

export const artisanDemoServiceFormatLabels: Record<
  ArtisanDemoServiceFormat,
  string
> = {
  offline_studio: "Офлайн у майстерні",
  online: "Онлайн",
  on_site: "Виїзна послуга",
};

export const artisanDemoDraftSchema = z
  .object({
    type: z.enum(["product", "service"]).default("product"),
    name: z
      .string()
      .trim()
      .min(2, "Вкажіть назву (не менше 2 символів)")
      .max(100, "Назва занадто довга (максимум 100 символів)"),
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
      .max(1000, "Опис занадто довгий (максимум 1000 символів)"),
    priceUah: z
      .number({ error: "Вкажіть коректну ціну у гривнях" })
      .int("Ціна повинна бути цілим числом")
      .min(1, "Ціна повинна бути не менше 1 ₴")
      .max(100000, "Максимальна ціна — 100 000 ₴"),
    serviceFormat: z.enum(["offline_studio", "online", "on_site"]).optional(),
    duration: z
      .string()
      .trim()
      .max(50, "Опис тривалості занадто довгий")
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "service") {
      if (!data.serviceFormat) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Оберіть формат надання послуги",
          path: ["serviceFormat"],
        });
      }
      if (!data.duration || data.duration.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Вкажіть тривалість (наприклад, '2 години')",
          path: ["duration"],
        });
      }
    }
  });

export type ArtisanDemoDraftInput = z.infer<typeof artisanDemoDraftSchema>;
export type ArtisanDemoCategorySlug = ArtisanDemoDraftInput["categorySlug"];
export type ArtisanDemoListingStatus =
  "draft" | "in_review" | "changes_requested";

export type ArtisanDemoListing = ArtisanDemoDraftInput & {
  id: string;
  status: ArtisanDemoListingStatus;
};

export const artisanDemoProfile = {
  name: "Майстерня «Тепла оселя»",
  description:
    "Синтетичний профіль для демонстрації каталогу та послуг майстра.",
} as const;

export const artisanDemoListings = [
  {
    id: "demo-listing-draft",
    name: "Чашка «Тихий ранок»",
    type: "product",
    categorySlug: "dim",
    description:
      "Керамічна чашка ручної роботи, зручна форма для щоденного чаювання.",
    priceUah: 480,
    status: "draft",
  },
  {
    id: "demo-listing-service",
    name: "Майстер-клас із гончарства для двох",
    type: "service",
    categorySlug: "maisteria",
    serviceFormat: "offline_studio",
    duration: "2 години",
    description:
      "Індивідуальний практичний майстер-клас за гончарним кругом із випалом двох готових виробів.",
    priceUah: 1400,
    status: "draft",
  },
  {
    id: "demo-listing-review",
    name: "Лляний шопер «Тиха неділя»",
    type: "product",
    categorySlug: "odiah",
    description:
      "Містка тканинна торба з широкими ручками, приклад виробу для каталогу.",
    priceUah: 620,
    status: "in_review",
  },
  {
    id: "demo-listing-changes",
    name: "Набір свічок «Липневий сад»",
    type: "product",
    categorySlug: "podarunky",
    description: "Демонстраційний набір із трьох свічок у матових склянках.",
    priceUah: 540,
    status: "changes_requested",
  },
] satisfies readonly ArtisanDemoListing[];

export const artisanDemoStatusLabels: Record<ArtisanDemoListingStatus, string> =
  {
    draft: "Чернетка",
    in_review: "На перевірці",
    changes_requested: "Потрібні зміни",
  };

export function isArtisanDemoCategorySlug(
  value: string,
): value is ArtisanDemoCategorySlug {
  return vendorCategoryOptions.some((option) => option.value === value);
}
