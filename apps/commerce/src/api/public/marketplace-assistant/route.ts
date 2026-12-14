import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  isPublicAiAssistantEnabled,
  requestPublicAssistant,
} from "../../../modules/ai-draft/provider.js";
import { redactContacts } from "../../../modules/ai-draft/assistant-contract.js";
import {
  buildPublicAssistantPrompt,
  buildPublicCatalogContext,
  PUBLIC_ASSISTANT_OUTPUT_SCHEMA,
  publicAssistantInputSchema,
  validatePublicAssistantResponse,
  type PublicCatalogContextItem,
} from "../../../modules/ai-draft/public-assistant.js";
import { MARKETPLACE_MODULE } from "../../../modules/marketplace/constants.js";
import type { MarketplaceServiceType } from "../../../types/service-types.js";

const HONEYPOT_REPLY =
  "Дякуємо за звернення! Перегляньте каталог ЛАЙФ, щоб обрати виріб або послугу.";

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!isPublicAiAssistantEnabled()) {
    res.status(503).json({
      code: "ai_unavailable",
      message: "ШІ-помічник зараз недоступний.",
    });
    return;
  }

  const parsed = publicAssistantInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      code: "validation",
      message: "Перевірте текст запитання.",
    });
    return;
  }

  // Honeypot: people never see this field. Pretend it worked, call no AI.
  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    res.status(200).json({ reply: HONEYPOT_REPLY, suggestions: [] });
    return;
  }

  const message = redactContacts(parsed.data.message);
  const history = (parsed.data.history ?? []).map(({ role, text }) => ({
    role,
    text: redactContacts(text),
  }));

  let catalog: PublicCatalogContextItem[] = [];
  try {
    const service = req.scope.resolve(
      MARKETPLACE_MODULE,
    ) as MarketplaceServiceType;
    catalog = await buildPublicCatalogContext(service);
  } catch {
    catalog = [];
  }

  const prompt = buildPublicAssistantPrompt({ message, history, catalog });
  try {
    const result = await requestPublicAssistant(
      {
        instructions: prompt.instructions,
        data: prompt.data,
        schema: PUBLIC_ASSISTANT_OUTPUT_SCHEMA,
      },
      {
        timeoutMs: 45_000,
        validate: (raw) => validatePublicAssistantResponse(raw, catalog),
      },
    );
    res
      .status(200)
      .json({ reply: result.reply, suggestions: result.suggestions });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "ai_timeout" || code === "gemini_timeout") {
      res.status(504).json({
        code,
        message: "ШІ-помічник не встиг відповісти. Спробуйте ще раз.",
      });
      return;
    }
    if (code === "ai_unavailable") {
      res.status(503).json({
        code,
        message: "ШІ-помічник зараз недоступний.",
      });
      return;
    }
    if (code === "ai_quota") {
      res.status(429).json({
        code,
        message: "Ліміт ШІ-помічника вичерпано. Спробуйте пізніше.",
      });
      return;
    }
    res.status(502).json({
      code: code.startsWith("ai_") ? code : "ai_failed",
      message: "ШІ-помічник зараз недоступний.",
    });
  }
}
