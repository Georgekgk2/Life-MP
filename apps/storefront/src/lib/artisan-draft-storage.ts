import { z } from "zod";

import {
  artisanServiceFormatSchema,
  artisanServiceParticipationSchema,
  artisanServicePriceUnitSchema,
  isArtisanCategorySlug,
  MAX_ARTISAN_PRICE_VARIANTS,
  type ArtisanCategorySlug,
} from "@/schema/artisan-cabinet";

const storedPrefsSchema = z.object({
  type: z.enum(["product", "service"]),
  categorySlug: z.custom<ArtisanCategorySlug | "">(
    (value) =>
      typeof value === "string" &&
      (value === "" || isArtisanCategorySlug(value)),
  ),
  serviceFormat: z
    .union([artisanServiceFormatSchema, z.literal("")])
    .optional(),
  serviceFormats: z.array(artisanServiceFormatSchema).max(3).optional(),
  duration: z.string().max(80),
});

function migrateServiceFormats<T extends z.infer<typeof storedPrefsSchema>>({
  serviceFormat,
  serviceFormats,
  ...value
}: T) {
  return {
    ...value,
    serviceFormats: serviceFormats ?? (serviceFormat ? [serviceFormat] : []),
  };
}

const prefsSchema = storedPrefsSchema.transform(migrateServiceFormats);

const draftSchema = storedPrefsSchema
  .extend({
    title: z.string().max(160),
    description: z.string().max(5000),
    priceUah: z.string(),
    priceVariants: z
      .array(
        z.object({
          label: z.string().max(60),
          priceUah: z.string(),
          free: z.boolean().optional(),
          description: z.string().max(500).default(""),
        }),
      )
      .max(MAX_ARTISAN_PRICE_VARIANTS)
      .default([]),
    serviceParticipation: z
      .array(artisanServiceParticipationSchema)
      .max(2)
      .default([]),
    minParticipants: z.string().default(""),
    maxParticipants: z.string().default(""),
    priceUnit: z
      .union([artisanServicePriceUnitSchema, z.literal("")])
      .default(""),
  })
  .transform(migrateServiceFormats);

export type ArtisanPrefs = z.infer<typeof prefsSchema>;
export type ArtisanListingDraft = z.infer<typeof draftSchema>;

type StorageKind = "prefs" | "listing-draft";

function hasDraftContent({ type, ...fields }: ArtisanListingDraft): boolean {
  return (
    type === "service" ||
    Object.values(fields).some((value) =>
      typeof value === "string" ? value.trim() !== "" : value.length > 0,
    )
  );
}

function key(vendorId: string, kind: StorageKind): string {
  return `life:artisan:v1:${kind}:${vendorId}`;
}

function load<T>(vendorId: string, kind: StorageKind, schema: z.ZodType<T>) {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key(vendorId, kind));
    if (raw === null) return null;
    const result = schema.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function save<T>(
  vendorId: string,
  kind: StorageKind,
  schema: z.ZodType<T>,
  value: T,
) {
  if (typeof window === "undefined") return;
  try {
    const result = schema.safeParse(value);
    if (result.success) {
      window.localStorage.setItem(
        key(vendorId, kind),
        JSON.stringify(result.data),
      );
    }
  } catch {
    // The form still works if browser storage is blocked or full.
  }
}

export function loadArtisanPrefs(vendorId: string): ArtisanPrefs | null {
  return load(vendorId, "prefs", prefsSchema);
}

export function saveArtisanPrefs(vendorId: string, prefs: ArtisanPrefs): void {
  save(vendorId, "prefs", prefsSchema, prefs);
}

export function loadListingDraft(vendorId: string): ArtisanListingDraft | null {
  const draft = load(vendorId, "listing-draft", draftSchema);
  return draft && hasDraftContent(draft) ? draft : null;
}

export function saveListingDraft(
  vendorId: string,
  draft: ArtisanListingDraft,
): void {
  if (!hasDraftContent(draft)) {
    clearListingDraft(vendorId);
    return;
  }
  save(vendorId, "listing-draft", draftSchema, draft);
}

export function clearListingDraft(vendorId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key(vendorId, "listing-draft"));
  } catch {
    // Browser storage can be disabled in private WebViews.
  }
}
