import { z } from "zod";
import {
  catalogCategorySlugs,
  serviceFormats,
  serviceParticipationOptions,
  servicePriceUnits,
} from "../marketplace/constants.js";
import {
  appendNotices,
  detectRegulatedListingKind,
  findUnsupportedClaims,
  mandatoryFactsNotice,
  missingMandatoryFacts,
  multiplePricesNotice,
  stripClaimSentences,
  unsupportedClaimsNotice,
} from "./listing-fact-guard.js";

const variant = z
  .object({
    label: z.string().max(60),
    priceUah: z.string().max(12),
    description: z.string().max(500),
  })
  .strict();

export const assistantFieldsSchema = z
  .object({
    type: z.enum(["product", "service"]),
    categorySlug: z.union([z.enum(catalogCategorySlugs), z.literal("")]),
    serviceFormat: z.union([z.enum(serviceFormats), z.literal("")]).optional(),
    serviceFormats: z.array(z.enum(serviceFormats)).max(3).optional(),
    duration: z.string().max(80),
    title: z.string().max(160),
    description: z.string().max(5000),
    priceUah: z.string().max(12),
    priceVariants: z.array(variant).max(10),
    serviceParticipation: z.array(z.enum(serviceParticipationOptions)).max(2),
    minParticipants: z.string().max(4),
    maxParticipants: z.string().max(4),
    priceUnit: z.union([z.enum(servicePriceUnits), z.literal("")]),
  })
  .strict();

const message = z
  .object({
    role: z.enum(["user", "assistant"]),
    text: z.string().trim().min(1).max(1500),
  })
  .strict();

const profileFieldsSchema = z
  .object({ description: z.string().max(1000) })
  .strict();
const assistantRequestBase = {
  mode: z.enum(["chat", "review"]),
  messages: z.array(message).max(12),
  focus: z.string().trim().min(1).max(80).optional(),
  consent: z.literal(true),
};

const assistantRequestShape = z.preprocess(
  (value) => {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !("scope" in value)
    ) {
      return { ...value, scope: "listing" };
    }
    return value;
  },
  z.union([
    z
      .object({
        ...assistantRequestBase,
        scope: z.literal("listing"),
        fields: assistantFieldsSchema,
      })
      .strict(),
    z
      .object({
        ...assistantRequestBase,
        scope: z.literal("profile"),
        fields: profileFieldsSchema,
      })
      .strict(),
  ]),
);

export const artisanAssistantRequestSchema = assistantRequestShape.superRefine(
  (value, ctx) => {
    if (value.mode === "chat" && value.messages.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["messages"],
        message: "Chat needs a user message.",
      });
    } else if (
      value.mode === "chat" &&
      value.messages[value.messages.length - 1]?.role !== "user"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["messages"],
        message: "Chat must end with a user message.",
      });
    }
    if (
      value.focus &&
      !(value.scope === "profile"
        ? value.focus === "description"
        : isAssistantFocus(value.focus, value.fields.priceVariants.length))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["focus"],
        message: "Unsupported field.",
      });
    }
  },
);

export type ArtisanAssistantInput = z.output<typeof assistantRequestShape>;

export const artisanAssistantResponseSchema = z
  .object({
    reply: z.string().trim().min(1).max(1500),
    suggestions: z
      .array(
        z
          .object({
            field: z.string().max(80),
            value: z.string().max(2000),
            reason: z.string().max(240),
          })
          .strict(),
      )
      .max(12),
  })
  .strict();

const baseFields = new Set([
  "title",
  "description",
  "categorySlug",
  "duration",
  "priceUah",
]);

const PRICE_AMOUNT = String.raw`(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d{1,6})`;
const EXPLICIT_PRICE_PATTERN = new RegExp(
  String.raw`(?<![\p{L}\d.,+\-−])(?<!\d[ \u00a0\u202f])(${PRICE_AMOUNT})(?![\d.,])\s*(?:₴|грн\.?|uah|грив(?:ня|ні|ень|ню|нею|нях|нями))(?![\p{L}\d])`,
  "giu",
);

function explicitPriceAmounts(text: string): string[] {
  const amounts = new Set<string>();
  for (const match of text.matchAll(EXPLICIT_PRICE_PATTERN)) {
    const amount = match[1];
    if (!amount) continue;
    const preceding = text.slice(0, match.index ?? 0);
    if (/[+\-−][\s\u00a0\u202f]*$/u.test(preceding)) continue;
    if (/\d[.,][\s\u00a0\u202f]*$/u.test(preceding)) continue;
    if (/\d[\s\u00a0\u202f]+$/u.test(preceding)) continue;
    amounts.add(amount.replace(/[ \u00a0\u202f]/g, ""));
  }
  return [...amounts];
}

export function isAllowedAssistantField(field: string, variantCount: number) {
  if (baseFields.has(field)) return true;
  const match = /^priceVariants\.(\d+)\.(label|description|priceUah)$/.exec(
    field,
  );
  return match !== null && Number(match[1]) < variantCount;
}

function isAssistantFocus(field: string, variantCount: number) {
  if (
    isAllowedAssistantField(field, variantCount) ||
    [
      "type",
      "serviceFormat",
      "categorySlug",
      "duration",
      "priceUnit",
      "minParticipants",
      "maxParticipants",
    ].includes(field)
  ) {
    return true;
  }
  if (["serviceFormats", "serviceParticipation"].includes(field)) return true;
  const match = /^priceVariants\.(\d+)$/.exec(field);
  return match !== null && Number(match[1]) < variantCount;
}

function maxFieldLength(field: string) {
  if (field === "title") return 160;
  if (field === "description") return 2000;
  if (field === "duration") return 80;
  if (field === "categorySlug") return 80;
  if (field === "priceUah" || field.endsWith(".priceUah")) return 12;
  if (field.endsWith(".label")) return 60;
  if (field.endsWith(".description")) return 500;
  return 0;
}

export function validateAssistantResponse(
  output: unknown,
  request: ArtisanAssistantInput,
) {
  const parsed = artisanAssistantResponseSchema.safeParse(output);
  if (!parsed.success) throw new Error("ai_failed");
  const suggestions = parsed.data.suggestions.filter(
    ({ field, value, reason }) => {
      const maximum =
        request.scope === "profile" && field === "description"
          ? 1000
          : maxFieldLength(field);
      if (
        !(request.scope === "profile"
          ? field === "description"
          : isAllowedAssistantField(
              field,
              request.fields.priceVariants.length,
            )) ||
        maximum === 0 ||
        value.trim().length === 0 ||
        value.length > maximum ||
        /[<>]/.test(value) ||
        hasControlCharacter(
          value,
          field === "description" || field.endsWith(".description"),
        )
      ) {
        return false;
      }
      const currentValue = readAssistantField(field, request);
      if (currentValue !== undefined && currentValue !== "" && value === "") {
        return false;
      }
      if (field === "categorySlug") {
        return (
          value !== "" &&
          (catalogCategorySlugs as readonly string[]).includes(value)
        );
      }
      if (
        request.scope === "listing" &&
        (field === "priceUah" || field.endsWith(".priceUah"))
      ) {
        if (value === "") return true;
        if (!/^\d{1,6}$/.test(value) || Number(value) > 100_000) return false;
        const existing =
          field === "priceUah"
            ? request.fields.priceUah
            : request.fields.priceVariants[Number(field.split(".")[1])]
                ?.priceUah;
        const userText =
          request.messages.filter(({ role }) => role === "user").at(-1)?.text ??
          "";
        const explicitAmounts = explicitPriceAmounts(userText);
        return (
          value !== "" &&
          !containsContact(value) &&
          !containsContact(reason) &&
          (value === existing || explicitAmounts.includes(value))
        );
      }
      return !containsContact(value) && !containsContact(reason);
    },
  );
  const reply = redactContacts(parsed.data.reply);
  if (request.scope !== "listing") return { reply, suggestions };
  return applyListingFactGuards(reply, suggestions, request);
}

type AssistantSuggestion = z.output<
  typeof artisanAssistantResponseSchema
>["suggestions"][number];
type ListingAssistantInput = Extract<
  ArtisanAssistantInput,
  { scope: "listing" }
>;

/**
 * Deterministic repairs on top of the model output: drop unconfirmed
 * high-risk claims, keep every stated price, and ask for mandatory food and
 * cosmetics facts the artisan has not provided yet.
 */
function applyListingFactGuards(
  reply: string,
  suggestions: AssistantSuggestion[],
  request: ListingAssistantInput,
) {
  const { fields } = request;
  const userMessages = request.messages
    .filter(({ role }) => role === "user")
    .map(({ text }) => text);
  const sourceText = [
    ...userMessages,
    fields.title,
    fields.description,
    ...fields.priceVariants.flatMap(({ label, description }) => [
      label,
      description,
    ]),
  ].join("\n");
  const notices: string[] = [];

  const removedClaims = new Set<string>();
  let guarded = suggestions.flatMap((suggestion) => {
    const claims = findUnsupportedClaims(suggestion.value, sourceText);
    if (!claims.length) return [suggestion];
    claims.forEach(({ label }) => removedClaims.add(label));
    const multiline =
      suggestion.field === "description" ||
      suggestion.field.endsWith(".description");
    if (!multiline) return [];
    const value = stripClaimSentences(suggestion.value, claims);
    return value ? [{ ...suggestion, value }] : [];
  });

  const statedAmounts = explicitPriceAmounts(userMessages.at(-1) ?? "");
  if (statedAmounts.length >= 2) {
    const variantAmounts = new Set([
      ...fields.priceVariants.map(({ priceUah }) => priceUah),
      ...guarded
        .filter(({ field }) => field.endsWith(".priceUah"))
        .map(({ value }) => value),
    ]);
    if (!statedAmounts.every((amount) => variantAmounts.has(amount))) {
      // A single base price would silently drop the other stated amounts.
      guarded = guarded.filter(({ field }) => field !== "priceUah");
      notices.push(multiplePricesNotice(statedAmounts));
    }
  }

  const kind = detectRegulatedListingKind({
    type: fields.type,
    categorySlug: fields.categorySlug,
    texts: [fields.title, fields.description, ...userMessages],
  });
  if (kind) {
    const missing = missingMandatoryFacts(kind, sourceText, reply);
    if (missing.length) notices.unshift(mandatoryFactsNotice(kind, missing));
  }
  if (removedClaims.size) {
    notices.push(unsupportedClaimsNotice([...removedClaims]));
  }
  return {
    reply: appendNotices(reply, notices, 1500),
    suggestions: guarded,
  };
}

function readAssistantField(
  field: string,
  request: ArtisanAssistantInput,
): string | undefined {
  if (request.scope === "profile") {
    return field === "description" ? request.fields.description : undefined;
  }
  if (
    field === "title" ||
    field === "description" ||
    field === "duration" ||
    field === "priceUah"
  ) {
    return request.fields[field];
  }
  if (field === "categorySlug") return request.fields.categorySlug;
  const match = /^priceVariants\.(\d+)\.(label|description|priceUah)$/.exec(
    field,
  );
  if (!match) return undefined;
  const variant = request.fields.priceVariants[Number(match[1])];
  return variant?.[match[2] as keyof typeof variant];
}

function hasControlCharacter(value: string, allowMultiline: boolean) {
  return Array.from(value).some((character) => {
    if (allowMultiline && ["\n", "\r", "\t"].includes(character)) {
      return false;
    }
    const code = character.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159);
  });
}

export function redactContacts(text: string) {
  return text
    .replace(
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu,
      "[контакт приховано]",
    )
    .replace(/https?:\/\/\S+|www\.\S+/giu, "[посилання приховано]")
    .replace(/(?:\+?\d[\d() .-]{8,}\d)/gu, "[номер приховано]")
    .replace(/(^|\s)@[\p{L}\p{N}_.-]{2,}/gu, "$1[контакт приховано]");
}

function containsContact(text: string) {
  return (
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|https?:\/\/|www\.|(?:\+?\d[\d() .-]{8,}\d)/iu.test(
      text,
    ) || /(^|\s)@[\p{L}\p{N}_.-]{2,}/u.test(text)
  );
}
