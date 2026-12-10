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

export type ArtisanApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "conflict"
  | "validation"
  | "rate_limited"
  | "network"
  | "server";

export class ArtisanApiError extends Error {
  readonly status: number;
  readonly code: ArtisanApiErrorCode;
  readonly registrationToken?: string | undefined;

  constructor(
    status: number,
    code: ArtisanApiErrorCode,
    message: string,
    options?: { registrationToken?: string | undefined },
  ) {
    super(message);
    this.name = "ArtisanApiError";
    this.status = status;
    this.code = code;
    this.registrationToken = options?.registrationToken;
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
  return (process.env["NEXT_PUBLIC_MEDUSA_API_URL"] || "/api").replace(
    /\/+$/,
    "",
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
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

function mapStatusToError(
  status: number,
  context:
    "register-auth" | "register-vendor" | "login" | "session" | "cabinet",
): ArtisanApiError {
  if (status === 429) {
    return new ArtisanApiError(
      429,
      "rate_limited",
      "Забагато спроб. Будь ласка, зачекайте кілька хвилин і спробуйте знову.",
    );
  }

  if (context === "register-auth" && (status === 401 || status === 409)) {
    return new ArtisanApiError(
      status,
      "conflict",
      "Обліковий запис із цією електронною поштою вже існує. Спробуйте увійти в кабінет.",
    );
  }

  if (context === "register-vendor" && (status === 409 || status === 422)) {
    return new ArtisanApiError(
      status,
      "conflict",
      "Така коротка адреса майстерні або профіль уже зайняті. Оберіть іншу адресу та спробуйте ще раз.",
    );
  }

  if (context === "login" && (status === 401 || status === 403)) {
    return new ArtisanApiError(
      status,
      "unauthorized",
      "Неправильна електронна пошта або пароль. Перевірте дані та спробуйте ще раз.",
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

async function safeJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

async function establishVendorSession(
  apiBase: string,
  email: string,
  password: string,
): Promise<void> {
  const authRes = await fetchWithTimeout(`${apiBase}/auth/vendor/emailpass`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });

  if (!authRes.ok) {
    throw mapStatusToError(authRes.status, "login");
  }

  const authData = await safeJson<{ token?: string }>(authRes);
  if (!authData?.token) {
    throw mapStatusToError(500, "session");
  }

  const sessionRes = await fetchWithTimeout(`${apiBase}/auth/session`, {
    method: "POST",
    credentials: "include",
    headers: {
      Authorization: `Bearer ${authData.token}`,
    },
  });

  if (!sessionRes.ok) {
    throw mapStatusToError(sessionRes.status, "session");
  }
}

export type RegisterArtisanOptions = {
  existingRegistrationToken?: string | undefined;
};

export async function registerArtisan(
  input: ArtisanRegisterInput,
  options?: RegisterArtisanOptions,
): Promise<ArtisanProfileResponse> {
  const apiBase = getArtisanApiBase();

  let registrationToken = options?.existingRegistrationToken;

  // Step 1: Register email/password identity (skipped on Step-2 retry)
  if (!registrationToken) {
    const regAuthRes = await fetchWithTimeout(
      `${apiBase}/auth/vendor/emailpass/register`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: input.email,
          password: input.password,
        }),
      },
    );

    if (!regAuthRes.ok) {
      throw mapStatusToError(regAuthRes.status, "register-auth");
    }

    const regAuthData = await safeJson<{ token?: string }>(regAuthRes);
    if (!regAuthData?.token) {
      throw mapStatusToError(500, "register-auth");
    }

    registrationToken = regAuthData.token;
  }

  // Step 2: Create vendor, profile, and membership
  const registerPayload: Record<string, unknown> = {
    workshop_name: input.workshopName,
    display_name: input.displayName,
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

  const vendorRes = await fetchWithTimeout(
    `${apiBase}/vendor/marketplace/register`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${registrationToken}`,
      },
      body: JSON.stringify(registerPayload),
    },
  );

  if (!vendorRes.ok) {
    const error = mapStatusToError(vendorRes.status, "register-vendor");
    if (vendorRes.status === 409 || vendorRes.status === 422) {
      throw new ArtisanApiError(error.status, error.code, error.message, {
        registrationToken,
      });
    }
    throw error;
  }

  const created = await safeJson<ArtisanProfileResponse>(vendorRes);
  if (!created?.vendor || !created?.profile || !created?.membership) {
    throw mapStatusToError(500, "register-vendor");
  }

  // Step 3: Establish HttpOnly cookie session
  await establishVendorSession(apiBase, input.email, input.password);

  return created;
}

export async function loginArtisan(
  input: ArtisanLoginInput,
): Promise<ArtisanProfileResponse> {
  const apiBase = getArtisanApiBase();

  await establishVendorSession(apiBase, input.email, input.password);

  const profile = await getArtisanProfile();
  if (!profile.membership?.active) {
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
  const res = await fetchWithTimeout(`${apiBase}/auth/session`, {
    method: "DELETE",
    credentials: "include",
  });

  if (!res.ok && res.status !== 401) {
    throw mapStatusToError(res.status, "session");
  }
}

export async function getArtisanProfile(): Promise<ArtisanProfileResponse> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(`${apiBase}/vendor/marketplace/profile`, {
    method: "GET",
    credentials: "include",
  });

  if (!res.ok) {
    throw mapStatusToError(res.status, "cabinet");
  }

  const data = await safeJson<ArtisanProfileResponse>(res);
  if (!data?.vendor || !data?.profile || !data?.membership) {
    throw mapStatusToError(500, "cabinet");
  }

  return data;
}

export async function updateArtisanProfile(
  input: ArtisanProfileUpdateInput,
): Promise<ArtisanProfileResponse> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(`${apiBase}/vendor/marketplace/profile`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      display_name: input.displayName,
      location: input.location ?? null,
      summary: input.summary ?? null,
    }),
  });

  if (!res.ok) {
    throw mapStatusToError(res.status, "cabinet");
  }

  const data = await safeJson<ArtisanProfileResponse>(res);
  if (!data?.vendor || !data?.profile || !data?.membership) {
    throw mapStatusToError(500, "cabinet");
  }

  return data;
}

export async function getArtisanListings(): Promise<VendorListing[]> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(`${apiBase}/vendor/marketplace/listings`, {
    method: "GET",
    credentials: "include",
  });

  if (!res.ok) {
    throw mapStatusToError(res.status, "cabinet");
  }

  const data = await safeJson<{ listings?: VendorListing[] }>(res);
  if (!data || !Array.isArray(data.listings)) {
    throw mapStatusToError(500, "cabinet");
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
  const res = await fetchWithTimeout(`${apiBase}/vendor/marketplace/listings`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildListingPayload(input)),
  });

  if (!res.ok) {
    throw mapStatusToError(res.status, "cabinet");
  }

  const data = await safeJson<{ listing?: VendorListing }>(res);
  if (!data?.listing) {
    throw mapStatusToError(500, "cabinet");
  }

  return data.listing;
}

export async function updateArtisanListing(
  id: string,
  input: ArtisanListingInput,
): Promise<VendorListing> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(
    `${apiBase}/vendor/marketplace/listings/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildListingPayload(input)),
    },
  );

  if (!res.ok) {
    throw mapStatusToError(res.status, "cabinet");
  }

  const data = await safeJson<{ listing?: VendorListing }>(res);
  if (!data?.listing) {
    throw mapStatusToError(500, "cabinet");
  }

  return data.listing;
}

export async function submitArtisanListing(id: string): Promise<VendorListing> {
  const apiBase = getArtisanApiBase();
  const res = await fetchWithTimeout(
    `${apiBase}/vendor/marketplace/listings/${encodeURIComponent(id)}/submit`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
  );

  if (!res.ok) {
    throw mapStatusToError(res.status, "cabinet");
  }

  const data = await safeJson<{ listing?: VendorListing }>(res);
  if (!data?.listing) {
    throw mapStatusToError(500, "cabinet");
  }

  return data.listing;
}
