import { z } from "zod";

const publicPriceVariantSchema = z
  .object({
    label: z.string().trim().min(1).max(60),
    price_uah: z.number().int().min(0).max(100_000),
    free: z.boolean().optional().default(false),
    description: z.string().trim().max(500).nullable().optional().catch(null),
  })
  .superRefine((variant, ctx) => {
    if (variant.free && variant.price_uah !== 0) {
      ctx.addIssue({
        code: "custom",
        path: ["price_uah"],
        message: "Invalid free price variant",
      });
    }
  })
  .transform((variant) => ({
    ...variant,
    // Legacy zero-priced rows predate the explicit free checkbox.
    free: variant.free || variant.price_uah === 0,
    description: variant.description ?? null,
  }));

/**
 * Mirrors the storefront response parser: malformed arrays become no variants
 * as a whole, so a bad row never shifts the buyer's selected index.
 */
export function normalizePublicPriceVariants(value: unknown) {
  if (!Array.isArray(value) || value.length > 10) return null;
  const parsed = z.array(publicPriceVariantSchema).safeParse(value);
  return parsed.success ? parsed.data : null;
}
