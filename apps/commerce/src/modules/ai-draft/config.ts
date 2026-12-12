const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_GEMINI_FALLBACK_MODEL = "gemini-flash-latest";
const DEFAULT_GEMINI_MODERATION_MODEL = "gemini-4-hydrogen";
const MODEL_PATTERN = /^[a-zA-Z0-9._-]{3,64}$/;

export type GeminiConfig = {
  apiKey: string;
  model: string;
  timeoutMs?: number;
};

export function readGeminiConfig(
  env: NodeJS.ProcessEnv = process.env,
): GeminiConfig | null {
  const apiKey = env["GEMINI_API_KEY"]?.trim();
  if (!apiKey) return null;

  const model = env["GEMINI_MODEL"]?.trim();
  return {
    apiKey,
    model: model && MODEL_PATTERN.test(model) ? model : DEFAULT_GEMINI_MODEL,
  };
}

export function readGeminiFallbackConfig(
  primary: GeminiConfig | null = null,
  env: NodeJS.ProcessEnv = process.env,
): GeminiConfig | null {
  // A fallback credential may be the only configured Gemini key. In that
  // case, use the primary variable as the available credential as well.
  const apiKey =
    env["GEMINI_FALLBACK_API_KEY"]?.trim() ||
    (!primary ? env["GEMINI_API_KEY"]?.trim() : undefined);
  if (!apiKey || apiKey === primary?.apiKey) return null;
  const fallbackModel = env["GEMINI_FALLBACK_MODEL"]?.trim();
  return {
    apiKey,
    model:
      fallbackModel && MODEL_PATTERN.test(fallbackModel)
        ? fallbackModel
        : (primary?.model ?? DEFAULT_GEMINI_FALLBACK_MODEL),
    timeoutMs: primary?.timeoutMs,
  };
}

export function isGeminiDraftEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    readGeminiConfig(env) !== null ||
    readGeminiFallbackConfig(null, env) !== null
  );
}

/**
 * Moderation compliance checks use a separate, stronger model than draft
 * generation. Falls back to the default when the override is missing/invalid.
 */
export function readGeminiModerationModel(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const model = env["GEMINI_MODERATION_MODEL"]?.trim();
  return model && MODEL_PATTERN.test(model)
    ? model
    : DEFAULT_GEMINI_MODERATION_MODEL;
}
