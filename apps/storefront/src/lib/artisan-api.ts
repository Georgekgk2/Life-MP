import type {
  ArtisanListingInput,
  ArtisanListingState,
  ArtisanListingType,
  ArtisanLoginInput,
  ArtisanProfileUpdateInput,
  ArtisanRegisterInput,
  ArtisanServiceFormat,
} from "@/schema/artisan-cabinet";

const REQUEST_TIMEOUT_MS = 10_000;
const ARTISAN_API_BASE = "/artisan/api";

export type ArtisanApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "invalid_invite_code"
  | "conflict"
  | "validation"
  | "rate_limited"
  | "network"
  | "server";

export class ArtisanApiError extends Error {
  readonly status: number;
  readonly code: ArtisanApiErrorCode;

  constructor(status: number, code: ArtisanApiErrorCode, message: string) {
    super(message);
    this.name = "ArtisanApiError";
    this.status = status;
    this.code = code;
  }
}

export type VendorRecord = {
  id: string;
  handle: string;
  name: string;
  status: string;
};

export type VendorProfileRecord = {
  id: string;
  display_name: string;
  summary: string | null;
  location: string | null;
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
  service_format: ArtisanServiceFormat | null;
  duration: string | null;
  state: ArtisanListingState;
  visibility?: string;
  synthetic?: boolean;
  submitted_at?: string | null;
  published_at?: string | null;
};

export function getArtisanApiBase(): string {
  return ARTISAN_API_BASE;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      credentials: "include",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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

async function mapResponseToError(
  response: Response,
  context: "register" | "login" | "session" | "cabinet",
): Promise<ArtisanApiError> {
  const status = response.status;
  const body = await safeJson<{ code?: unknown }>(response);
  const serverCode = typeof body?.code === "string" ? body.code : undefined;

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
        "Обліковий запис майстра наразі не активний. Зверніться до команди Life-MP.",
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
      "Обліковий запис майстра наразі не активний. Зверніться до команди Life-MP.",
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

export async function getArtisanListings(): Promise<VendorListing[]> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(`${apiBase}/listings`, {
    method: "GET",
  });

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }

  const data = await safeJson<{ listings?: VendorListing[] }>(res);
  if (!data || !Array.isArray(data.listings)) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return data.listings;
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
  };

  if (input.type === "service") {
    payload["service_format"] = input.serviceFormat;
    payload["duration"] = input.duration;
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

  const data = await safeJson<{ listing?: VendorListing }>(res);
  if (!data?.listing) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return data.listing;
}

export async function updateArtisanListing(
  id: string,
  input: ArtisanListingInput,
): Promise<VendorListing> {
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

  const data = await safeJson<{ listing?: VendorListing }>(res);
  if (!data?.listing) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return data.listing;
}

export async function submitArtisanListing(id: string): Promise<VendorListing> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(
    `${apiBase}/listings/${encodeURIComponent(id)}/submit`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
  );

  if (!res.ok) {
    throw await mapResponseToError(res, "cabinet");
  }

  const data = await safeJson<{ listing?: VendorListing }>(res);
  if (!data?.listing) {
    throw new ArtisanApiError(
      500,
      "server",
      "Тимчасова помилка сервера. Будь ласка, спробуйте ще раз за хвилину.",
    );
  }

  return data.listing;
}
