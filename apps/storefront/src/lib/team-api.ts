import { z } from "zod";

import {
  TEAM_PAGE_SIZE,
  teamApplicationsResponseSchema,
  teamDecisionResponseSchema,
  teamListingsResponseSchema,
  teamListingModerationResponseSchema,
  teamMeSchema,
  type TeamApplication,
  type TeamApplicationReviewInput,
  type TeamApplicationStatus,
  type TeamListing,
  type TeamListingFilterState,
  type TeamListingModerationInput,
  type TeamListingModerationResult,
  type TeamLoginInput,
  type TeamMe,
  type TeamNotification,
} from "@/schema/team-portal";

const TEAM_API_BASE = "/team/api";
const REQUEST_TIMEOUT_MS = 15_000;

export class TeamApiError extends Error {
  /** HTTP status, or 0 when the request never reached the server. */
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "TeamApiError";
    this.status = status;
  }
}

export type TeamPage<Item> = { items: Item[]; count: number };

function errorMessage(status: number): string {
  switch (status) {
    case 0:
      return "Не вдалося з’єднатися із сервером. Перевірте інтернет і спробуйте ще раз.";
    case 400:
      return "Запит відхилено. Перевірте дані та спробуйте ще раз.";
    case 401:
      return "Сесія завершилася. Увійдіть ще раз.";
    case 403:
      return "У вас немає доступу до модерації. Зверніться до адміністратора.";
    case 404:
      return "Запис не знайдено. Можливо, його вже видалили.";
    case 409:
      return "Цей запис уже опрацьовано.";
    case 429:
      return "Забагато запитів. Зачекайте кілька хвилин і спробуйте ще раз.";
    default:
      return "Тимчасова помилка сервера. Спробуйте ще раз за хвилину.";
  }
}

async function teamRequest<Schema extends z.ZodType>(
  path: string,
  schema: Schema,
  init: { method: "GET" } | { method: "POST"; body?: unknown },
): Promise<z.infer<Schema>> {
  let response: Response;
  try {
    response = await fetch(`${TEAM_API_BASE}${path}`, {
      method: init.method,
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(init.method === "POST"
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(init.body ?? {}),
          }
        : {}),
    });
  } catch {
    throw new TeamApiError(0, errorMessage(0));
  }

  if (!response.ok) {
    throw new TeamApiError(response.status, errorMessage(response.status));
  }

  const data: unknown = await response.json().catch(() => null);
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new TeamApiError(502, errorMessage(502));
  }
  return parsed.data;
}

export async function loginTeam(input: TeamLoginInput): Promise<TeamMe> {
  try {
    return await teamRequest("/login", teamMeSchema, {
      method: "POST",
      body: input,
    });
  } catch (error) {
    if (error instanceof TeamApiError && error.status === 401) {
      throw new TeamApiError(
        401,
        "Неправильна пошта або пароль. Перевірте дані та спробуйте ще раз.",
      );
    }
    throw error;
  }
}

export async function logoutTeam(): Promise<void> {
  await teamRequest("/logout", z.unknown(), { method: "POST" });
}

export function getTeamMe(): Promise<TeamMe> {
  return teamRequest("/me", teamMeSchema, { method: "GET" });
}

function listQuery(
  filter: Record<string, string | undefined>,
  offset: number,
  limit: number,
): string {
  const query = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  for (const [key, value] of Object.entries(filter)) {
    if (value) query.set(key, value);
  }
  return query.toString();
}

export async function getTeamApplications(
  status: TeamApplicationStatus | undefined,
  offset = 0,
  limit = TEAM_PAGE_SIZE,
): Promise<TeamPage<TeamApplication>> {
  const data = await teamRequest(
    `/applications?${listQuery({ status }, offset, limit)}`,
    teamApplicationsResponseSchema,
    { method: "GET" },
  );
  return { items: data.artisan_applications, count: data.count };
}

export async function getTeamListings(
  state: TeamListingFilterState | undefined,
  offset = 0,
  limit = TEAM_PAGE_SIZE,
): Promise<TeamPage<TeamListing>> {
  const data = await teamRequest(
    `/listings?${listQuery({ state }, offset, limit)}`,
    teamListingsResponseSchema,
    { method: "GET" },
  );
  return { items: data.listings, count: data.count };
}

export async function reviewTeamApplication(
  id: string,
  input: TeamApplicationReviewInput,
): Promise<TeamNotification> {
  const data = await teamRequest(
    `/applications/${encodeURIComponent(id)}/review`,
    teamDecisionResponseSchema,
    { method: "POST", body: input },
  );
  return data.notification;
}

export async function moderateTeamListing(
  id: string,
  input: TeamListingModerationInput,
): Promise<TeamListingModerationResult> {
  return teamRequest(
    `/listings/${encodeURIComponent(id)}/moderation`,
    teamListingModerationResponseSchema,
    { method: "POST", body: input },
  );
}

export function teamPhotoUrl(listingId: string, mediaId: string): string {
  return `${TEAM_API_BASE}/listings/${encodeURIComponent(listingId)}/media/${encodeURIComponent(mediaId)}`;
}
