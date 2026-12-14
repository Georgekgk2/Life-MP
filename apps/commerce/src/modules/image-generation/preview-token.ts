import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type PreviewTokenPayload = {
  sha256: string;
  vendorId: string;
  listingId: string;
  model: string;
  exp: number;
};

const DEFAULT_TTL_MS = 15 * 60 * 1000;
const MIN_SECRET_CHARS = 16;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export function resolvePreviewTokenSecret(
  env: NodeJS.ProcessEnv = process.env,
  explicitSecret?: string,
): string {
  const candidate =
    explicitSecret?.trim() ||
    env["IMAGE_GEN_PREVIEW_SECRET"]?.trim() ||
    env["MEDUSA_SECRET_KEY"]?.trim() ||
    env["JWT_SECRET"]?.trim() ||
    "";

  if (candidate.length >= MIN_SECRET_CHARS) return candidate;

  const isProduction =
    env["NODE_ENV"] === "production" ||
    process.env["NODE_ENV"] === "production";
  if (isProduction && candidate.length > 0) {
    throw new Error(
      "IMAGE_GEN_PREVIEW_SECRET (or MEDUSA_SECRET_KEY / JWT_SECRET) must be at least 16 characters in production.",
    );
  }
  if (candidate.length > 0) return candidate;
  throw new Error(
    "IMAGE_GEN_PREVIEW_SECRET (or MEDUSA_SECRET_KEY / JWT_SECRET) is not configured; set a secret of at least 16 characters to sign image preview tokens.",
  );
}

function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function signPayloadPart(payloadPart: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(payloadPart, "utf8")
    .digest("base64url");
}

export function signPreviewToken(
  payload: Omit<PreviewTokenPayload, "exp"> & {
    ttlMs?: number;
    nowMs?: number;
  },
  secret: string,
): { token: string; expiresAt: string } {
  const nowMs = payload.nowMs ?? Date.now();
  const ttlMs = payload.ttlMs ?? DEFAULT_TTL_MS;
  const fullPayload: PreviewTokenPayload = {
    sha256: payload.sha256,
    vendorId: payload.vendorId,
    listingId: payload.listingId,
    model: payload.model,
    exp: nowMs + ttlMs,
  };
  const payloadPart = Buffer.from(JSON.stringify(fullPayload), "utf8").toString(
    "base64url",
  );
  const token = `${payloadPart}.${signPayloadPart(payloadPart, secret)}`;
  return { token, expiresAt: new Date(fullPayload.exp).toISOString() };
}

function parsePayload(payloadPart: string): PreviewTokenPayload | null {
  try {
    const decoded = Buffer.from(payloadPart, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const sha256 = record["sha256"];
    const vendorId = record["vendorId"];
    const listingId = record["listingId"];
    const model = record["model"];
    const exp = record["exp"];
    if (
      typeof sha256 !== "string" ||
      sha256.length === 0 ||
      typeof vendorId !== "string" ||
      vendorId.length === 0 ||
      typeof listingId !== "string" ||
      listingId.length === 0 ||
      typeof model !== "string" ||
      model.length === 0 ||
      typeof exp !== "number" ||
      !Number.isFinite(exp)
    ) {
      return null;
    }
    return { sha256, vendorId, listingId, model, exp };
  } catch {
    return null;
  }
}

function safeEqual(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifyPreviewToken(
  token: string,
  expected: { imageBuffer: Buffer; vendorId: string; listingId: string },
  secret: string,
  nowMs: number = Date.now(),
):
  | { ok: true; payload: PreviewTokenPayload }
  | {
      ok: false;
      reason: "malformed" | "invalid_signature" | "expired" | "mismatch";
    } {
  if (typeof token !== "string" || token.length === 0) {
    return { ok: false, reason: "malformed" };
  }
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, reason: "malformed" };
  const [payloadPart, signaturePart] = parts as [string, string];
  if (
    !BASE64URL_PATTERN.test(payloadPart) ||
    !BASE64URL_PATTERN.test(signaturePart)
  ) {
    return { ok: false, reason: "malformed" };
  }

  const payload = parsePayload(payloadPart);
  if (!payload) return { ok: false, reason: "malformed" };

  const expectedSignature = signPayloadPart(payloadPart, secret);
  const providedSignature = Buffer.from(signaturePart, "base64url");
  const expectedSignatureBuffer = Buffer.from(expectedSignature, "base64url");
  if (!safeEqual(providedSignature, expectedSignatureBuffer)) {
    return { ok: false, reason: "invalid_signature" };
  }

  if (!(payload.exp > nowMs)) return { ok: false, reason: "expired" };

  const expectedSha256 = sha256Hex(expected.imageBuffer);
  const shaMatches = safeEqual(
    Buffer.from(payload.sha256.toLowerCase(), "utf8"),
    Buffer.from(expectedSha256, "utf8"),
  );
  if (
    !shaMatches ||
    payload.vendorId !== expected.vendorId ||
    payload.listingId !== expected.listingId
  ) {
    return { ok: false, reason: "mismatch" };
  }

  return { ok: true, payload };
}
