import { z } from "zod";
import {
  catalogCategorySlugs,
  listingTypes,
  serviceFormats,
  serviceParticipationOptions,
  servicePriceUnits,
} from "./constants.js";

const price = z.number().int().min(0).max(100_000);
const participantCount = z.number().int().min(1).max(200).nullish();
const serviceFields = {
  service_format: z.enum(serviceFormats).nullish(),
  service_formats: z.array(z.enum(serviceFormats)).min(1).max(3).nullish(),
  service_participation: z
    .array(z.enum(serviceParticipationOptions))
    .max(2)
    .nullish(),
  min_participants: participantCount,
  max_participants: participantCount,
  price_unit: z.enum(servicePriceUnits).nullish(),
  duration: z.string().trim().min(2).max(50).nullish(),
};

const listingFields = z.object({
  listing_type: z.enum(listingTypes).optional(),
  price_uah: price.nullish(),
  price_variants: z
    .array(
      z
        .strictObject({
          label: z.string().trim().min(1).max(60),
          price_uah: price,
          free: z.boolean().optional(),
          description: z.string().trim().max(500).nullable().optional(),
        })
        .superRefine((variant, ctx) => {
          if (variant.price_uah === 0 && variant.free !== true) {
            ctx.addIssue({
              code: "custom",
              path: ["price_uah"],
              message: "A zero-priced variant must be explicitly marked free.",
            });
          }
          if (variant.free === true && variant.price_uah !== 0) {
            ctx.addIssue({
              code: "custom",
              path: ["free"],
              message: "A free variant must have a zero price.",
            });
          }
        }),
    )
    .max(10)
    .nullish(),
  ...serviceFields,
});

export type VendorListingFields = z.infer<typeof listingFields>;

function normalizeListingFields(
  value: VendorListingFields,
  ctx: z.RefinementCtx,
) {
  const issue = (field: keyof VendorListingFields, message: string) =>
    ctx.addIssue({ code: "custom", path: [field], message });
  const listingType = value.listing_type ?? "product";
  const priceVariants = value.price_variants?.length
    ? value.price_variants.map((variant) => ({
        ...variant,
        free: variant.free === true,
        description: variant.description?.length ? variant.description : null,
      }))
    : null;
  const serviceFormats = value.service_formats
    ? [...new Set(value.service_formats)]
    : value.service_format
      ? [value.service_format]
      : null;
  const priceUah = priceVariants
    ? Math.min(...priceVariants.map((variant) => variant.price_uah))
    : (value.price_uah ?? null);

  if (priceUah === 0 && !priceVariants?.some((variant) => variant.free)) {
    issue("price_uah", "A zero listing price requires a free price variant.");
  }

  if (listingType === "product") {
    for (const field of Object.keys(
      serviceFields,
    ) as (keyof typeof serviceFields)[]) {
      if (value[field] != null) {
        issue(field, "Product listings cannot include service details.");
      }
    }
    if (priceUah == null) {
      issue("price_uah", "Product listings require a price or price variants.");
    }
  } else {
    if (!serviceFormats?.length) {
      issue("service_format", "Service listings require a service format.");
    }
    if (value.duration == null) {
      issue("duration", "Service listings require a duration.");
    }
    if (
      value.min_participants != null &&
      value.max_participants != null &&
      value.max_participants < value.min_participants
    ) {
      issue(
        "max_participants",
        "Maximum participants cannot be below the minimum.",
      );
    }
  }

  return {
    listing_type: listingType,
    price_uah: priceUah,
    price_variants: priceVariants,
    service_format: serviceFormats?.[0] ?? null,
    service_formats: serviceFormats,
    service_participation: value.service_participation?.length
      ? [...new Set(value.service_participation)]
      : null,
    min_participants: value.min_participants ?? null,
    max_participants: value.max_participants ?? null,
    price_unit: value.price_unit ?? null,
    duration: value.duration ?? null,
  };
}

const vendorListingInput = z.strictObject({
  ...listingFields.shape,
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(5000),
  category_slug: z.enum(catalogCategorySlugs).nullish(),
});

export const VendorListingCreateInput = vendorListingInput.transform(
  (value, ctx) => ({
    ...value,
    category_slug: value.category_slug ?? null,
    ...normalizeListingFields(value, ctx),
  }),
);

export const VendorListingUpdateInput = vendorListingInput.partial();

const effectiveListingFields = listingFields.transform(normalizeListingFields);

export function resolveVendorListingUpdate(
  input: unknown,
  current: VendorListingFields,
) {
  const parsed = VendorListingUpdateInput.safeParse(input);
  if (!parsed.success) return parsed;

  const update = parsed.data;
  const currentType = current.listing_type ?? "product";
  const nextType = update.listing_type ?? currentType;
  // Type changes clear old type-specific fields. A format edit replaces the
  // pair together so a legacy-only edit is not overridden by a stored array.
  const existingDetails = nextType === currentType ? { ...current } : {};
  if (
    update.service_format !== undefined ||
    update.service_formats !== undefined
  ) {
    delete existingDetails.service_format;
    delete existingDetails.service_formats;
  }
  const next = effectiveListingFields.safeParse({
    price_uah: current.price_uah,
    ...existingDetails,
    ...update,
    listing_type: nextType,
  });
  if (!next.success) return next;

  return { success: true as const, data: { ...update, ...next.data } };
}
