import { TeamApiError } from "@/lib/team-api";
import {
  adminServiceReviewSchema,
  serviceReviewModerationStatusSchema,
  type AdminServiceReview,
  type ServiceReviewModerationStatus,
} from "@/schema/inquiry-chat";

export type {
  AdminServiceReview,
  ServiceReviewModerationStatus,
} from "@/schema/inquiry-chat";

const TEAM_API_BASE = "/team/api";
const REQUEST_TIMEOUT_MS = 15_000;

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
      return "Відгук не знайдено. Можливо, його вже видалили.";
    case 409:
      return "Цей відгук уже опрацьовано.";
    case 429:
      return "Забагато запитів. Зачекайте кілька хвилин і спробуйте ще раз.";
    default:
      return "Тимчасова помилка сервера. Спробуйте ще раз за хвилину.";
  }
}

async function requestJson(
  path: string,
  init: { method: "GET" } | { method: "POST"; body?: unknown },
): Promise<unknown> {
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
  return response.json().catch(() => null);
}

function parseReviewOrThrow(data: unknown): AdminServiceReview {
  const parsed = adminServiceReviewSchema.safeParse(data);
  if (!parsed.success) {
    throw new TeamApiError(502, errorMessage(502));
  }
  return parsed.data;
}

function asRecord(data: unknown): Record<string, unknown> | null {
  return data && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : null;
}

/**
 * Lists verified-contact service reviews for moderation. Accepts both the
 * `{ reviews: [...] }` envelope and a bare array; malformed items are dropped
 * instead of blanking the whole queue.
 */
export async function fetchTeamServiceReviews(
  status?: ServiceReviewModerationStatus,
): Promise<AdminServiceReview[]> {
  const query = new URLSearchParams();
  if (status) {
    const parsed = serviceReviewModerationStatusSchema.safeParse(status);
    if (parsed.success) {
      query.set("status", parsed.data);
    }
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const data = await requestJson(`/listing-reviews${suffix}`, {
    method: "GET",
  });

  const record = asRecord(data);
  const rawReviews = Array.isArray(data) ? data : record?.["reviews"];
  if (!Array.isArray(rawReviews)) {
    throw new TeamApiError(502, errorMessage(502));
  }
  return rawReviews.flatMap((item) => {
    const parsed = adminServiceReviewSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export type TeamServiceReviewModerationInput = {
  target_status: "approved" | "hidden";
  rationale: string;
};

/**
 * Applies a moderation decision to one service review. Accepts both a
 * `{ review: {...} }` envelope and a bare review object.
 */
export async function moderateTeamServiceReview(
  reviewId: string,
  input: TeamServiceReviewModerationInput,
): Promise<AdminServiceReview> {
  const data = await requestJson(
    `/listing-reviews/${encodeURIComponent(reviewId)}/moderation`,
    { method: "POST", body: input },
  );
  const record = asRecord(data);
  const review = record && "review" in record ? record["review"] : data;
  return parseReviewOrThrow(review);
}
