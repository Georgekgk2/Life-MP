import { redactContacts } from "../ai-draft/assistant-contract.js";

export type ListingPromptInput = {
  title: string;
  description?: string | null;
  categorySlug?: string | null;
  listingType: "product" | "service";
  note?: string | null;
};

const MAX_PROMPT_CHARS = 1800;
const MAX_TITLE_CHARS = 300;
const MAX_DESCRIPTION_CHARS = 900;
const MAX_NOTE_CHARS = 300;
const MAX_CATEGORY_CHARS = 120;

function cleanText(value: string | null | undefined): string {
  if (!value) return "";
  return redactContacts(value).replace(/\s+/gu, " ").trim();
}

function truncateCleanly(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  const cut = value.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  const truncated = (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd();
  return truncated.replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}

function humanizeCategory(slug: string): string {
  return slug.replace(/[-_]+/gu, " ").replace(/\s+/gu, " ").trim();
}

export function buildFluxPrompt(input: ListingPromptInput): string {
  const title =
    truncateCleanly(cleanText(input.title), MAX_TITLE_CHARS) ||
    (input.listingType === "service"
      ? "a professional service"
      : "a handmade artisan product");
  const description = truncateCleanly(
    cleanText(input.description),
    MAX_DESCRIPTION_CHARS,
  );
  const note = truncateCleanly(cleanText(input.note), MAX_NOTE_CHARS);
  const category = truncateCleanly(
    humanizeCategory(cleanText(input.categorySlug)),
    MAX_CATEGORY_CHARS,
  );

  const parts: string[] = [];
  if (input.listingType === "service") {
    parts.push(
      `Professional editorial photography for an online marketplace service listing: ${title}.`,
      "Show the service being performed in a bright, welcoming real workspace with natural light, authentic materials and trustworthy craftsmanship.",
    );
  } else {
    parts.push(
      `Professional editorial product photography for an online marketplace listing: ${title}.`,
      "Handmade artisan quality, natural materials, rich visible texture and soft daylight on a clean neutral background.",
    );
  }
  if (category) parts.push(`Category: ${category}.`);
  if (description)
    parts.push(description.endsWith(".") ? description : `${description}.`);
  if (note) parts.push(note.endsWith(".") ? note : `${note}.`);
  parts.push(
    "Photorealistic, high resolution, natural colors, detailed close-up composition, no text, no watermark.",
  );

  return truncateCleanly(parts.join(" "), MAX_PROMPT_CHARS);
}
