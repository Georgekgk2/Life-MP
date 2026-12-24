import type { Person, StorefrontCatalogProduct } from "@life/types";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CardImage } from "@/components/card-image";
import { WorkshopContacts } from "@/components/workshop-contacts";
import { EmptyState } from "@/components/empty-state";
import { PersonCard } from "@/components/person-card";
import { SectionHeading } from "@/components/section-heading";
import { SaveButton } from "@/components/save-button";
import { getCatalogSnapshot } from "@/catalog/server";
import {
  formatListingParticipation,
  formatListingPrice,
  formatListingServiceFormats,
  getSavedListingPrice,
} from "@/lib/artisan-listing-display";
import { formatHryvnia } from "@/formatters";
import {
  artisanListingTypeLabels,
  type ArtisanServiceFormat,
  type ArtisanServiceParticipation,
  type ArtisanServicePriceUnit,
} from "@/schema/artisan-cabinet";
import type { RatingSummary } from "@/schema/inquiry-chat";
import { vendorCategoryOptions } from "@/schema/vendor-product";
import { people as fixturePeople } from "@/fixtures";
import { CatalogSearch } from "./catalog-search";
import {
  catalogCategoryHref,
  catalogReturnHref,
  catalogSortOptions,
  matchesCatalogSearch,
  normalizeCatalogSearchTerm,
  sortCatalogListings,
  type CatalogSort,
} from "./catalog-navigation";
import { CatalogSortSelect } from "./catalog-sort";

import {
  getArtisanInitials,
  getPublicArtisanPhotoUrl,
} from "@/lib/profile-photo";
import { photoSrcSet, photoUrlWithWidth } from "@/lib/photo-sizes";
import { InquiryBar } from "./inquiry-bar";
import { InquiryForm } from "./inquiry-form";
import { ListingGallery } from "./listing-gallery";
import {
  getCategoryLabel,
  getShowcaseArtisans,
  getShowcaseListings,
  type ShowcaseArtisan,
  type ShowcaseListing,
} from "./server";
import styles from "./listing-detail.module.css";

function listingHref({ category_slug, id }: ShowcaseListing) {
  return `/catalog/${category_slug}/${id}` as const;
}

function photoSrc(listing: ShowcaseListing, photoId: string) {
  return `/showcase/api/listings/${listing.id}/media/${photoId}`;
}

/**
 * Two columns on phones, about 17–20rem each otherwise. The frame is upright,
 * so a landscape photo is cropped and needs more pixels than the card width.
 */
const CARD_PHOTO_SIZES = "(max-width: 48rem) 50vw, 24rem";
/** Cards that are usually on the first screen of the catalog. */
const FIRST_SCREEN_CARDS = 4;

/** Chip names; the page heading keeps the full category name. */
const shortCategoryLabels: Record<string, string> = {
  "krasa-i-dohliad": "Краса й догляд",
  "tilesni-praktyky": "Тілесні практики",
  "yizha-i-smakolyky": "Їжа та смаколики",
  "svichky-i-aromaty": "Свічки та аромати",
  prykrasy: "Прикраси",
};

function plural(count: number, one: string, few: string, many: string) {
  const rule = new Intl.PluralRules("uk-UA").select(count);
  return `${count} ${rule === "one" ? one : rule === "few" ? few : many}`;
}

const positions = (count: number) =>
  plural(count, "позиція", "позиції", "позицій");

/** Ukrainian plural: 1 відгук, 2–4 відгуки, 5+ / 11–14 відгуків (Intl rules). */
const reviewsLabel = (count: number) =>
  plural(count, "відгук", "відгуки", "відгуків");

export type PublicServiceReviewsData = {
  reviews: {
    id: string;
    rating: number;
    body: string;
    author_display_name: string;
    published_at: string;
  }[];
  rating_summary: RatingSummary | null;
};

function formatRatingAverage(summary: RatingSummary): string {
  return summary.average_rating.toFixed(1);
}

function RatingPill({
  summary,
}: {
  summary?: RatingSummary | null | undefined;
}) {
  if (!summary || summary.review_count < 1) return null;
  return (
    <span className="showcase-rating__pill">
      <span aria-hidden="true">★</span>{" "}
      <span>
        {formatRatingAverage(summary)} · {reviewsLabel(summary.review_count)}
      </span>
    </span>
  );
}

function formatReviewDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("uk-UA", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function PublicServiceReviewsSection({
  serviceReviews,
  fallbackSummary,
}: {
  serviceReviews?: PublicServiceReviewsData | null | undefined;
  fallbackSummary?: RatingSummary | null | undefined;
}) {
  if (!serviceReviews || serviceReviews.reviews.length === 0) return null;
  const summary = serviceReviews.rating_summary ?? fallbackSummary ?? null;
  return (
    <section
      className="showcase-reviews service-review"
      aria-labelledby="service-reviews-title"
    >
      <p className="section-heading__eyebrow">Підтверджений контакт</p>
      <h2 id="service-reviews-title" className="showcase-reviews__title">
        Відгуки клієнтів
      </h2>
      <p className="showcase-reviews__subtitle">
        Підтверджений контакт із майстром
      </p>
      {summary && summary.review_count >= 1 ? (
        <p className="showcase-reviews__summary">
          <span aria-hidden="true">★</span> {formatRatingAverage(summary)} ·{" "}
          {reviewsLabel(summary.review_count)}
        </p>
      ) : null}
      <ul className="showcase-reviews__list">
        {serviceReviews.reviews.map((review) => (
          <li key={review.id} className="showcase-reviews__card">
            <p
              className="service-review__stars"
              role="img"
              aria-label={`Оцінка ${review.rating} з 5`}
            >
              <span aria-hidden="true">
                {"★".repeat(review.rating)}
                {"☆".repeat(Math.max(0, 5 - review.rating))}
              </span>
            </p>
            <p className="showcase-reviews__body service-review__body">
              {review.body}
            </p>
            <p className="showcase-reviews__author">
              <span className="service-review__author">
                {review.author_display_name}
              </span>
              {review.published_at ? (
                <>
                  {" · "}
                  <time dateTime={review.published_at}>
                    {formatReviewDate(review.published_at)}
                  </time>
                </>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Unavailable() {
  return (
    <aside className="notice notice--warning" role="status">
      <h2 className="notice__title">Каталог тимчасово недоступний</h2>
      <p>Будь ласка, спробуйте ще раз за кілька хвилин.</p>
    </aside>
  );
}

/** Small maker avatar row media: profile photo when present, else initials. */
function MakerAvatar({
  name,
  photo,
  handle,
}: {
  name: string;
  photo?: { id: string } | null | undefined;
  handle?: string | undefined;
}) {
  return (
    <span className="card-maker-avatar" aria-hidden="true">
      {photo && handle ? (
        <img
          src={photoUrlWithWidth(
            getPublicArtisanPhotoUrl(handle, photo.id),
            160,
          )}
          alt=""
          loading="lazy"
        />
      ) : (
        getArtisanInitials(name)
      )}
    </span>
  );
}

/** Amount first; the unit moves to its own line when the card is narrow. */
function CardPrice({ price }: { price: string }) {
  const [amount, ...unit] = price.split(" / ");
  return (
    <p className="card__price">
      <span>{amount}</span>
      {unit.length > 0 ? (
        <>
          {" "}
          <span className="card__price-unit">/ {unit.join(" / ")}</span>
        </>
      ) : null}
    </p>
  );
}

function ListingCard({
  listing,
  returnTo,
  photoPriority = "lazy",
}: {
  listing: ShowcaseListing;
  returnTo?: string | undefined;
  photoPriority?: "lazy" | "eager" | "high";
}) {
  const href = listingHref(listing);
  const cover = listing.media[0];
  const savedPrice = getSavedListingPrice(listing);

  return (
    <article className="card product-card">
      <div className="card-media-wrap">
        <Link
          href={
            returnTo ? `${href}?from=${encodeURIComponent(returnTo)}` : href
          }
          className="card__visual card__visual-link"
          tabIndex={-1}
          aria-hidden="true"
        >
          {cover ? (
            <img
              className="card__image"
              src={photoUrlWithWidth(photoSrc(listing, cover.id), 640)}
              srcSet={photoSrcSet(photoSrc(listing, cover.id), cover.width)}
              sizes={CARD_PHOTO_SIZES}
              alt={listing.title}
              loading={photoPriority === "lazy" ? "lazy" : "eager"}
              fetchPriority={photoPriority === "high" ? "high" : "auto"}
            />
          ) : (
            <span className="card__image-fallback">Фото ще немає</span>
          )}
        </Link>
        <SaveButton
          size="sm"
          className="card-save-overlay"
          priceOnRequest={savedPrice.priceOnRequest}
          priceLabel={savedPrice.priceLabel}
          isShowcase
          product={{
            id: listing.id,
            slug: listing.id,
            categorySlug: listing.category_slug,
            name: listing.title,
            description: listing.description,
            priceUah: savedPrice.priceUah,
            provider: {
              handle: listing.artisan.handle,
              name: listing.artisan.name,
              region: listing.artisan.location ?? undefined,
            },
            isSynthetic: false,
          }}
        />
      </div>
      <div className="card__content">
        <p className="card__eyebrow">
          {artisanListingTypeLabels[listing.listing_type]}
          {listing.artisan.location ? ` · ${listing.artisan.location}` : ""}
        </p>
        <h3 className="card__title">
          <Link
            className="card__title-link"
            href={
              returnTo ? `${href}?from=${encodeURIComponent(returnTo)}` : href
            }
          >
            <span className="card__clamp">{listing.title}</span>
          </Link>
        </h3>
        <CardPrice price={formatListingPrice(listing) ?? "Ціна за запитом"} />
        <p className="card-maker-row">
          <MakerAvatar
            name={listing.artisan.name}
            photo={listing.artisan.photo}
            handle={listing.artisan.handle}
          />
          <Link
            className="text-link"
            href={`/people/${listing.artisan.handle}`}
          >
            <span className="card__clamp">{listing.artisan.name}</span>
          </Link>
        </p>
        {listing.rating_summary && listing.rating_summary.review_count >= 1 ? (
          <p className="showcase-rating">
            <RatingPill summary={listing.rating_summary} />
          </p>
        ) : null}
      </div>
    </article>
  );
}

function ListingGrid({
  listings,
  returnTo,
  firstScreen = false,
}: {
  listings: ShowcaseListing[];
  returnTo?: string | undefined;
  firstScreen?: boolean;
}) {
  return listings.length > 0 ? (
    <div className="content-grid showcase-grid">
      {listings.map((listing, index) => (
        <ListingCard
          key={listing.id}
          listing={listing}
          returnTo={returnTo}
          photoPriority={
            !firstScreen || index >= FIRST_SCREEN_CARDS
              ? "lazy"
              : index === 0
                ? "high"
                : "eager"
          }
        />
      ))}
    </div>
  ) : (
    <EmptyState
      title="Тут поки немає позицій"
      description="Майстри вже готують нові вироби та послуги. Зазирніть трохи згодом."
    />
  );
}

/** Demo-only fixtures shown below the real approved listings. */
export const DEMO_NOTICE =
  "Демо-оголошення — приклади для перегляду структури вітрини. Це не реальні товари майстрів, замовлення та оплата недоступні. Приберемо їх перед комерційним запуском.";

/**
 * Demo products additionally carry listing-type/service fields threaded
 * through the synthetic catalog mapping (see catalog/server.ts). The shared
 * `@life/types` product type is not extended; demo rendering narrows here
 * and reuses the same display helpers as real listings.
 */
export type DemoCatalogProduct = StorefrontCatalogProduct & {
  listing_type?: "product" | "service" | undefined;
  duration?: string | undefined;
  service_formats?: readonly ArtisanServiceFormat[] | undefined;
  service_participation?: readonly ArtisanServiceParticipation[] | undefined;
  min_participants?: number | null | undefined;
  max_participants?: number | null | undefined;
  price_unit?: ArtisanServicePriceUnit | null | undefined;
};

function demoListingType(product: DemoCatalogProduct): "product" | "service" {
  return product.listing_type ?? "product";
}

/** Metadata in the exact shape the real-listing display helpers expect. */
function demoListingMeta(product: DemoCatalogProduct) {
  return {
    listing_type: demoListingType(product),
    price_uah: product.priceUah,
    price_variants: null,
    service_format: null,
    service_formats: [...(product.service_formats ?? [])],
    service_participation: product.service_participation
      ? [...product.service_participation]
      : null,
    min_participants: product.min_participants ?? null,
    max_participants: product.max_participants ?? null,
    price_unit: product.price_unit ?? null,
    duration: product.duration ?? null,
  };
}

/**
 * Fixture products come from the catalog snapshot and are always synthetic.
 * A missing or unavailable snapshot never breaks the real showcase.
 */
export async function getDemoProducts(): Promise<DemoCatalogProduct[]> {
  const result = await getCatalogSnapshot().catch(() => null);
  if (!result || result.kind !== "ready") return [];
  return result.snapshot.products.filter(
    (product) => product.isSynthetic,
  ) as DemoCatalogProduct[];
}

function demoProductHref({ categorySlug, slug }: DemoCatalogProduct) {
  return `/catalog/${categorySlug}/${slug}` as const;
}

function DemoProductCard({ product }: { product: DemoCatalogProduct }) {
  const href = demoProductHref(product);
  const meta = demoListingMeta(product);

  return (
    <article className="card product-card" data-demo-product>
      <div className="card-media-wrap">
        <Link
          href={href}
          className="card__visual card__visual-link"
          tabIndex={-1}
          aria-hidden="true"
        >
          <CardImage src={product.imageSrc} alt={product.name} />
        </Link>
        <span className="badge badge--demo card-media-badge">
          Демо-оголошення
        </span>
      </div>
      <div className="card__content">
        <p className="card__eyebrow">
          {artisanListingTypeLabels[meta.listing_type]}
        </p>
        <h3 className="card__title">
          <Link className="card__title-link" href={href}>
            <span className="card__clamp">{product.name}</span>
          </Link>
        </h3>
        <CardPrice
          price={formatListingPrice(meta) ?? formatHryvnia(product.priceUah)}
        />
        <p className="card-maker-row">
          <MakerAvatar name={product.provider.name} />
          <span className="card__clamp">{product.provider.name}</span>
        </p>
      </div>
    </article>
  );
}

/** Demo cards keep their «Демо-оголошення» badge and have no order actions. */
function DemoProductsSection({
  products,
  title = "Демо-оголошення",
}: {
  products: DemoCatalogProduct[];
  title?: string;
}) {
  if (products.length === 0) return null;

  return (
    <section
      aria-labelledby="demo-products-title"
      data-demo-products
      className="showcase-stack showcase-demo-section"
    >
      <div>
        <p className="section-heading__eyebrow">Демо</p>
        <h2 id="demo-products-title">{title}</h2>
      </div>
      <p>{DEMO_NOTICE}</p>
      <div className="content-grid showcase-grid">
        {products.map((product) => (
          <DemoProductCard
            key={`${product.categorySlug}-${product.slug}`}
            product={product}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * Deterministic home highlights: one demo per canonical category per sweep,
 * alternating the preferred type by category parity (even categories lead
 * with a product, odd with a service), capped at `limit`. With the default
 * limit of 12 this covers every category once, half products / half services.
 */
function pickHomeDemoProducts(
  products: DemoCatalogProduct[],
  limit = 12,
): DemoCatalogProduct[] {
  const picked: DemoCatalogProduct[] = [];
  const used = new Set<string>();
  let progressed = true;
  while (picked.length < limit && progressed) {
    progressed = false;
    for (const [
      index,
      { value: categorySlug },
    ] of vendorCategoryOptions.entries()) {
      if (picked.length >= limit) break;
      const preferred =
        index % 2 === 0
          ? (["product", "service"] as const)
          : (["service", "product"] as const);
      for (const type of preferred) {
        const next = products.find(
          (product) =>
            product.categorySlug === categorySlug &&
            demoListingType(product) === type &&
            !used.has(product.slug),
        );
        if (next) {
          used.add(next.slug);
          picked.push(next);
          progressed = true;
          break;
        }
      }
    }
  }
  return picked;
}

function DemoPeopleSection({ people }: { people: readonly Person[] }) {
  if (people.length === 0) return null;
  return (
    <section
      aria-labelledby="demo-people-title"
      data-demo-people
      className="showcase-stack showcase-demo-section"
    >
      <div>
        <p className="section-heading__eyebrow">Демо</p>
        <h2 id="demo-people-title">Демо-майстри</h2>
      </div>
      <p>{DEMO_NOTICE}</p>
      <div className="content-grid showcase-grid">
        {people.map((person) => (
          <PersonCard key={person.slug} person={person} />
        ))}
      </div>
    </section>
  );
}

/** Profile photo, or neutral initials. Never a listing photo. */
function ArtisanAvatar({ artisan }: { artisan: ShowcaseArtisan }) {
  const profileLink = `/people/${artisan.handle}`;
  return (
    <Link
      href={profileLink}
      className="card__visual card__visual-link person-card__visual"
      tabIndex={-1}
      aria-hidden="true"
    >
      {artisan.photo ? (
        <img
          className="card__image"
          src={photoUrlWithWidth(
            getPublicArtisanPhotoUrl(artisan.handle, artisan.photo.id),
            640,
          )}
          srcSet={photoSrcSet(
            getPublicArtisanPhotoUrl(artisan.handle, artisan.photo.id),
            artisan.photo.width,
          )}
          sizes={CARD_PHOTO_SIZES}
          alt={artisan.name}
          width={artisan.photo.width ?? undefined}
          height={artisan.photo.height ?? undefined}
          loading="lazy"
        />
      ) : (
        <span className="card__visual-label">
          {getArtisanInitials(artisan.name)}
        </span>
      )}
    </Link>
  );
}

function ArtisanCard({
  artisan,
  listings,
}: {
  artisan: ShowcaseArtisan;
  listings: ShowcaseListing[];
}) {
  return (
    <article className="card person-card">
      <ArtisanAvatar artisan={artisan} />
      <div className="card__content">
        {artisan.location ? (
          <p className="card__eyebrow">{artisan.location}</p>
        ) : null}
        <h3 className="card__title">
          <Link className="card__title-link" href={`/people/${artisan.handle}`}>
            <span className="card__clamp">{artisan.name}</span>
          </Link>
        </h3>
        {artisan.summary ? (
          <p className="card__description showcase-clamp">{artisan.summary}</p>
        ) : null}
        <div className="card__meta">
          <span>{positions(listings.length)}</span>
          <RatingPill summary={artisan.rating_summary} />
        </div>
      </div>
    </article>
  );
}

function BetaNotice({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <aside
        className="notice showcase-catalog__beta-notice"
        aria-label="Як це працює"
      >
        <p>
          Бета: виріб або послугу не можна замовити через кошик. Надішліть запит
          майстру зі сторінки позиції; це не створює замовлення. Оплату й
          доставку узгодьте напряму.
        </p>
      </aside>
    );
  }

  return (
    <aside className="notice" aria-label="Як це працює">
      <h2 className="notice__title">Як замовити</h2>
      <p>
        У бета-режимі кошик і онлайн-оплата недоступні. Надішліть запит майстру
        зі сторінки виробу або послуги. Запит не створює замовлення; деталі
        узгодьте напряму.
      </p>
    </aside>
  );
}

export async function ShowcaseHome() {
  const [listings, demoProducts] = await Promise.all([
    getShowcaseListings(),
    getDemoProducts(),
  ]);

  return (
    <>
      <section className="page-section page-section--notice">
        <div className="page-shell">
          <BetaNotice />
        </div>
      </section>
      <section className="page-section" aria-label="Нові позиції">
        <div className="page-shell">
          <SectionHeading
            eyebrow="Каталог"
            title="Нове від майстрів"
            actionHref="/catalog"
            actionLabel="Відкрити каталог"
          />
          {listings ? (
            <ListingGrid listings={listings.slice(0, 6)} />
          ) : (
            <Unavailable />
          )}
        </div>
      </section>
      {listings?.length ? (
        <section
          className="page-section page-section--muted"
          aria-label="Майстри"
        >
          <div className="page-shell">
            <SectionHeading
              eyebrow="Майстри"
              title="Хто це створює"
              actionHref="/people"
              actionLabel="Усі майстри"
            />
            {(() => {
              const makers = getShowcaseArtisans(listings).slice(0, 3);
              return (
                <div
                  className={`content-grid showcase-grid showcase-makers showcase-makers--count-${makers.length}`}
                >
                  {makers.map((entry) => (
                    <ArtisanCard key={entry.artisan.handle} {...entry} />
                  ))}
                </div>
              );
            })()}
          </div>
        </section>
      ) : null}
      {demoProducts.length > 0 ? (
        <section className="page-section" aria-label="Приклади оголошень">
          <div className="page-shell">
            <DemoProductsSection
              products={pickHomeDemoProducts(demoProducts)}
              title="Приклади оголошень"
            />
          </div>
        </section>
      ) : null}
    </>
  );
}

export async function ShowcaseCatalog({
  category,
  query = "",
  type,
  sort = "new",
}: {
  category?: string;
  query?: string;
  type?: "product" | "service" | undefined;
  sort?: CatalogSort;
}) {
  const label = category ? getCategoryLabel(category) : null;
  if (category && !label) notFound();

  const [listings, demoProducts] = await Promise.all([
    getShowcaseListings(),
    getDemoProducts(),
  ]);
  const normalizedQuery = normalizeCatalogSearchTerm(query);
  const ratingOf = (listing: ShowcaseListing) =>
    listing.rating_summary?.review_count
      ? listing.rating_summary.average_rating
      : null;
  const visibleListings = sortCatalogListings(
    (listings ?? []).filter(
      (listing) =>
        (!type || listing.listing_type === type) &&
        (!category || listing.category_slug === category) &&
        matchesCatalogSearch(
          normalizedQuery,
          `${listing.title} ${listing.description} ${listing.artisan.name}`,
        ),
    ),
    sort,
    {
      price: (listing) => {
        const { priceUah, priceOnRequest } = getSavedListingPrice(listing);
        return priceOnRequest ? null : priceUah;
      },
      rating: ratingOf,
    },
  );
  const sortOptions = catalogSortOptions
    .filter(
      ({ value }) =>
        value !== "rating" ||
        sort === "rating" ||
        visibleListings.some((listing) => ratingOf(listing) !== null),
    )
    .map((option) => ({
      ...option,
      href: catalogCategoryHref(category, query, type, option.value),
    }));
  // Chips show only categories with real listings of the selected offer type,
  // plus the open one. The search text does not change them, so the way out of
  // a no-result search stays visible.
  const typeScopedListings = (listings ?? []).filter(
    (listing) => !type || listing.listing_type === type,
  );
  const categories = vendorCategoryOptions
    .map(({ value, label: name }) => ({
      value,
      name: shortCategoryLabels[value] ?? name,
      count: typeScopedListings.filter(
        ({ category_slug }) => category_slug === value,
      ).length,
    }))
    .filter(({ value, count }) => count > 0 || value === category);
  // Demo examples follow the same category/type scope as real listings.
  // They stay hidden while a search query is present, so search results
  // remain real-only (previous behaviour, kept deliberately).
  const visibleDemoProducts = demoProducts.filter((product) => {
    if (category && product.categorySlug !== category) return false;
    if (type && demoListingType(product) !== type) return false;
    return true;
  });

  return (
    <section className="page-section page-section--spacious showcase-catalog">
      <div className="page-shell showcase-stack">
        <div className="page-intro showcase-catalog__intro">
          <h1>{label ?? "Вироби та послуги майстрів"}</h1>
        </div>
        <CatalogSearch query={query} type={type} sort={sort} />
        <nav className="showcase-catalog__category-nav" aria-label="Категорії">
          <ul className="chip-list">
            <li>
              <Link
                className="chip"
                href={catalogCategoryHref(undefined, query, type, sort)}
                aria-current={category ? undefined : "page"}
              >
                {`Усі (${typeScopedListings.length})`}
              </Link>
            </li>
            {categories.map(({ value, name, count }) => (
              <li key={value}>
                <Link
                  className="chip"
                  href={catalogCategoryHref(value, query, type, sort)}
                  aria-current={category === value ? "page" : undefined}
                >
                  {`${name} (${count})`}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="Тип пропозиції">
          <ul className="chip-list">
            {(
              [
                [undefined, "Усі типи"],
                ["product", "Вироби"],
                ["service", "Послуги"],
              ] as const
            ).map(([value, name]) => (
              <li key={name}>
                <Link
                  className="chip"
                  href={catalogCategoryHref(category, query, value, sort)}
                  aria-current={type === value ? "page" : undefined}
                >
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {listings ? (
          <>
            <h2 className="visually-hidden">Позиції майстрів</h2>
            <div className="showcase-catalog__toolbar">
              <p
                className="showcase-result-count"
                role="status"
                aria-live="polite"
              >
                {normalizedQuery
                  ? `Знайдено: ${visibleListings.length}`
                  : positions(visibleListings.length)}
              </p>
              {normalizedQuery && visibleListings.length > 0 ? (
                <Link
                  className="text-link"
                  href={catalogCategoryHref(category, "", type, sort)}
                >
                  Очистити пошук
                </Link>
              ) : null}
              {visibleListings.length > 1 ? (
                <CatalogSortSelect current={sort} options={sortOptions} />
              ) : null}
            </div>
            {visibleListings.length > 0 ? (
              <ListingGrid
                listings={visibleListings}
                returnTo={catalogCategoryHref(category, query, type, sort)}
                firstScreen
              />
            ) : (
              <EmptyState
                title={
                  normalizedQuery
                    ? "За цим запитом позицій не знайдено"
                    : "Поки немає відповідних позицій"
                }
                description={
                  normalizedQuery
                    ? "Змініть слова, очистіть пошук або оберіть категорію вище."
                    : "Оберіть інший тип пропозиції або категорію."
                }
                {...(normalizedQuery
                  ? {
                      href: catalogCategoryHref(
                        category,
                        "",
                        type,
                        sort,
                      ) as `/${string}`,
                      linkLabel: "Очистити пошук",
                    }
                  : {})}
              />
            )}
          </>
        ) : (
          <Unavailable />
        )}
        <BetaNotice compact />
        {!normalizedQuery && visibleDemoProducts.length > 0 ? (
          <details className="showcase-demo-disclosure" data-demo-disclosure>
            <summary>
              Переглянути приклади ({visibleDemoProducts.length})
            </summary>
            <DemoProductsSection
              products={visibleDemoProducts}
              title={category ? "Приклади у цій категорії" : "Демо-оголошення"}
            />
          </details>
        ) : null}
      </div>
    </section>
  );
}

export async function ShowcaseListingView({
  category,
  id,
  returnTo,
  serviceReviews,
}: {
  category: string;
  id: string;
  returnTo?: string | undefined;
  serviceReviews?: PublicServiceReviewsData | null | undefined;
}) {
  const listings = await getShowcaseListings();
  if (!listings) {
    return (
      <section className="page-section page-section--spacious">
        <div className="page-shell">
          <Unavailable />
        </div>
      </section>
    );
  }
  const listing = listings.find(
    (item) => item.id === id && item.category_slug === category,
  );
  if (!listing) notFound();

  const { artisan } = listing;
  const savedPrice = getSavedListingPrice(listing);
  const ratingSummary =
    serviceReviews?.rating_summary ?? listing.rating_summary;
  const details = [
    ["Формат", formatListingServiceFormats(listing)],
    ["Тривалість", listing.listing_type === "service" ? listing.duration : ""],
    ["Участь", formatListingParticipation(listing)],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));

  return (
    <article className="page-section page-section--spacious">
      <div className="page-shell">
        <p>
          <Link
            className="text-link"
            href={catalogReturnHref(returnTo, category)}
          >
            ←{" "}
            {returnTo?.includes("?q=")
              ? "До результатів пошуку"
              : getCategoryLabel(category)}
          </Link>
        </p>
        <div
          className={`${styles["listingLayout"]} product-detail-layout`}
          data-listing-detail
        >
          <div className={styles["gallery"]}>
            <ListingGallery
              listing={{
                id: listing.id,
                title: listing.title,
                media: listing.media,
              }}
            />
          </div>
          <header className={styles["listingIntro"]}>
            <p className="card__eyebrow">
              {artisanListingTypeLabels[listing.listing_type]}
            </p>
            <h1>{listing.title}</h1>
            <p className="showcase-price">{savedPrice.priceLabel}</p>
            {ratingSummary && ratingSummary.review_count >= 1 ? (
              <p className="showcase-rating">
                <RatingPill summary={ratingSummary} />
              </p>
            ) : null}
            <div className={`card-maker-row ${styles["maker"]}`}>
              <MakerAvatar
                name={artisan.name}
                photo={artisan.photo}
                handle={artisan.handle}
              />
              <div>
                <Link className="text-link" href={`/people/${artisan.handle}`}>
                  {artisan.name}
                </Link>
                {artisan.location ? <p>{artisan.location}</p> : null}
              </div>
            </div>
            <div className={styles["introActions"]}>
              <InquiryBar
                price={savedPrice.priceLabel}
                targetId="showcase-inquiry"
              />
              <SaveButton
                showLabel
                priceOnRequest={savedPrice.priceOnRequest}
                priceLabel={savedPrice.priceLabel}
                isShowcase
                product={{
                  id: listing.id,
                  slug: listing.id,
                  categorySlug: listing.category_slug,
                  name: listing.title,
                  description: listing.description,
                  priceUah: savedPrice.priceUah,
                  provider: {
                    handle: artisan.handle,
                    name: artisan.name,
                    region: artisan.location ?? undefined,
                  },
                  isSynthetic: false,
                }}
              />
            </div>
          </header>

          <div
            className={`${styles["detailInfo"]} product-detail-info showcase-stack`}
          >
            {details.length > 0 ? (
              <dl className="data-list">
                {details.map(([term, value]) => (
                  <div className="data-list__item" key={term}>
                    <dt className="data-list__label">{term}</dt>
                    <dd className="data-list__value">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <p className="showcase-text">{listing.description}</p>
            <WorkshopContacts contacts={listing.artisan.public_contacts} />
            <div
              id="showcase-inquiry"
              tabIndex={-1}
              className={styles["inquiryTarget"]}
            >
              <InquiryForm
                listingId={listing.id}
                priceUah={listing.price_uah}
                variants={listing.price_variants ?? []}
              />
            </div>
          </div>
        </div>
        <PublicServiceReviewsSection
          serviceReviews={serviceReviews}
          fallbackSummary={listing.rating_summary}
        />
      </div>
    </article>
  );
}

export async function ShowcasePeople() {
  const listings = await getShowcaseListings();
  const artisans = getShowcaseArtisans(listings ?? []);

  return (
    <section className="page-section page-section--spacious showcase-people-section">
      <div className="page-shell showcase-stack">
        <div className="page-intro">
          <p className="page-intro__eyebrow">Майстри</p>
          <h1>Майстри ЛАЙФ</h1>
        </div>
        {!listings ? (
          <Unavailable />
        ) : artisans.length > 0 ? (
          <div className="content-grid showcase-grid">
            {artisans.map((entry) => (
              <ArtisanCard key={entry.artisan.handle} {...entry} />
            ))}
          </div>
        ) : (
          <EmptyState
            title="Майстрів поки немає"
            description="Перші майстри вже готують свої сторінки."
          />
        )}
        <DemoPeopleSection people={fixturePeople} />
      </div>
    </section>
  );
}

export async function ShowcaseArtisanView({ handle }: { handle: string }) {
  const listings = await getShowcaseListings();
  const entry = getShowcaseArtisans(listings ?? []).find(
    ({ artisan }) => artisan.handle === handle,
  );
  if (listings && !entry) notFound();

  return (
    <section className="page-section page-section--spacious showcase-people-section">
      <div className="page-shell showcase-stack">
        {entry ? (
          <>
            <div className="page-intro">
              <div className="artisan-profile-photo__preview">
                {entry.artisan.photo ? (
                  <img
                    className="artisan-profile-photo__image"
                    src={photoUrlWithWidth(
                      getPublicArtisanPhotoUrl(
                        entry.artisan.handle,
                        entry.artisan.photo.id,
                      ),
                      480,
                    )}
                    alt={`Фото майстра: ${entry.artisan.name}`}
                    width={entry.artisan.photo.width ?? undefined}
                    height={entry.artisan.photo.height ?? undefined}
                  />
                ) : (
                  <span
                    className="artisan-profile-photo__placeholder"
                    aria-hidden="true"
                  >
                    {getArtisanInitials(entry.artisan.name)}
                  </span>
                )}
              </div>
              <p className="page-intro__eyebrow">
                {entry.artisan.location ?? "Майстер"}
              </p>
              <h1>{entry.artisan.name}</h1>
              <p className="showcase-rating">
                <RatingPill summary={entry.artisan.rating_summary} />
              </p>
              {entry.artisan.summary ? (
                <p className="page-intro__lead showcase-text">
                  {entry.artisan.summary}
                </p>
              ) : null}
            </div>
            <WorkshopContacts contacts={entry.artisan.public_contacts} />
            <ListingGrid listings={entry.listings} />
          </>
        ) : (
          <Unavailable />
        )}
      </div>
    </section>
  );
}

export async function ShowcaseDemoListingView({
  category,
  id,
}: {
  category: string;
  id: string;
}) {
  const demoProducts = await getDemoProducts();
  const product = demoProducts.find(
    (item) => item.slug === id && item.categorySlug === category,
  );
  if (!product) notFound();

  const meta = demoListingMeta(product);
  const serviceDetails: Array<[string, string]> = [
    ["Тип", artisanListingTypeLabels[meta.listing_type]],
    ["Формат", formatListingServiceFormats(meta)],
    [
      "Тривалість",
      meta.listing_type === "service" ? (product.duration ?? "") : "",
    ],
    ["Участь", formatListingParticipation(meta)],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));

  return (
    <article className="page-section page-section--spacious">
      <div className="page-shell">
        <p>
          <Link
            className="text-link showcase-back-link"
            href={`/catalog/${category}`}
          >
            Повернутися до каталогу
          </Link>
        </p>
        <div className="product-detail-layout">
          <div className="product-detail-media">
            {product.imageSrc ? (
              <img src={product.imageSrc} alt={product.name} loading="eager" />
            ) : (
              <div className="card__image-fallback">Фото ще немає</div>
            )}
          </div>

          <div className="product-detail-info showcase-stack">
            <div>
              <p className="card__eyebrow">Демо · приклад</p>
              <h1>{product.name}</h1>
              <p>{product.provider.name}</p>
            </div>
            <p className="showcase-price">
              {formatListingPrice(meta) ?? formatHryvnia(product.priceUah)}
            </p>
            {serviceDetails.length > 0 ? (
              <dl className="data-list">
                {serviceDetails.map(([term, value]) => (
                  <div className="data-list__item" key={term}>
                    <dt className="data-list__label">{term}</dt>
                    <dd className="data-list__value">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <p className="showcase-text">{product.description}</p>
            <p>
              <span className="badge badge--demo">Демо-оголошення</span>
            </p>
            <aside className="notice notice--warning" aria-label="Демо">
              <h2 className="notice__title">Демо-оголошення</h2>
              <p>{DEMO_NOTICE}</p>
            </aside>
          </div>
        </div>
      </div>
    </article>
  );
}
