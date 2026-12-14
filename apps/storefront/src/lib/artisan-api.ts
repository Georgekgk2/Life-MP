import { z } from "zod";
import {
  artisanAiInsightsResponseSchema,
  artisanGeneratedImagePreviewSchema,
  artisanListingExtrasSchema,
  artisanListingMediaSchema,
  artisanMediaUploadSchema,
  artisanServiceFormatSchema,
  normalizeArtisanListingDetails,
  type ArtisanAiInsightsResponse,
  type ArtisanGeneratedImagePreview,
  type ArtisanListingDecision,
  type ArtisanListingDetails,
  type ArtisanListingInput,
  type ArtisanListingMedia,
  type ArtisanListingState,
  type ArtisanListingType,
  type ArtisanLoginInput,
  type ArtisanMediaUpload,
  type ArtisanProfileUpdateInput,
  type ArtisanRegisterInput,
} from "@/schema/artisan-cabinet";
import type { ArtisanListingDraft } from "@/lib/artisan-draft-storage";

const REQUEST_TIMEOUT_MS = 10_000;
// A photo of several megabytes needs time on a slow mobile connection.
const UPLOAD_TIMEOUT_MS = 120_000;
// The BFF waits up to 60s for FLUX generation; allow headroom on top.
const IMAGE_GENERATION_TIMEOUT_MS = 70_000;
// The BFF waits up to 30s for attach; allow headroom on slow connections.
const IMAGE_ATTACH_TIMEOUT_MS = 60_000;
// The insights BFF waits up to 30s upstream; allow headroom on top.
const AI_INSIGHTS_TIMEOUT_MS = 35_000;
// The insights BFF waits up to 120s for generation; allow headroom on top.
const AI_INSIGHTS_GENERATION_TIMEOUT_MS = 125_000;
const ARTISAN_API_BASE = "/artisan/api";

export type ArtisanApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "invalid_invite_code"
  | "conflict"
  | "validation"
  | "rate_limited"
  | "not_found"
  | "payload_too_large"
  | "unsupported_media_type"
  | "media_unavailable"
  | "invalid_token"
  | "network"
  | "server";

export class ArtisanApiError extends Error {
  readonly status: number;
  readonly code: ArtisanApiErrorCode;
  readonly resetAt?: string;
  readonly retryAfterSeconds?: number;
  readonly vendorDailyLimit?: number;

  constructor(
    status: number,
    code: ArtisanApiErrorCode,
    message: string,
    meta?: {
      resetAt?: string;
      retryAfterSeconds?: number;
      vendorDailyLimit?: number;
    },
  ) {
    super(message);
    this.name = "ArtisanApiError";
    this.status = status;
    this.code = code;
    if (meta?.resetAt !== undefined) {
      this.resetAt = meta.resetAt;
    }
    if (meta?.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = meta.retryAfterSeconds;
    }
    if (meta?.vendorDailyLimit !== undefined) {
      this.vendorDailyLimit = meta.vendorDailyLimit;
    }
  }
}

export const IMAGE_GENERATION_LOW_REMAINING_THRESHOLD = 5;
export const IMAGE_GENERATION_DEFAULT_VENDOR_DAILY_LIMIT = 30;

export function formatQuotaResetRemaining(
  input: { resetAt?: string | null; retryAfterSeconds?: number | null },
  nowMs = Date.now(),
): string | null {
  let remainingSeconds: number | null = null;
  const resetMs = input.resetAt ? Date.parse(input.resetAt) : Number.NaN;
  if (Number.isFinite(resetMs)) {
    remainingSeconds = Math.ceil((resetMs - nowMs) / 1000);
  } else if (
    typeof input.retryAfterSeconds === "number" &&
    Number.isFinite(input.retryAfterSeconds)
  ) {
    remainingSeconds = input.retryAfterSeconds;
  }
  if (
    remainingSeconds === null ||
    !Number.isFinite(remainingSeconds) ||
    remainingSeconds <= 0
  ) {
    return null;
  }
  if (remainingSeconds < 60) {
    return "менше 1 хв";
  }
  const totalMinutes = Math.ceil(remainingSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) {
    return `${hours} год ${minutes} хв`;
  }
  if (hours > 0) {
    return `${hours} год`;
  }
  return `${minutes} хв`;
}

export function formatKyivResetTime(resetAtIso?: string | null): string | null {
  if (!resetAtIso) return null;
  const resetMs = Date.parse(resetAtIso);
  if (!Number.isFinite(resetMs)) return null;
  return new Intl.DateTimeFormat("uk-UA", {
    timeZone: "Europe/Kyiv",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(resetMs));
}

export function formatGenerationCountUk(count: number): string {
  const normalized = Number.isFinite(count) ? Math.trunc(count) : 0;
  const abs = Math.abs(normalized);
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) {
    return `${normalized} генерація`;
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${normalized} генерації`;
  }
  return `${normalized} генерацій`;
}

export function formatImageQuotaExhaustedMessage(
  input?: {
    resetAt?: string | null;
    retryAfterSeconds?: number | null;
    limit?: number | null;
  },
  nowMs = Date.now(),
): string {
  const remaining = formatQuotaResetRemaining(
    {
      ...(input?.resetAt ? { resetAt: input.resetAt } : {}),
      ...(input?.retryAfterSeconds
        ? { retryAfterSeconds: input.retryAfterSeconds }
        : {}),
    },
    nowMs,
  );
  if (!remaining) {
    return "Денний ліміт генерації фото вичерпано. Спробуйте завтра або завантажте власне фото.";
  }
  const limit = input?.limit;
  const limitPart = limit ? ` (${limit} із ${limit})` : "";
  const kyivTime = formatKyivResetTime(input?.resetAt);
  const kyivPart = kyivTime ? ` (о ${kyivTime} за київським часом)` : "";
  return `Денний ліміт генерації фото вичерпано${limitPart}. Ліміт оновиться через ${remaining}${kyivPart}. Поки що ви можете завантажити власне фото.`;
}

export type VendorRecord = {
  id: string;
  handle: string;
  name: string;
  status: string;
};

export type VendorProfileRecord = {
  public_contacts?: import("@life/types").PublicContacts;
  id: string;
  display_name: string;
  summary: string | null;
  location: string | null;
  photo?: { id: string; width: number | null; height: number | null } | null;
};

export type VendorMembershipRecord = {
  id: string;
  role: string;
  active: boolean;
};

export type ArtisanProfileResponse = {
  vendor: VendorRecord;
  profile: VendorProfileRecord;
  membership: VendorMembershipRecord;
};

export type VendorListing = {
  id: string;
  vendor_id: string;
  title: string;
  description: string;
  listing_type: ArtisanListingType;
  category_slug: string | null;
  price_uah: number | null;
  duration: string | null;
  state: ArtisanListingState;
  visibility?: string;
  synthetic?: boolean;
  submitted_at?: string | null;
  published_at?: string | null;
  updated_at?: string;
  inquiry_count?: number;
  published_version?: PublishedListingVersion | null;
  media: ArtisanListingMedia[];
  latest_decision: ArtisanListingDecision | null;
} & ArtisanListingDetails;

export type PublishedListingVersion = {
  title: string;
  description: string;
  listing_type: ArtisanListingType;
  category_slug: string | null;
  price_uah: number | null;
  duration: string | null;
  service_format?: ArtisanListingDetails["service_format"];
  service_formats?: ArtisanListingDetails["service_formats"];
  service_participation?: ArtisanListingDetails["service_participation"];
  min_participants?: number | null;
  max_participants?: number | null;
  price_unit?: ArtisanListingDetails["price_unit"];
  price_variants?: ArtisanListingDetails["price_variants"];
  media: ArtisanListingMedia[];
};

type OptionalListingFields =
  "media" | "latest_decision" | keyof ArtisanListingDetails;
type VendorListingResponse = Omit<VendorListing, OptionalListingFields> &
  Partial<Pick<VendorListing, "media" | "latest_decision">> & {
    [Field in keyof ArtisanListingDetails]?:
      ArtisanListingDetails[Field] | null;
  };

export type ArtisanListingsResponse = {
  listings: VendorListing[];
  mediaUpload: ArtisanMediaUpload;
  ai_draft?: { enabled: boolean; assistant_enabled?: boolean };
};

export type ArtisanAssistantMessage = {
  role: "user" | "assistant";
  text: string;
};

export type ArtisanAssistantSuggestion = {
  field: string;
  value: string;
  reason: string;
};

const artisanAssistantResponseSchema = z.strictObject({
  reply: z.string().max(1500),
  suggestions: z
    .array(
      z.strictObject({
        field: z.string().max(80),
        value: z.string().max(5000),
        reason: z.string().max(300),
      }),
    )
    .max(12),
});

const artisanAiDraftSchema = z.strictObject({
  title: z.string().min(1).max(160),
  description: z.string().min(1).max(2000),
  listing_type: z.enum(["product", "service"]),
  category_slug: z.string().nullable(),
  price_uah: z.number().int().min(1).max(100_000).nullable(),
  service_format: artisanServiceFormatSchema.nullable(),
  compliance_warnings: z.array(z.string()),
});

export type ArtisanAiDraftResult = z.infer<typeof artisanAiDraftSchema>;

export function getArtisanApiBase(): string {
  return ARTISAN_API_BASE;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      credentials: "include",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ArtisanApiError(
      0,
      "network",
      "Не вдалося з’єднатися із сервером. Перевірте інтернет-з’єднання та спробуйте ще раз.",
    );
  }
}

async function safeJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function mapMediaError(status: number): ArtisanApiError | null {
  switch (status) {
    case 400:
    case 422:
      return new ArtisanApiError(
        status,
        "validation",
        "Не вдалося прочитати зображення. Можливо, файл пошкоджений — оберіть інше фото.",
      );
    case 404:
      return new ArtisanApiError(
        status,
        "not_found",
        "Позицію або фото не знайдено. Оновіть сторінку та спробуйте ще раз.",
      );
    case 409:
      return new ArtisanApiError(
        status,
        "conflict",
        "Фото не змінено: до позиції можна додати не більше 5 фото й лише до надсилання на модерацію. Оновіть сторінку, щоб побачити актуальний стан.",
      );
    case 413:
      return new ArtisanApiError(
        status,
        "payload_too_large",
        "Фото завелике. Оберіть зображення до 8 МБ і до 40 мегапікселів.",
      );
    case 415:
      return new ArtisanApiError(
        status,
        "unsupported_media_type",
        "Цей формат не підтримується. Оберіть фото у форматі JPEG, PNG або WebP.",
      );
    case 503:
      return new ArtisanApiError(
        status,
        "media_unavailable",
        "Сховище фото тимчасово недоступне. Ваша позиція збережена — поверніться до фото трохи згодом.",
      );
    default:
      return null;
  }
}

async function mapResponseToError(
  response: Response,
  context:
    | "register"
    | "login"
    | "session"
    | "cabinet"
    | "media"
    | "password-reset"
    | "image-generation"
    | "image-attach",
): Promise<ArtisanApiError> {
  const status = response.status;
  const body = await safeJson<{
    code?: unknown;
    reset_at?: unknown;
    retry_after_seconds?: unknown;
    vendor_daily_limit?: unknown;
  }>(response);
  const serverCode = typeof body?.code === "string" ? body.code : undefined;

  if (context === "image-generation") {
    switch (status) {
      case 401:
        return new ArtisanApiError(
          401,
          "unauthorized",
          "Сесія завершилася або ви ще не увійшли в кабінет майстра.",
        );
      case 403:
        return new ArtisanApiError(
          403,
          "forbidden",
          "У вас немає доступу до кабінету майстра. Увійдіть під обліковим записом майстерні.",
        );
      case 404:
        return new ArtisanApiError(
          404,
          "not_found",
          "Позицію не знайдено. Оновіть сторінку та спробуйте ще раз.",
        );
      case 409:
        return new ArtisanApiError(
          status,
          "conflict",
          "Не вдалося згенерувати фото: стан позиції змінився. Оновіть сторінку та спробуйте ще раз.",
        );
      case 400:
      case 422:
        return new ArtisanApiError(
          status,
          "validation",
          "Не вдалося згенерувати фото. Перевірте згоду та нотатку й спробуйте ще раз.",
        );
      case 429: {
        const resetAt =
          typeof body?.reset_at === "string" &&
          body.reset_at &&
          Number.isFinite(Date.parse(body.reset_at))
            ? body.reset_at
            : undefined;
        let retryAfterSeconds: number | undefined;
        if (
          typeof body?.retry_after_seconds === "number" &&
          Number.isInteger(body.retry_after_seconds) &&
          body.retry_after_seconds >= 1 &&
          body.retry_after_seconds <= 86_400
        ) {
          retryAfterSeconds = body.retry_after_seconds;
        }
        if (retryAfterSeconds === undefined) {
          const retryAfterHeader = response.headers.get("retry-after");
          if (retryAfterHeader && /^\d+$/.test(retryAfterHeader)) {
            retryAfterSeconds = Math.min(
              86_400,
              Math.max(1, Number.parseInt(retryAfterHeader, 10)),
            );
          }
        }
        const vendorDailyLimit =
          typeof body?.vendor_daily_limit === "number" &&
          Number.isInteger(body.vendor_daily_limit) &&
          body.vendor_daily_limit >= 1 &&
          body.vendor_daily_limit <= 500
            ? body.vendor_daily_limit
            : undefined;
        return new ArtisanApiError(
          429,
          "rate_limited",
          formatImageQuotaExhaustedMessage({
            ...(resetAt ? { resetAt } : {}),
            ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
            ...(vendorDailyLimit ? { limit: vendorDailyLimit } : {}),
          }),
          {
            ...(resetAt ? { resetAt } : {}),
            ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
            ...(vendorDailyLimit ? { vendorDailyLimit } : {}),
          },
        );
      }
      case 503:
        return new ArtisanApiError(
          503,
          "media_unavailable",
          "Генерація фото тимчасово недоступна. Спробуйте трохи згодом або завантажте власне фото.",
        );
      case 504:
        return new ArtisanApiError(
          504,
          "server",
          "Генерація фото зайняла забагато часу. Спробуйте ще раз або завантажте власне фото.",
        );
      default:
        break;
    }
  }

  if (context === "image-attach") {
    switch (status) {
      case 401:
        return new ArtisanApiError(
          401,
          "unauthorized",
          "Сесія завершилася або ви ще не увійшли в кабінет майстра.",
        );
      case 403:
        return new ArtisanApiError(
          403,
          "forbidden",
          "У вас немає доступу до кабінету майстра. Увійдіть під обліковим записом майстерні.",
        );
      case 404:
        return new ArtisanApiError(
          404,
          "not_found",
          "Позицію не знайдено. Оновіть сторінку та спробуйте ще раз.",
        );
      case 400:
      case 409:
      case 422:
        return new ArtisanApiError(
          status,
          "invalid_token",
          "Термін дії попереднього перегляду минув. Згенеруйте фото ще раз.",
        );
      case 413:
        return new ArtisanApiError(
          413,
          "payload_too_large",
          "Згенероване фото завелике. Спробуйте згенерувати фото ще раз.",
        );
      case 429:
        return new ArtisanApiError(
          429,
          "rate_limited",
          "Забагато спроб. Будь ласка, зачекайте кілька хвилин і спробуйте знову.",
        );
      case 503:
        return new ArtisanApiError(
          503,
          "media_unavailable",
          "Не вдалося зберегти згенероване фото: сховище тимчасово недоступне. Спробуйте трохи згодом.",
        );
      case 504:
        return new ArtisanApiError(
          504,
          "server",
          "Збереження згенерованого фото зайняло забагато часу. Спробуйте ще раз.",
        );
      default:
        break;
    }
  }

  if (status === 429) {
    return new ArtisanApiError(
      429,
      "rate_limited",
      "Забагато спроб. Будь ласка, зачекайте кілька хвилин і спробуйте знову.",
    );
  }

  if (context === "register") {
    if (status === 403 || serverCode === "invalid_invite_code") {
      return new ArtisanApiError(
        403,
        "invalid_invite_code",
        "Неправильний код запрошення. Якщо у вас ще немає коду — подайте заявку на сторінці «Стати майстром».",
      );
    }

    if (serverCode === "email_exists" || status === 401) {
      return new ArtisanApiError(
        status,
        "conflict",
        "Обліковий запис із цією електронною поштою вже існує. Спробуйте увійти в кабінет.",
      );
    }

    if (status === 409 || status === 422) {
      return new ArtisanApiError(
        status,
        "conflict",
        "Така коротка адреса майстерні або профіль уже зайняті. Оберіть іншу адресу та спробуйте ще раз.",
      );
    }
  }

  if (context === "login") {
    if (serverCode === "inactive_membership") {
      return new ArtisanApiError(
        403,
        "forbidden",
        "Обліковий запис майстра наразі не активний. Зверніться до команди підтримки.",
      );
    }

    if (status === 401 || status === 403) {
      return new ArtisanApiError(
        status,
        "unauthorized",
        "Неправильна електронна пошта або пароль. Перевірте дані та спробуйте ще раз.",
      );
    }
  }

  if (context === "media") {
    const mediaError = mapMediaError(status);
    if (mediaError) return mediaError;
  }

  if (context === "password-reset" && status === 401) {
    return new ArtisanApiError(
      401,
      "invalid_token",
      "Посилання для зміни пароля недійсне або застаріло.",
    );
  }

  if (status === 401) {
    return new ArtisanApiError(
      401,
      "unauthorized",
      "Сесія завершилася або ви ще не увійшли в кабінет майстра.",
    );
  }

  if (status === 403) {
    return new ArtisanApiError(
      403,
      "forbidden",
      "У вас немає доступу до кабінету майстра. Увійдіть під обліковим записом майстерні.",
    );
  }

  if (status === 400 || status === 422) {
    return new ArtisanApiError(
      status,
      "validation",
      "Перевірте правильність заповнення полів та спробуйте ще раз.",
    );
  }

  return new ArtisanApiError(
    status,
    "server",
    "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
  );
}

export type RegisterArtisanOptions = {
  usePendingRegistration?: boolean | undefined;
};

export async function registerArtisan(
  input: ArtisanRegisterInput,
  options?: RegisterArtisanOptions,
): Promise<ArtisanProfileResponse> {
  const apiBase = getArtisanApiBase();

  const registerPayload: Record<string, unknown> = {
    email: input.email,
    password: input.password,
    workshop_name: input.workshopName,
    display_name: input.displayName,
    invite_code: input.inviteCode,
    accepted_terms: true,
    accepted_privacy_policy: true,
  };
  if (input.handle) {
    registerPayload["handle"] = input.handle;
  }
  if (input.location) {
    registerPayload["location"] = input.location;
  }
  if (input.summary) {
    registerPayload["summary"] = input.summary;
  }
  if (options?.usePendingRegistration) {
    registerPayload["use_pending_registration"] = true;
  }

  const res = await fetchWithTimeout(`${apiBase}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(registerPayload),
  });

  if (!res.ok) {
    throw await mapResponseToError(res, "register");
  }

  const created = await safeJson<ArtisanProfileResponse>(res);
  if (!created?.vendor || !created?.profile || !created?.membership) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return created;
}

export async function loginArtisan(
  input: ArtisanLoginInput,
): Promise<ArtisanProfileResponse> {
  const apiBase = getArtisanApiBase();

  const res = await fetchWithTimeout(`${apiBase}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: input.email,
      password: input.password,
    }),
  });

  if (!res.ok) {
    throw await mapResponseToError(res, "login");
  }

  const profile = await safeJson<ArtisanProfileResponse>(res);
  if (!profile?.vendor || !profile?.profile || !profile?.membership) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  if (!profile.membership.active) {
    throw new ArtisanApiError(
      403,
      "forbidden",
      "Обліковий запис майстра наразі не активний. Зверніться до команди підтримки.",
    );
  }

  return profile;
}

export async function logoutArtisan(): Promise<void> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(`${apiBase}/logout`, {
    method: "POST",
  });

  if (!res.ok && res.status !== 401) {
    throw await mapResponseToError(res, "session");
  }
}

export async function getArtisanProfile(): Promise<ArtisanProfileResponse> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(`${apiBase}/profile`, {
    method: "GET",
  });

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }

  const data = await safeJson<ArtisanProfileResponse>(res);
  if (!data?.vendor || !data?.profile || !data?.membership) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return data;
}

export async function updateArtisanProfile(
  input: ArtisanProfileUpdateInput,
): Promise<ArtisanProfileResponse> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(`${apiBase}/profile`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      display_name: input.displayName,
      location: input.location ?? null,
      summary: input.summary ?? null,
      public_contacts: input.publicContacts,
    }),
  });

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }

  const data = await safeJson<ArtisanProfileResponse>(res);
  if (!data?.vendor || !data?.profile || !data?.membership) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return data;
}

function normalizeListing(
  listing: VendorListingResponse,
  previous?: VendorListing,
): VendorListing {
  const extras = artisanListingExtrasSchema.parse({
    media: listing.media ?? previous?.media ?? [],
    latest_decision:
      listing.latest_decision === undefined
        ? (previous?.latest_decision ?? null)
        : listing.latest_decision,
  });
  const details = normalizeArtisanListingDetails({
    price_variants:
      listing.price_variants === undefined
        ? previous?.price_variants
        : listing.price_variants,
    service_format:
      listing.service_format === undefined
        ? previous?.service_format
        : listing.service_format,
    service_formats:
      listing.service_formats === undefined &&
      listing.service_format === undefined
        ? previous?.service_formats
        : listing.service_formats,
    service_participation:
      listing.service_participation === undefined
        ? previous?.service_participation
        : listing.service_participation,
    min_participants:
      listing.min_participants === undefined
        ? previous?.min_participants
        : listing.min_participants,
    max_participants:
      listing.max_participants === undefined
        ? previous?.max_participants
        : listing.max_participants,
    price_unit:
      listing.price_unit === undefined
        ? previous?.price_unit
        : listing.price_unit,
  });
  const rawPublishedVersion =
    listing.published_version === undefined
      ? (previous?.published_version ?? null)
      : listing.published_version;
  const publishedVersion = rawPublishedVersion
    ? {
        ...rawPublishedVersion,
        ...normalizeArtisanListingDetails(rawPublishedVersion),
        media: artisanListingExtrasSchema
          .parse({
            media: rawPublishedVersion.media,
            latest_decision: null,
          })
          .media.sort((a, b) => a.position - b.position),
      }
    : null;
  return {
    ...listing,
    inquiry_count:
      Number.isSafeInteger(listing.inquiry_count) &&
      (listing.inquiry_count ?? -1) >= 0
        ? (listing.inquiry_count ?? 0)
        : (previous?.inquiry_count ?? 0),
    ...details,
    published_version: publishedVersion,
    media: [...extras.media].sort((a, b) => a.position - b.position),
    latest_decision: extras.latest_decision,
  };
}

/**
 * Applies a saved listing to the list. Responses that carry only the listing
 * itself keep the photos and moderation decision already loaded.
 */
export function replaceListing(
  listings: VendorListing[],
  updated: VendorListingResponse,
): VendorListing[] {
  return listings.map((listing) =>
    listing.id === updated.id ? normalizeListing(updated, listing) : listing,
  );
}

export async function getArtisanListings(): Promise<ArtisanListingsResponse> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(`${apiBase}/listings`, {
    method: "GET",
  });

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }

  const data = await safeJson<{
    listings?: VendorListingResponse[];
    media_upload?: unknown;
    ai_draft?: { enabled?: unknown; assistant_enabled?: unknown };
  }>(res);
  if (!data || !Array.isArray(data.listings)) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return {
    listings: data.listings.map((listing) => normalizeListing(listing)),
    mediaUpload: artisanMediaUploadSchema.parse(data.media_upload ?? {}),
    ai_draft: {
      enabled: data.ai_draft?.enabled === true,
      assistant_enabled: data.ai_draft?.assistant_enabled === true,
    },
  };
}

export async function requestArtisanAssistant(input: {
  mode: "chat" | "review";
  scope?: "listing" | "profile";
  messages: ArtisanAssistantMessage[];
  fields: ArtisanListingDraft;
  consent: true;
  focus?: string;
  signal?: AbortSignal;
}): Promise<z.infer<typeof artisanAssistantResponseSchema>> {
  let response: Response;
  try {
    response = await fetch(`${ARTISAN_API_BASE}/ai/assistant`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: input.mode,
        scope: input.scope ?? "listing",
        messages: input.messages,
        fields:
          input.scope === "profile"
            ? { description: input.fields.description }
            : input.fields,
        consent: input.consent,
        ...(input.focus ? { focus: input.focus } : {}),
      }),
      signal: AbortSignal.any([
        AbortSignal.timeout(125_000),
        ...(input.signal ? [input.signal] : []),
      ]),
    });
  } catch (error) {
    if (input.signal?.aborted) throw error;
    throw new ArtisanApiError(
      0,
      "network",
      "Асистент не відповів вчасно. Спробуйте ще раз або продовжте самостійно.",
    );
  }
  if (!response.ok) {
    const body = await safeJson<{ code?: unknown }>(response);
    if (response.status === 503 || body?.code === "ai_unavailable") {
      throw new ArtisanApiError(
        503,
        "server",
        "AI-асистент тимчасово недоступний.",
      );
    }
    if (response.status === 504 || body?.code === "ai_timeout") {
      throw new ArtisanApiError(
        504,
        "server",
        "Відповідь зайняла забагато часу. Спробуйте ще раз.",
      );
    }
    throw await mapResponseToError(response, "cabinet");
  }
  const data = await safeJson<unknown>(response);
  const parsed = artisanAssistantResponseSchema.safeParse(data);
  if (!parsed.success) {
    throw new ArtisanApiError(
      502,
      "server",
      "Не вдалося прочитати відповідь асистента.",
    );
  }
  return parsed.data;
}

async function mapAiInsightsError(
  response: Response,
): Promise<ArtisanApiError> {
  const body = await safeJson<{ code?: unknown }>(response);
  const serverCode = typeof body?.code === "string" ? body.code : undefined;

  if (response.status === 429) {
    return new ArtisanApiError(
      429,
      "rate_limited",
      serverCode === "ai_insight_limit"
        ? "Денний ліміт оновлення ШІ-порад (6 на день) вичерпано. Повертайтеся завтра."
        : "Денний ліміт ШІ-запитів вичерпано. Спробуйте завтра.",
    );
  }
  if (response.status === 401) {
    return new ArtisanApiError(
      401,
      "unauthorized",
      "Сесія завершилася або ви ще не увійшли в кабінет майстра.",
    );
  }
  if (response.status === 403) {
    return new ArtisanApiError(
      403,
      "forbidden",
      "У вас немає доступу до кабінету майстра. Увійдіть під обліковим записом майстерні.",
    );
  }
  if (response.status === 503) {
    return new ArtisanApiError(
      503,
      "server",
      "AI-поради тимчасово недоступні.",
    );
  }
  if (response.status === 504) {
    return new ArtisanApiError(
      504,
      "server",
      "Відповідь зайняла забагато часу. Спробуйте ще раз.",
    );
  }
  return new ArtisanApiError(
    response.status,
    "server",
    "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
  );
}

async function parseAiInsightsResponse(
  response: Response,
): Promise<ArtisanAiInsightsResponse> {
  const data = await safeJson<unknown>(response);
  const parsed = artisanAiInsightsResponseSchema.safeParse(data);
  if (!parsed.success) {
    throw new ArtisanApiError(502, "server", "Не вдалося прочитати ШІ-поради.");
  }
  return parsed.data;
}

export async function fetchArtisanAiInsights(): Promise<ArtisanAiInsightsResponse> {
  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/ai/insights`,
    { method: "GET" },
    AI_INSIGHTS_TIMEOUT_MS,
  );
  if (!res.ok) {
    throw await mapAiInsightsError(res);
  }
  return parseAiInsightsResponse(res);
}

export async function generateArtisanAiInsights(input: {
  consent: true;
}): Promise<ArtisanAiInsightsResponse> {
  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/ai/insights`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consent: input.consent }),
    },
    AI_INSIGHTS_GENERATION_TIMEOUT_MS,
  );
  if (!res.ok) {
    throw await mapAiInsightsError(res);
  }
  return parseAiInsightsResponse(res);
}

export async function generateArtisanAiDraft(input: {
  mode: "draft" | "improve_description";
  consent: true;
  note?: string;
  files?: File[];
  currentTitle?: string;
  currentDescription?: string;
  currentType?: "product" | "service";
}): Promise<ArtisanAiDraftResult> {
  const { files, ...fields } = input;
  let init: RequestInit;
  if (files?.length) {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) body.append(key, String(value));
    }
    for (const file of files) body.append("files", file);
    init = { method: "POST", body };
  } else {
    init = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields),
    };
  }

  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/ai/draft`,
    init,
    125_000,
  );
  if (!res.ok) throw await mapResponseToError(res, "cabinet");

  const data = await safeJson<{ draft?: unknown }>(res);
  const parsed = artisanAiDraftSchema.safeParse(data?.draft);
  if (!parsed.success) {
    throw new ArtisanApiError(
      502,
      "server",
      "Не вдалося створити чернетку. Спробуйте ще раз або заповніть поля самостійно.",
    );
  }
  return parsed.data;
}

function buildListingPayload(
  input: ArtisanListingInput,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    title: input.title,
    description: input.description,
    listing_type: input.type,
    category_slug: input.categorySlug,
    price_uah: input.priceUah,
    price_variants: input.priceVariants?.length
      ? input.priceVariants.map(({ label, priceUah, free, description }) => ({
          label,
          price_uah: priceUah,
          free,
          description: description?.trim() ? description.trim() : null,
        }))
      : null,
  };

  if (input.type === "service") {
    payload["service_formats"] = input.serviceFormats;
    payload["service_format"] = input.serviceFormats[0];
    payload["duration"] = input.duration;
    payload["service_participation"] = input.serviceParticipation ?? null;
    payload["min_participants"] = input.minParticipants ?? null;
    payload["max_participants"] = input.maxParticipants ?? null;
    payload["price_unit"] = input.priceUnit ?? null;
  }

  return payload;
}

export async function createArtisanListing(
  input: ArtisanListingInput,
): Promise<VendorListing> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(`${apiBase}/listings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildListingPayload(input)),
  });

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }

  const data = await safeJson<{ listing?: VendorListingResponse }>(res);
  if (!data?.listing) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return normalizeListing(data.listing);
}

export async function updateArtisanListing(
  id: string,
  input: ArtisanListingInput,
): Promise<VendorListingResponse> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(
    `${apiBase}/listings/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildListingPayload(input)),
    },
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }

  const data = await safeJson<{ listing?: VendorListingResponse }>(res);
  if (!data?.listing) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return data.listing;
}

export async function submitArtisanListing(
  id: string,
): Promise<VendorListingResponse> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(
    `${apiBase}/listings/${encodeURIComponent(id)}/submit`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
    125_000,
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }

  const data = await safeJson<{ listing?: VendorListingResponse }>(res);
  if (!data?.listing) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return data.listing;
}

export async function restorePublishedArtisanListing(
  listing: Pick<VendorListing, "id" | "updated_at">,
): Promise<VendorListingResponse> {
  if (!listing.updated_at) {
    throw new ArtisanApiError(
      409,
      "conflict",
      "Не вдалося звірити версію позиції. Оновіть кабінет і спробуйте ще раз.",
    );
  }

  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/listings/${encodeURIComponent(listing.id)}/restore-published`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected_updated_at: listing.updated_at }),
    },
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }

  const data = await safeJson<{ listing?: VendorListingResponse }>(res);
  if (!data?.listing) {
    throw new ArtisanApiError(
      500,
      "server",
      "Не вдалося відновити опубліковану версію. Спробуйте ще раз.",
    );
  }

  return data.listing;
}

export async function withdrawArtisanListing(
  listing: Pick<VendorListing, "id" | "updated_at">,
): Promise<VendorListingResponse> {
  if (!listing.updated_at) {
    throw new ArtisanApiError(
      409,
      "conflict",
      "Не вдалося звірити версію позиції. Оновіть кабінет і спробуйте ще раз.",
    );
  }

  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/listings/${encodeURIComponent(listing.id)}/withdraw`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected_updated_at: listing.updated_at }),
    },
  );

  if (!res.ok) throw await mapResponseToError(res, "cabinet");
  const data = await safeJson<{ listing?: VendorListingResponse }>(res);
  if (!data?.listing) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }
  return data.listing;
}

export async function deleteArtisanListing(
  listing: Pick<VendorListing, "id" | "updated_at">,
): Promise<void> {
  if (!listing.updated_at) {
    throw new ArtisanApiError(
      409,
      "conflict",
      "Не вдалося звірити версію позиції. Оновіть кабінет і спробуйте ще раз.",
    );
  }
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(
    `${apiBase}/listings/${encodeURIComponent(listing.id)}`,
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected_updated_at: listing.updated_at }),
    },
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }
}

function listingMediaUrl(listingId: string, mediaId?: string): string {
  const base = `${getArtisanApiBase()}/listings/${encodeURIComponent(listingId)}/media`;
  return mediaId ? `${base}/${encodeURIComponent(mediaId)}` : base;
}

export function getListingPhotoUrl(listingId: string, mediaId: string): string {
  return listingMediaUrl(listingId, mediaId);
}

export async function uploadListingPhoto(
  listingId: string,
  photo: File,
): Promise<ArtisanListingMedia> {
  const body = new FormData();
  body.append("file", photo);

  const res = await fetchWithTimeout(
    listingMediaUrl(listingId),
    { method: "POST", body },
    UPLOAD_TIMEOUT_MS,
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "media");
  }

  const data = await safeJson<{ media?: unknown }>(res);
  const media = artisanListingMediaSchema.safeParse(data?.media);
  if (!media.success) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return media.data;
}

export type { ArtisanGeneratedImagePreview };

export async function generateListingPhoto(
  listingId: string,
  input: { consent: true; note?: string },
): Promise<ArtisanGeneratedImagePreview> {
  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/listings/${encodeURIComponent(listingId)}/media/generate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        input.note ? { consent: true, note: input.note } : { consent: true },
      ),
    },
    IMAGE_GENERATION_TIMEOUT_MS,
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "image-generation");
  }

  const data = await safeJson<unknown>(res);
  const preview = artisanGeneratedImagePreviewSchema.safeParse(data);
  if (!preview.success) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return preview.data;
}

export async function attachGeneratedListingPhoto(
  listingId: string,
  input: { preview_data_url: string; preview_token: string },
): Promise<ArtisanListingMedia> {
  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/listings/${encodeURIComponent(listingId)}/media/generate/attach`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        preview_data_url: input.preview_data_url,
        preview_token: input.preview_token,
      }),
    },
    IMAGE_ATTACH_TIMEOUT_MS,
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "image-attach");
  }

  const data = await safeJson<{ media?: unknown }>(res);
  const media = artisanListingMediaSchema.safeParse(data?.media);
  if (!media.success) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return media.data;
}

async function readProfileResponse(
  res: Response,
): Promise<ArtisanProfileResponse> {
  const data = await safeJson<ArtisanProfileResponse>(res);
  if (!data?.vendor || !data?.profile || !data?.membership) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }
  return data;
}

export async function uploadProfilePhoto(
  photo: File,
): Promise<ArtisanProfileResponse> {
  const body = new FormData();
  body.append("file", photo);

  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/profile/photo`,
    { method: "POST", body },
    UPLOAD_TIMEOUT_MS,
  );
  if (!res.ok) {
    throw await mapResponseToError(res, "media");
  }
  return readProfileResponse(res);
}

export async function deleteProfilePhoto(): Promise<ArtisanProfileResponse> {
  const res = await fetchWithTimeout(`${getArtisanApiBase()}/profile/photo`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw await mapResponseToError(res, "media");
  }
  return readProfileResponse(res);
}

export async function deleteListingPhoto(
  listingId: string,
  mediaId: string,
): Promise<void> {
  const res = await fetchWithTimeout(listingMediaUrl(listingId, mediaId), {
    method: "DELETE",
  });

  if (!res.ok) {
    throw await mapResponseToError(res, "media");
  }
}

export async function requestArtisanPasswordReset(
  email: string,
): Promise<void> {
  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/password-reset/request`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    },
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "password-reset");
  }
}

export async function confirmArtisanPasswordReset(
  token: string,
  password: string,
): Promise<void> {
  const res = await fetchWithTimeout(
    `${getArtisanApiBase()}/password-reset/confirm`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password }),
    },
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "password-reset");
  }
}
