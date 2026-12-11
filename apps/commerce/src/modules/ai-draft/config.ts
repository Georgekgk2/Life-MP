const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const MODEL_PATTERN = /^[a-zA-Z0-9._-]{3,64}$/;

export type GeminiConfig = { apiKey: string; model: string };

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

export function isGeminiDraftEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return readGeminiConfig(env) !== null;
}
