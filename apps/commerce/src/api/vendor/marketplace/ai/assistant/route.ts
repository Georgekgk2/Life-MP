import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  assistantEnabled,
  requestAssistant,
} from "../../../../../modules/ai-draft/provider.js";
import {
  artisanAssistantRequestSchema,
  redactContacts,
  validateAssistantResponse,
  type ArtisanAssistantInput,
} from "../../../../../modules/ai-draft/assistant-contract.js";
import { buildArtisanAssistantPrompt } from "../../../../../modules/ai-draft/assistant-prompt.js";
import {
  buildVendorMetricsSnapshot,
  type VendorMetricsV1,
} from "../../../../../modules/ai-draft/vendor-insights.js";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants.js";
import type MarketplaceModuleService from "../../../../../modules/marketplace/service.js";
import type { MarketplaceServiceType } from "../../../../../types/service-types.js";

type AuthenticatedAssistantRequest = MedusaRequest & {
  vendorMember?: { vendor_id: string };
};

const outputSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    reply: { type: "string" },
    suggestions: {
      type: "array",
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          field: { type: "string" },
          value: { type: "string" },
          reason: { type: "string" },
        },
        required: ["field", "value", "reason"],
      },
    },
  },
  required: ["reply", "suggestions"],
};

function sendError(
  res: MedusaResponse,
  status: number,
  code: string,
  message: string,
) {
  return res.status(status).json({ code, message });
}

export async function POST(
  req: AuthenticatedAssistantRequest,
  res: MedusaResponse,
) {
  if (!assistantEnabled()) {
    return sendError(
      res,
      503,
      "ai_unavailable",
      "AI-асистент зараз недоступний.",
    );
  }
  if (!req.vendorMember?.vendor_id) {
    return sendError(
      res,
      401,
      "unauthorized",
      "Потрібно увійти до кабінету майстра.",
    );
  }
  const parsed = artisanAssistantRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(
      res,
      400,
      "validation",
      "Перевірте дані й повторіть запит.",
    );
  }
  const service = req.scope.resolve(
    MARKETPLACE_MODULE,
  ) as MarketplaceModuleService;
  const vendorId = req.vendorMember.vendor_id;
  const examples = await service.listCatalogListings(
    { vendor_id: vendorId, state: ["approved", "published"] },
    {
      select: ["title", "description", "category_slug", "listing_type"],
      order: { created_at: "DESC", id: "DESC" },
      take: 3,
    },
  );

  const request = parsed.data;
  const messages = request.messages.map((item) => ({
    ...item,
    text: redactContacts(item.text),
  }));
  const safeRequest: ArtisanAssistantInput =
    request.scope === "profile"
      ? {
          ...request,
          messages,
          fields: { description: redactContacts(request.fields.description) },
        }
      : {
          ...request,
          messages,
          fields: {
            ...request.fields,
            title: redactContacts(request.fields.title),
            description: redactContacts(request.fields.description),
            duration: redactContacts(request.fields.duration),
            priceUah: redactContacts(request.fields.priceUah.slice(0, 12)),
            priceVariants: request.fields.priceVariants.map(
              ({ label, priceUah, description }) => ({
                label: redactContacts(label),
                priceUah: redactContacts(priceUah),
                description: redactContacts(description),
              }),
            ),
          },
        };
  let metricsSummary: VendorMetricsV1 | undefined;
  try {
    metricsSummary = await buildVendorMetricsSnapshot(
      service as unknown as MarketplaceServiceType,
      vendorId,
    );
  } catch {
    metricsSummary = undefined;
  }
  const prompt = buildArtisanAssistantPrompt(safeRequest, {
    metricsSummary,
    recentListings: examples.map(
      ({ title, description, category_slug, listing_type }) => ({
        title: redactContacts(String(title ?? "").slice(0, 160)),
        description: redactContacts(String(description ?? "").slice(0, 700)),
        category_slug: typeof category_slug === "string" ? category_slug : null,
        listing_type,
      }),
    ),
  });
  try {
    const output = await requestAssistant(
      {
        instructions: prompt.instructions,
        data: prompt.data,
        schema: outputSchema,
      },
      {
        mode: request.mode,
        reasoning: request.mode === "review" ? "low" : "high",
        timeoutMs: 110_000,
        validate: (value) => validateAssistantResponse(value, safeRequest),
      },
    );
    return res.status(200).json(output);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "ai_quota") {
      return sendError(
        res,
        429,
        "ai_quota",
        "Щоденний ліміт AI-асистента вичерпано.",
      );
    }
    if (code === "ai_timeout") {
      return sendError(
        res,
        504,
        "ai_timeout",
        "Асистент не встиг відповісти. Спробуйте ще раз.",
      );
    }
    if (code === "ai_unavailable") {
      return sendError(
        res,
        503,
        "ai_unavailable",
        "AI-асистент тимчасово недоступний.",
      );
    }
    return sendError(
      res,
      502,
      "ai_failed",
      "Не вдалося підготувати відповідь асистента.",
    );
  }
}
