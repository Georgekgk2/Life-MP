import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "zod";
import {
  assistantEnabled,
  TOKENHARBOR_MODEL,
  requestAssistant,
} from "../../../../../modules/ai-draft/provider.js";
import {
  buildVendorInsightsPrompt,
  buildVendorMetricsSnapshot,
  ensureProfilePhotoWarningCard,
  fingerprintMetrics,
  validateVendorInsightsResponse,
  VENDOR_INSIGHT_DAILY_LIMIT,
  VENDOR_INSIGHTS_OUTPUT_SCHEMA,
  type VendorInsightAdvice,
} from "../../../../../modules/ai-draft/vendor-insights.js";
import { resolveVendorMembershipFromAuthContext } from "../../../../../modules/marketplace/authorization.js";
import { MARKETPLACE_MODULE } from "../../../../../modules/marketplace/constants.js";
import type MarketplaceModuleService from "../../../../../modules/marketplace/service.js";
import type {
  AuthenticatedReq,
  MarketplaceServiceType,
  VendorAiInsightRun,
} from "../../../../../types/service-types.js";

type AuthenticatedInsightsRequest = MedusaRequest & {
  vendorMember?: { vendor_id: string };
  auth_context?: AuthenticatedReq["auth_context"];
};

const consentSchema = z.object({ consent: z.literal(true) }).strict();

function sendError(
  res: MedusaResponse,
  status: number,
  code: string,
  message: string,
) {
  return res.status(status).json({ code, message });
}

function dayString(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string" && value.length >= 10) {
    return value.slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function toPublicRun(run: VendorAiInsightRun) {
  return {
    id: run.id,
    day_utc: dayString(run.day_utc),
    advice: run.advice,
    updated_at: run.updated_at ?? new Date().toISOString(),
  };
}

function resolveService(req: AuthenticatedInsightsRequest) {
  return req.scope.resolve(MARKETPLACE_MODULE) as MarketplaceModuleService;
}

async function resolveAuthenticatedVendorId(
  req: AuthenticatedInsightsRequest,
): Promise<string | null> {
  if (req.vendorMember?.vendor_id) {
    return req.vendorMember.vendor_id;
  }
  if (!req.auth_context) {
    return null;
  }
  try {
    const membership = await resolveVendorMembershipFromAuthContext(
      req.auth_context,
      req.scope,
    );
    return membership.vendor_id;
  } catch {
    return null;
  }
}

export async function GET(
  req: AuthenticatedInsightsRequest,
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
  const vendorId = await resolveAuthenticatedVendorId(req);
  if (!vendorId) {
    return sendError(
      res,
      401,
      "unauthorized",
      "Потрібно увійти до кабінету майстра.",
    );
  }
  const service = resolveService(req);
  const metrics = await buildVendorMetricsSnapshot(
    service as unknown as MarketplaceServiceType,
    vendorId,
  );
  const fingerprint = fingerprintMetrics(metrics);
  const run =
    typeof service.getVendorAiInsightRun === "function"
      ? await service.getVendorAiInsightRun(vendorId)
      : null;
  const hasAdvice = Boolean(run?.advice);
  const stale = Boolean(hasAdvice && run && run.fingerprint !== fingerprint);
  const generationsUsed = run?.generation_count ?? 0;
  return res.status(200).json({
    run: run?.advice ? toPublicRun(run) : null,
    stale,
    has_updates_since_run: stale,
    metrics,
    generations_used: generationsUsed,
    generations_limit: VENDOR_INSIGHT_DAILY_LIMIT,
    generations_left: Math.max(0, VENDOR_INSIGHT_DAILY_LIMIT - generationsUsed),
  });
}

export async function POST(
  req: AuthenticatedInsightsRequest,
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
  const vendorId = await resolveAuthenticatedVendorId(req);
  if (!vendorId) {
    return sendError(
      res,
      401,
      "unauthorized",
      "Потрібно увійти до кабінету майстра.",
    );
  }
  const parsed = consentSchema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(
      res,
      400,
      "validation",
      "Перевірте дані й повторіть запит.",
    );
  }
  const service = resolveService(req);

  const reserve = await service.reserveVendorAiInsightGeneration(vendorId);
  if (!reserve.ok) {
    return sendError(
      res,
      429,
      "ai_insight_limit",
      "Вичерпано денний ліміт генерацій порад. Спробуйте завтра.",
    );
  }

  const metrics = await buildVendorMetricsSnapshot(
    service as unknown as MarketplaceServiceType,
    vendorId,
  );
  const fingerprint = fingerprintMetrics(metrics);

  try {
    const instructions = buildVendorInsightsPrompt(metrics);
    let answeredBy: string = TOKENHARBOR_MODEL;
    const generatedAdvice = (await requestAssistant(
      {
        instructions,
        data: { metrics },
        schema: VENDOR_INSIGHTS_OUTPUT_SCHEMA,
      },
      {
        mode: "review",
        reasoning: "low",
        timeoutMs: 60_000,
        validate: validateVendorInsightsResponse,
        onModel: (model) => {
          answeredBy = model;
        },
      },
    )) as VendorInsightAdvice;
    const advice = ensureProfilePhotoWarningCard(generatedAdvice, metrics);

    const saved = await service.saveVendorAiInsightRun(
      vendorId,
      reserve.dayUtc,
      {
        metrics,
        fingerprint,
        advice,
        model: answeredBy,
      },
    );

    const generationsUsed = saved?.generation_count ?? reserve.generationCount;
    const publicRun = saved?.advice
      ? toPublicRun(saved)
      : {
          id: saved?.id ?? "",
          day_utc: dayString(saved?.day_utc ?? reserve.dayUtc),
          advice,
          updated_at: saved?.updated_at ?? new Date().toISOString(),
        };

    return res.status(200).json({
      run: publicRun,
      stale: false,
      has_updates_since_run: false,
      metrics,
      generations_used: generationsUsed,
      generations_limit: VENDOR_INSIGHT_DAILY_LIMIT,
      generations_left: Math.max(
        0,
        VENDOR_INSIGHT_DAILY_LIMIT - generationsUsed,
      ),
    });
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
    return sendError(res, 502, "ai_failed", "Не вдалося підготувати поради.");
  }
}
