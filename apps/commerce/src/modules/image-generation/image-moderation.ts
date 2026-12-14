import {
  readImageModerationConfig,
  type ImageModerationConfig,
} from "./config.js";

export type ImageModerationStatus = "ok" | "flagged" | "hard" | "unavailable";

export type ImageModerationCategoryScore = {
  category: string;
  score: number;
  flagged: boolean;
};

export type ImageModerationResult = {
  status: ImageModerationStatus;
  model: string | null;
  categories: ImageModerationCategoryScore[];
  advisoryMessage: string | null;
  moderatedAt: string;
};

/** Image-supported categories in OpenAI `omni-moderation-latest`. */
export const IMAGE_MODERATION_CATEGORIES = [
  "sexual",
  "self-harm",
  "self-harm/intent",
  "self-harm/instructions",
  "violence",
  "violence/graphic",
] as const;

/**
 * Categories that hold auto-approve for manual review at the hard
 * threshold. `sexual` is deliberately never hard: legitimate massage,
 * spa and bath services must not be blocked by this advisory check.
 */
export const HARD_CATEGORIES = [
  "violence/graphic",
  "self-harm/instructions",
  "self-harm/intent",
] as const;

export const HARD_MODERATION_THRESHOLD = 0.85;
export const FLAGGED_MODERATION_THRESHOLD = 0.5;

const ADVISORY_MESSAGE =
  "ШІ-перевірка помітила елементи на фото, які можуть потребувати уваги модератора. Фото збережено — ви можете залишити його або замінити.";

function unavailableResult(
  model: string | null,
  moderatedAt: string,
): ImageModerationResult {
  return {
    status: "unavailable",
    model,
    categories: [],
    advisoryMessage: null,
    moderatedAt,
  };
}

function numericScores(value: unknown): Record<string, number> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const scores: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "number" && Number.isFinite(entry)) {
      scores[key] = entry;
    }
  }
  return scores;
}

function booleanFlags(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const flags: Record<string, boolean> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "boolean") flags[key] = entry;
  }
  return flags;
}

function clampScore(score: number): number {
  return Math.min(1, Math.max(0, score));
}

export async function moderateListingImage(
  imageBuffer: Buffer,
  mimeType: string,
  deps: {
    config?: ImageModerationConfig;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<ImageModerationResult> {
  const moderatedAt = new Date().toISOString();
  const config = deps.config ?? readImageModerationConfig();
  const fetchImpl = deps.fetchImpl ?? fetch;

  if (!config.enabled || !config.apiKey) {
    return unavailableResult(null, moderatedAt);
  }

  try {
    const response = await fetchImpl("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        input: [
          {
            type: "image_url",
            image_url: {
              url: `data:${mimeType};base64,${imageBuffer.toString("base64")}`,
            },
          },
        ],
      }),
      signal: AbortSignal.timeout(config.timeoutMs),
    });

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return unavailableResult(config.model, moderatedAt);
    }

    const payload = (await response.json()) as unknown;
    if (!payload || typeof payload !== "object") {
      return unavailableResult(config.model, moderatedAt);
    }
    const results = (payload as { results?: unknown }).results;
    if (!Array.isArray(results) || results.length === 0) {
      return unavailableResult(config.model, moderatedAt);
    }
    const first = results[0] as unknown;
    if (!first || typeof first !== "object" || Array.isArray(first)) {
      return unavailableResult(config.model, moderatedAt);
    }
    const record = first as Record<string, unknown>;
    const scores =
      numericScores(record["category_scores"]) ??
      numericScores(record["categories"]);
    if (!scores) return unavailableResult(config.model, moderatedAt);

    const categoryFlags = booleanFlags(record["categories"]);
    const topFlagged = record["flagged"] === true;

    const categories: ImageModerationCategoryScore[] = [];
    for (const category of IMAGE_MODERATION_CATEGORIES) {
      const rawScore = scores[category];
      if (rawScore === undefined) continue;
      const score = clampScore(rawScore);
      categories.push({
        category,
        score,
        flagged:
          categoryFlags[category] ?? score >= FLAGGED_MODERATION_THRESHOLD,
      });
    }

    const isHard = categories.some(
      (entry) =>
        (HARD_CATEGORIES as readonly string[]).includes(entry.category) &&
        entry.score >= HARD_MODERATION_THRESHOLD,
    );
    const isFlagged =
      topFlagged ||
      categories.some(
        (entry) => entry.score >= FLAGGED_MODERATION_THRESHOLD || entry.flagged,
      );

    const status: ImageModerationStatus = isHard
      ? "hard"
      : isFlagged
        ? "flagged"
        : "ok";

    return {
      status,
      model: config.model,
      categories,
      advisoryMessage:
        status === "flagged" || status === "hard" ? ADVISORY_MESSAGE : null,
      moderatedAt,
    };
  } catch {
    // Fail-open: moderation is advisory only and must never break uploads.
    return unavailableResult(config.model, moderatedAt);
  }
}
