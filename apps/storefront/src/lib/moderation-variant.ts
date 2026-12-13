/**
 * Variant-addressed moderation notes without an API or DB change.
 *
 * A note about one price variant is stored in the ordinary `rationale` text:
 *
 *   Варіант №2 — Набір із трьох
 *   Уточніть, що входить у набір.
 *
 * The first line is the binding, then a line break, then the explanation.
 * A general note has no such line. The artisan cabinet reads the binding back
 * with `moderationVariantIndex`.
 */

export type ModerationVariantOption = { readonly label: string };

export type ModerationVariantTarget = {
  /** Zero-based position in the listing's variants when the note was written. */
  index: number;
  label: string;
};

const HEADER_PREFIX = "Варіант №";
const HEADER_SEPARATOR = " — ";
const HEADER_PATTERN = /^Варіант №([1-9]\d{0,2}) — ([^\r\n]*)\r?\n/u;
const UNTITLED_VARIANT = "Без назви";

/** One-line, trimmed label as written into the header. */
function headerLabel(label: string): string {
  const clean = label.replace(/\s+/gu, " ").trim();
  return clean === "" ? UNTITLED_VARIANT : clean;
}

/** Comparison key: tolerant of case, spacing, Unicode form and apostrophes. */
function labelKey(label: string): string {
  return label
    .normalize("NFC")
    .replace(/[’ʼ'`´]/gu, "’")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase("uk-UA");
}

export function moderationVariantHeader(
  target: ModerationVariantTarget,
): string {
  return `${HEADER_PREFIX}${target.index + 1}${HEADER_SEPARATOR}${headerLabel(target.label)}`;
}

/** Characters the header and its line break take from the shared limit. */
export function moderationVariantPrefixLength(
  target: ModerationVariantTarget | null,
): number {
  return target ? moderationVariantHeader(target).length + 1 : 0;
}

export function composeModerationRationale(
  text: string,
  target: ModerationVariantTarget | null,
): string {
  const body = text.trim();
  return target ? `${moderationVariantHeader(target)}\n${body}` : body;
}

export type ParsedModerationRationale = {
  /** One-based number as written in the header. */
  number: number;
  label: string;
  header: string;
  body: string;
};

/** Returns null unless the text starts with an explicit variant header line. */
export function parseModerationRationale(
  rationale: string | null | undefined,
): ParsedModerationRationale | null {
  if (typeof rationale !== "string") return null;
  const text = rationale.replace(/^\s+/u, "");
  const match = HEADER_PATTERN.exec(text);
  if (!match) return null;
  const number = Number(match[1]);
  const label = (match[2] ?? "").trim();
  return {
    number,
    label,
    header: `${HEADER_PREFIX}${number}${HEADER_SEPARATOR}${label}`,
    body: text.slice(match[0].length).trim(),
  };
}

/**
 * Zero-based index of the variant a moderator note points to, or null.
 *
 * 1. The numbered position still has the same label: that position.
 * 2. Otherwise (the variant moved): the only variant with that label.
 * 3. No header, label not found, removed, or several matches: null.
 */
export function moderationVariantIndex(
  rationale: string | null | undefined,
  variants: readonly { label: string }[],
): number | null {
  const parsed = parseModerationRationale(rationale);
  if (!parsed || parsed.label === "" || !Array.isArray(variants)) return null;

  const wanted = labelKey(parsed.label);
  const position = parsed.number - 1;
  const atPosition = variants[position];
  if (
    atPosition &&
    typeof atPosition.label === "string" &&
    labelKey(atPosition.label) === wanted
  ) {
    return position;
  }

  let found: number | null = null;
  for (let index = 0; index < variants.length; index += 1) {
    const label = variants[index]?.label;
    if (typeof label !== "string" || labelKey(label) !== wanted) continue;
    if (found !== null) return null;
    found = index;
  }
  return found;
}

export type ModerationRationaleCheck =
  | { ok: true; rationale: string }
  | { ok: false; reason: "empty" | "too_long"; message: string };

export function checkModerationRationale({
  text,
  required,
  target,
  maxLength,
}: {
  text: string;
  required: boolean;
  target: ModerationVariantTarget | null;
  maxLength: number;
}): ModerationRationaleCheck {
  const body = text.trim();
  if (body === "") {
    if (required) {
      return {
        ok: false,
        reason: "empty",
        message: "Напишіть пояснення для майстра.",
      };
    }
    return { ok: true, rationale: "" };
  }

  const rationale = composeModerationRationale(body, target);
  if (rationale.length > maxLength) {
    const over = rationale.length - maxLength;
    return {
      ok: false,
      reason: "too_long",
      message: target
        ? `Разом із позначкою варіанта текст довший за ${maxLength} символів. Скоротіть пояснення на ${over}.`
        : `Текст довший за ${maxLength} символів. Скоротіть пояснення на ${over}.`,
    };
  }
  return { ok: true, rationale };
}
