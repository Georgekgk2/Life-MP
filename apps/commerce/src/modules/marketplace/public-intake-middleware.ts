import { isIP } from "node:net";
import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";

export type RateLimiterOptions = {
  method?: "GET" | "POST" | "PATCH" | "ANY";
  maxRequests: number;
  windowMs: number;
  globalMaxRequests?: number;
  maxTrackedKeys?: number;
  /**
   * Trust reverse-proxy forwarding headers (`X-Forwarded-For`).
   * Defaults to `false` (fail-closed) unless explicitly enabled via option or
   * `PUBLIC_INTAKE_TRUST_PROXY=true`. Even when enabled, the rightmost
   * non-private hop is selected so caller-prepended `X-Forwarded-For` values
   * cannot spoof rate-limit buckets.
   */
  trustProxy?: boolean;
  /** Overrides the default Ukrainian 429 message. */
  rejectionMessage?: string;
  message?: string;
  now?: () => number;
};

type WindowEntry = {
  count: number;
  resetAt: number;
};

function normalizeIp(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.toLowerCase().startsWith("::ffff:")) {
    return trimmed.slice(7);
  }
  return trimmed;
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (
    lower === "::1" ||
    lower === "localhost" ||
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe80:")
  ) {
    return true;
  }

  const ipv4Parts = ip.split(".");
  if (ipv4Parts.length !== 4) {
    return false;
  }
  const octets = ipv4Parts.map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }

  const [a, b] = octets;
  if (a === 127 || a === 10 || a === 0) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  return false;
}

export function extractClientIp(
  req: MedusaRequest,
  trustProxy: boolean,
): string {
  const socketIp = normalizeIp(req.socket?.remoteAddress);

  // Only inspect proxy forwarding headers when proxy trust is explicitly
  // enabled AND the direct TCP peer is a private/loopback reverse proxy
  // (e.g. Caddy). Direct public peers cannot spoof forwarding headers.
  if (trustProxy && socketIp && isPrivateOrLoopbackIp(socketIp)) {
    const cfConnectingIp = req.headers["cf-connecting-ip"];
    const rawCfIp =
      typeof cfConnectingIp === "string"
        ? normalizeIp(cfConnectingIp)
        : Array.isArray(cfConnectingIp)
          ? normalizeIp(cfConnectingIp[0])
          : null;
    if (rawCfIp && isIP(rawCfIp) !== 0 && !isPrivateOrLoopbackIp(rawCfIp)) {
      return rawCfIp;
    }

    const forwarded = req.headers["x-forwarded-for"];
    const rawHeader =
      typeof forwarded === "string"
        ? forwarded
        : Array.isArray(forwarded)
          ? forwarded.join(",")
          : "";

    if (rawHeader.trim().length > 0) {
      const hops = rawHeader
        .split(",")
        .map((part) => normalizeIp(part))
        .filter((part): part is string => Boolean(part));

      for (let i = hops.length - 1; i >= 0; i--) {
        const candidate = hops[i];
        if (candidate && !isPrivateOrLoopbackIp(candidate)) {
          return candidate;
        }
      }

      const rightmost = hops[hops.length - 1];
      if (rightmost) {
        return rightmost;
      }
    }
  }

  if (socketIp) {
    return socketIp;
  }

  const reqIp = normalizeIp(typeof req.ip === "string" ? req.ip : undefined);
  if (reqIp) {
    return reqIp;
  }

  return "unknown";
}

export function createPublicIntakeRateLimiter(options: RateLimiterOptions) {
  const maxRequests = Math.max(1, options.maxRequests);
  const windowMs = Math.max(1_000, options.windowMs);
  const globalMaxRequests = Math.max(
    maxRequests,
    options.globalMaxRequests ?? maxRequests * 6,
  );
  const maxTrackedKeys = Math.max(100, options.maxTrackedKeys ?? 5_000);
  const getNow = options.now ?? (() => Date.now());
  const buckets = new Map<string, WindowEntry>();
  let globalBucket: WindowEntry | null = null;

  function resolveTrustProxy(): boolean {
    if (typeof options.trustProxy === "boolean") {
      return options.trustProxy;
    }
    return process.env["PUBLIC_INTAKE_TRUST_PROXY"] === "true";
  }

  function pruneExpired(now: number) {
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) {
        buckets.delete(key);
      }
    }
    if (buckets.size >= maxTrackedKeys) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) {
        buckets.delete(oldestKey);
      }
    }
  }

  function rejectWith429(res: MedusaResponse, retryAfterSeconds: number) {
    res.setHeader("Retry-After", String(retryAfterSeconds));
    res.status(429).json({
      type: "rate_limit_exceeded",
      message:
        options.rejectionMessage ??
        options.message ??
        "Забагато спроб надсилання заявки. Будь ласка, спробуйте пізніше.",
    });
  }

  function middleware(
    req: MedusaRequest,
    res: MedusaResponse,
    next: MedusaNextFunction,
  ) {
    if (options.method !== "ANY" && req.method !== (options.method ?? "POST")) {
      return next();
    }

    const now = getNow();
    const clientIp = extractClientIp(req, resolveTrustProxy());
    const existing = buckets.get(clientIp);

    if (existing && existing.resetAt > now && existing.count >= maxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000),
      );
      return rejectWith429(res, retryAfterSeconds);
    }

    if (!globalBucket || globalBucket.resetAt <= now) {
      globalBucket = { count: 0, resetAt: now + windowMs };
    }
    if (globalBucket.count >= globalMaxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((globalBucket.resetAt - now) / 1000),
      );
      return rejectWith429(res, retryAfterSeconds);
    }

    if (!existing || existing.resetAt <= now) {
      if (buckets.size >= maxTrackedKeys) {
        pruneExpired(now);
      }
      buckets.set(clientIp, { count: 1, resetAt: now + windowMs });
    } else {
      existing.count += 1;
    }

    globalBucket.count += 1;
    return next();
  }

  function reset() {
    buckets.clear();
    globalBucket = null;
  }

  return { middleware, reset };
}

export const publicArtisanIntakeRateLimiter = createPublicIntakeRateLimiter({
  maxRequests: 50,
  globalMaxRequests: 100,
  windowMs: 15 * 60 * 1000,
});

export const profileUpdateRateLimiter = createPublicIntakeRateLimiter({
  method: "PATCH",
  maxRequests: 30,
  globalMaxRequests: 300,
  windowMs: 60_000,
  rejectionMessage: "Забагато оновлень профілю. Спробуйте за хвилину.",
});

/** Buyer thread tokens are bearer secrets; limit guessing and posting by IP. */
export const inquiryChatRateLimiter = createPublicIntakeRateLimiter({
  method: "POST",
  maxRequests: 20,
  globalMaxRequests: 600,
  windowMs: 15 * 60 * 1000,
  rejectionMessage: "Забагато запитів. Будь ласка, спробуйте пізніше.",
});

/** Separate budget for 15-second buyer thread polling so reading is never throttled by POST caps. */
export const inquiryChatReadRateLimiter = createPublicIntakeRateLimiter({
  method: "GET",
  maxRequests: 180,
  globalMaxRequests: 3600,
  windowMs: 15 * 60 * 1000,
  rejectionMessage: "Забагато запитів. Будь ласка, спробуйте пізніше.",
});

/** Each accepted inquiry sends real emails, so the limits are tight. */
export const showcaseInquiryRateLimiter = createPublicIntakeRateLimiter({
  maxRequests: 5,
  globalMaxRequests: 60,
  windowMs: 15 * 60 * 1000,
  rejectionMessage: "Забагато запитів. Будь ласка, спробуйте пізніше.",
});

/** Public AI assistant: anonymous POSTs, so per-IP and global budgets stay tight. */
export const publicAssistantRateLimiter = createPublicIntakeRateLimiter({
  method: "POST",
  maxRequests: 10,
  globalMaxRequests: 300,
  windowMs: 10 * 60 * 1000,
  rejectionMessage:
    "Забагато запитів до помічника. Спробуйте через кілька хвилин.",
});

export const vendorMarketplaceRegistrationRateLimitOptions = {
  maxRequests: 15,
  globalMaxRequests: 200,
  windowMs: 15 * 60 * 1000,
} as const;
export const vendorAuthRegistrationRateLimitOptions = {
  maxRequests: 15,
  globalMaxRequests: 300,
  windowMs: 15 * 60 * 1000,
} as const;
export const vendorAuthLoginRateLimitOptions = {
  maxRequests: 30,
  globalMaxRequests: 600,
  windowMs: 15 * 60 * 1000,
} as const;

export const vendorMarketplaceRegistrationRateLimiter =
  createPublicIntakeRateLimiter(vendorMarketplaceRegistrationRateLimitOptions);
export const vendorAuthRegistrationRateLimiter = createPublicIntakeRateLimiter(
  vendorAuthRegistrationRateLimitOptions,
);
export const vendorAuthLoginRateLimiter = createPublicIntakeRateLimiter(
  vendorAuthLoginRateLimitOptions,
);

function parseAllowedOrigins(rawCors: string | undefined): Set<string> {
  if (!rawCors) {
    return new Set();
  }
  return new Set(
    rawCors
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

export function applyPublicIntakeCors(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const origin = req.headers["origin"];
  const allowedOrigins = parseAllowedOrigins(process.env["STORE_CORS"]);

  if (typeof origin === "string" && allowedOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  return next();
}
