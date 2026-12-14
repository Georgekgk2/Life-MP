export type CloudflareAiAccount = {
  slot: string;
  accountId: string;
  apiToken: string;
};

export type ImageGenerationConfig = {
  enabled: boolean;
  model: string;
  steps: number;
  globalDailyLimit: number;
  vendorDailyLimit: number;
  timeoutMs: number;
  accounts: CloudflareAiAccount[];
};

export type ImageModerationConfig = {
  enabled: boolean;
  apiKey: string | null;
  model: string;
  timeoutMs: number;
};

export const DEFAULT_FLUX_MODEL = "@cf/black-forest-labs/flux-1-schnell";
export const DEFAULT_IMAGE_MODERATION_MODEL = "omni-moderation-latest";
export const DEFAULT_VENDOR_DAILY_LIMIT = 30;
export const DEFAULT_VENDOR_LOW_REMAINING_THRESHOLD = 5;

export function nextUtcMidnightIso(now: Date = new Date()): string {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
  return next.toISOString();
}

export function secondsUntilUtcMidnight(now: Date = new Date()): number {
  return Math.max(
    1,
    Math.ceil((Date.parse(nextUtcMidnightIso(now)) - now.getTime()) / 1000),
  );
}

const FLUX_MODEL_PATTERN = /^@?[a-zA-Z0-9._/-]{3,120}$/;
const MAX_ACCOUNT_POOL_SIZE = 50;

function boundedInt(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const trimmed = value?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

function trimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseJsonAccounts(raw: string): CloudflareAiAccount[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const seenSlots = new Set<string>();
  const accounts: CloudflareAiAccount[] = [];
  parsed.forEach((entry, index) => {
    if (accounts.length >= MAX_ACCOUNT_POOL_SIZE) return;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
    const record = entry as Record<string, unknown>;
    const accountId =
      trimmedString(record["accountId"]) ?? trimmedString(record["id"]);
    const apiToken = trimmedString(record["apiToken"]);
    if (!accountId || !apiToken) return;
    const slot = trimmedString(record["slot"]) ?? `cf-${index + 1}`;
    if (seenSlots.has(slot)) return;
    seenSlots.add(slot);
    accounts.push({ slot, accountId, apiToken });
  });
  return accounts;
}

function parseNumberedAccounts(env: NodeJS.ProcessEnv): CloudflareAiAccount[] {
  const accounts: CloudflareAiAccount[] = [];
  for (let index = 1; index <= MAX_ACCOUNT_POOL_SIZE; index += 1) {
    const accountId = env[`CLOUDFLARE_AI_ACCOUNT_${index}_ID`]?.trim();
    const apiToken = env[`CLOUDFLARE_AI_ACCOUNT_${index}_TOKEN`]?.trim();
    if (accountId && apiToken) {
      accounts.push({ slot: `cf-${index}`, accountId, apiToken });
    }
  }
  return accounts;
}

function parseSingleAccount(env: NodeJS.ProcessEnv): CloudflareAiAccount[] {
  const accountId = env["CLOUDFLARE_ACCOUNT_ID"]?.trim();
  const apiToken = env["CLOUDFLARE_AI_TOKEN"]?.trim();
  if (!accountId || !apiToken) return [];
  return [{ slot: "cf-1", accountId, apiToken }];
}

function parseAccounts(env: NodeJS.ProcessEnv): CloudflareAiAccount[] {
  const rawJson = env["CLOUDFLARE_AI_ACCOUNTS"]?.trim();
  if (rawJson) {
    const accounts = parseJsonAccounts(rawJson);
    if (accounts.length > 0) return accounts;
  }

  const numbered = parseNumberedAccounts(env);
  if (numbered.length > 0) return numbered;

  return parseSingleAccount(env);
}

export function readImageGenerationConfig(
  env: NodeJS.ProcessEnv = process.env,
): ImageGenerationConfig {
  const model = env["IMAGE_GEN_MODEL"]?.trim();
  return {
    enabled: env["IMAGE_GENERATION_ENABLED"] === "true",
    model: model && FLUX_MODEL_PATTERN.test(model) ? model : DEFAULT_FLUX_MODEL,
    steps: boundedInt(env["IMAGE_GEN_STEPS"], 4, 1, 8),
    globalDailyLimit: boundedInt(env["IMAGE_GEN_DAILY_LIMIT"], 50, 1, 10_000),
    vendorDailyLimit: boundedInt(
      env["IMAGE_GEN_VENDOR_DAILY_LIMIT"],
      DEFAULT_VENDOR_DAILY_LIMIT,
      1,
      500,
    ),
    timeoutMs: boundedInt(env["IMAGE_GEN_TIMEOUT_MS"], 45_000, 5_000, 120_000),
    accounts: parseAccounts(env),
  };
}

export function imageGenerationEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const config = readImageGenerationConfig(env);
  return config.enabled && config.accounts.length > 0;
}

export function readImageModerationConfig(
  env: NodeJS.ProcessEnv = process.env,
): ImageModerationConfig {
  const apiKey = env["OPENAI_API_KEY"]?.trim() || null;
  return {
    apiKey,
    enabled: Boolean(apiKey) && env["IMAGE_MODERATION_ENABLED"] !== "false",
    model: DEFAULT_IMAGE_MODERATION_MODEL,
    timeoutMs: boundedInt(
      env["IMAGE_MODERATION_TIMEOUT_MS"],
      10_000,
      2_000,
      30_000,
    ),
  };
}
