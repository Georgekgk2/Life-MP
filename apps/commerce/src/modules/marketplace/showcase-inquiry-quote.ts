import { normalizeBuyerContact } from "@life/types";
import { z } from "zod";
import { ShowcaseInquiryInput, type ShowcaseListing } from "./showcase.js";
import { normalizePublicPriceVariants } from "./price-variants.js";

/**
 * What the buyer saw when sending the inquiry. Without variants the first two
 * fields are null and the price is the listing price; with variants the index
 * is zero-based into the published `price_variants`.
 */
export const ShowcaseInquiryQuote = z.strictObject({
  variant_index: z.number().int().min(0).max(99).nullable(),
  label: z.string().trim().max(200).nullable(),
  price_uah: z.number().finite().min(0).max(10_000_000).nullable(),
});
export type ShowcaseInquiryQuote = z.infer<typeof ShowcaseInquiryQuote>;

const BuyerEmail = z
  .string()
  .max(254)
  .refine((value) => !/[\r\n]/.test(value))
  .trim()
  .email();

const BuyerReplyContact = z
  .strictObject({
    channel: z.enum(["phone", "telegram", "viber", "whatsapp", "messenger"]),
    value: z.string().min(1).max(254),
  })
  .transform(({ channel, value }, context) => {
    const normalized = normalizeBuyerContact(channel, value);
    if (!normalized) {
      context.addIssue({ code: "custom", message: "Некоректний контакт." });
      return z.NEVER;
    }
    return { channel, value: normalized };
  });

const EmailReplyInput = ShowcaseInquiryInput.omit({ email: true }).extend({
  email: BuyerEmail,
  quote: ShowcaseInquiryQuote,
});

const AlternateReplyInput = z.strictObject({
  name: ShowcaseInquiryInput.shape.name,
  message: ShowcaseInquiryInput.shape.message,
  accepted_privacy: z.literal(true),
  website: ShowcaseInquiryInput.shape.website,
  reply_contact: BuyerReplyContact,
  quote: ShowcaseInquiryQuote,
});

/** Legacy email submissions remain valid. New clients may select one channel. */
export const ShowcaseInquiryWithQuoteInput = z.union([
  EmailReplyInput,
  AlternateReplyInput,
]);

export type QuoteCheck =
  | { ok: true; quote: ShowcaseInquiryQuote }
  | { ok: false; currentQuote: ShowcaseInquiryQuote | null };

/**
 * Compares the buyer's quote with the approved showcase projection. On a
 * mismatch it returns the quote the buyer should see now, or null when the
 * chosen variant no longer exists and the buyer has to choose again.
 */
export function checkShowcaseQuote(
  listing: Pick<ShowcaseListing, "price_uah" | "price_variants">,
  quote: ShowcaseInquiryQuote,
): QuoteCheck {
  const variants = normalizePublicPriceVariants(listing.price_variants) ?? [];

  if (variants.length === 0) {
    const current: ShowcaseInquiryQuote = {
      variant_index: null,
      label: null,
      price_uah: listing.price_uah ?? null,
    };
    if (quote.variant_index !== null) return { ok: false, currentQuote: null };
    return sameQuote(current, quote)
      ? { ok: true, quote: current }
      : { ok: false, currentQuote: current };
  }

  if (quote.variant_index === null) return { ok: false, currentQuote: null };

  const atIndex = variants[quote.variant_index];
  if (atIndex && atIndex.label === quote.label) {
    const current = {
      variant_index: quote.variant_index,
      label: atIndex.label,
      price_uah: atIndex.price_uah,
    };
    return sameQuote(current, quote)
      ? { ok: true, quote: current }
      : { ok: false, currentQuote: current };
  }

  // The artisan may have reordered variants: offer the same label if it is
  // unique, otherwise the buyer must choose again.
  const matches = variants.flatMap((variant, index) =>
    variant && variant.label === quote.label
      ? [
          {
            variant_index: index,
            label: variant.label,
            price_uah: variant.price_uah,
          },
        ]
      : [],
  );
  return { ok: false, currentQuote: matches.length === 1 ? matches[0]! : null };
}

function sameQuote(a: ShowcaseInquiryQuote, b: ShowcaseInquiryQuote): boolean {
  return (
    a.variant_index === b.variant_index &&
    a.label === b.label &&
    a.price_uah === b.price_uah
  );
}
