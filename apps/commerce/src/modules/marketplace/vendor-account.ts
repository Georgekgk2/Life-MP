import { z } from "zod";

export const VENDOR_HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/;

export const VendorMarketplaceRegistrationInput = z
  .object({
    workshop_name: z.string().trim().min(2).max(100),
    display_name: z.string().trim().min(2).max(100),
    handle: z
      .string()
      .trim()
      .min(3)
      .max(60)
      .regex(VENDOR_HANDLE_PATTERN)
      .optional(),
    location: z.string().trim().max(120).nullable().optional(),
    summary: z.string().trim().max(1000).nullable().optional(),
    invite_code: z.string().trim().min(1).max(128).optional(),
    accepted_terms: z.literal(true),
    accepted_privacy_policy: z.literal(true),
  })
  .strict();

const UKRAINIAN_TRANSLITERATION: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "h",
  ґ: "g",
  д: "d",
  е: "e",
  є: "ie",
  ж: "zh",
  з: "z",
  и: "y",
  і: "i",
  ї: "i",
  й: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ю: "iu",
  я: "ia",
  ь: "",
  "’": "",
  "'": "",
  ʼ: "",
};

export function slugifyWorkshopName(workshopName: string): string {
  const transliterated = Array.from(workshopName.toLowerCase())
    .map((character) => UKRAINIAN_TRANSLITERATION[character] ?? character)
    .join("");
  const slug = transliterated
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");

  return slug || `maisternia-${Math.floor(Math.random() * 1_000_000)}`;
}

export function isUniqueConstraintViolation(
  error: unknown,
  constraints: readonly string[],
): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const candidate = current as {
      code?: unknown;
      constraint?: unknown;
      cause?: unknown;
      original?: unknown;
    };
    if (
      candidate.code === "23505" &&
      typeof candidate.constraint === "string" &&
      constraints.includes(candidate.constraint)
    ) {
      return true;
    }
    current = candidate.cause ?? candidate.original;
  }
  return false;
}
