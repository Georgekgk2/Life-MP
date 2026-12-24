import type { ArtisanProfileResponse, VendorListing } from "@/lib/artisan-api";
import { parseModerationRationale } from "@/lib/moderation-variant";

export const CABINET_SECTIONS = [
  "today",
  "listings",
  "inquiries",
  "profile",
] as const;
export type CabinetSection = (typeof CABINET_SECTIONS)[number];

/**
 * The section named in the page address. An empty hash is the start section;
 * a hash that belongs to something else on the page gives `null`.
 */
export function cabinetSectionFromHash(hash: string): CabinetSection | null {
  const name = hash.replace(/^#/, "");
  if (name === "") return "today";
  return CABINET_SECTIONS.find((section) => section === name) ?? null;
}

export type CabinetFilter =
  "all" | "draft" | "review" | "changes_requested" | "approved";

export function matchesFilter(
  listing: Pick<VendorListing, "state" | "published_version">,
  filter: CabinetFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "draft") return listing.state === "draft";
  if (filter === "review") {
    return listing.state === "submitted" || listing.state === "under_review";
  }
  if (filter === "changes_requested")
    return listing.state === "changes_requested";
  return (
    listing.state === "approved" ||
    listing.state === "published" ||
    !!listing.published_version
  );
}

export type TodayTask = {
  id: string;
  title: string;
  detail: string;
  actionLabel: string;
  target:
    | { kind: "create" }
    | { kind: "edit"; listingId: string }
    | { kind: "listings"; filter: CabinetFilter }
    | { kind: "section"; section: "inquiries" | "profile" };
};

/** Titles for a short list, a number for a long one. */
function nameListings(listings: VendorListing[]): string {
  return listings.length <= 2
    ? listings.map((listing) => `«${listing.title}»`).join(", ")
    : `Позицій: ${listings.length}.`;
}

function moderatorComment(listing: VendorListing): string {
  const decision = listing.latest_decision;
  const rationale =
    decision?.to_state === "changes_requested" ? decision.rationale : null;
  const parsed = parseModerationRationale(rationale);
  const text = (parsed ? parsed.body : (rationale ?? "")).trim();
  return text
    ? `Коментар модератора: ${text}`
    : "Модератор не залишив пояснення.";
}

/** What the artisan can do now, the most urgent first. */
export function buildTodayTasks({
  listings,
  profile,
  unreadMessages,
  photosEnabled,
}: {
  listings: VendorListing[];
  profile: ArtisanProfileResponse["profile"];
  unreadMessages: number;
  photosEnabled: boolean;
}): TodayTask[] {
  const tasks: TodayTask[] = [];

  if (unreadMessages > 0) {
    tasks.push({
      id: "inquiries",
      title: "Дайте відповідь покупцям",
      detail: `Непрочитаних повідомлень: ${unreadMessages}.`,
      actionLabel: "Відкрити звернення",
      target: { kind: "section", section: "inquiries" },
    });
  }

  for (const listing of listings) {
    if (!matchesFilter(listing, "changes_requested")) continue;
    tasks.push({
      id: `changes-${listing.id}`,
      title: `Внесіть зміни: «${listing.title}»`,
      detail: moderatorComment(listing),
      actionLabel: "Внести зміни",
      target: { kind: "edit", listingId: listing.id },
    });
  }

  if (listings.length === 0) {
    tasks.push({
      id: "create",
      title: "Додайте перший виріб або послугу",
      detail:
        "Опишіть позицію та вкажіть ціну. Після перевірки вона з’явиться на вітрині.",
      actionLabel: "Створити першу чернетку",
      target: { kind: "create" },
    });
  }

  const drafts = listings.filter((listing) => matchesFilter(listing, "draft"));
  if (drafts.length > 0) {
    tasks.push({
      id: "drafts",
      title: "Завершіть чернетки й надішліть на перевірку",
      detail: nameListings(drafts),
      actionLabel: "Показати чернетки",
      target: { kind: "listings", filter: "draft" },
    });
  }

  const withoutPhotos = listings.filter(
    (listing) =>
      (listing.state === "approved" || listing.state === "published") &&
      listing.media.length === 0,
  );
  if (photosEnabled && withoutPhotos.length > 0) {
    tasks.push({
      id: "photos",
      title: "Додайте фото до позицій на вітрині",
      detail: nameListings(withoutPhotos),
      actionLabel: "Показати позиції",
      target: { kind: "listings", filter: "approved" },
    });
  }

  const missing = [
    profile.public_contacts ? null : "контакти",
    photosEnabled && !profile.photo ? "фото" : null,
    profile.summary?.trim() ? null : "опис майстерні",
    profile.location?.trim() ? null : "місто",
  ].filter((item) => item !== null);
  if (missing.length > 0) {
    tasks.push({
      id: "profile",
      title: "Доповніть профіль",
      detail: `Ще не вказано: ${missing.join(", ")}.`,
      actionLabel: "Відкрити профіль",
      target: { kind: "section", section: "profile" },
    });
  }

  return tasks;
}
