import Link from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { SectionHeading } from "@/components/section-heading";
import {
  formatListingParticipation,
  formatListingPrice,
  formatListingServiceFormats,
} from "@/lib/artisan-listing-display";
import { formatHryvnia } from "@/formatters";
import { artisanListingTypeLabels } from "@/schema/artisan-cabinet";
import { vendorCategoryOptions } from "@/schema/vendor-product";

import { InquiryForm } from "./inquiry-form";
import {
  getCategoryLabel,
  getShowcaseArtisans,
  getShowcaseListings,
  type ShowcaseArtisan,
  type ShowcaseListing,
} from "./server";

/** Categories where a service or product can be mistaken for treatment. */
const WELLNESS_CATEGORIES = ["tilesni-praktyky", "krasa-i-dohliad"];

function listingHref({ category_slug, id }: ShowcaseListing) {
  return `/catalog/${category_slug}/${id}` as const;
}

function photoSrc(listing: ShowcaseListing, photoId: string) {
  return `/showcase/api/listings/${listing.id}/media/${photoId}`;
}

function plural(count: number, one: string, few: string, many: string) {
  const rule = new Intl.PluralRules("uk-UA").select(count);
  return `${count} ${rule === "one" ? one : rule === "few" ? few : many}`;
}

const positions = (count: number) =>
  plural(count, "позиція", "позиції", "позицій");

function Unavailable() {
  return (
    <aside className="notice notice--warning" role="status">
      <h2 className="notice__title">Каталог тимчасово недоступний</h2>
      <p>Будь ласка, спробуйте ще раз за кілька хвилин.</p>
    </aside>
  );
}

function ListingCard({ listing }: { listing: ShowcaseListing }) {
  const href = listingHref(listing);
  const cover = listing.media[0];
  const formats = formatListingServiceFormats(listing);

  return (
    <article className="card product-card">
      <Link
        href={href}
        className="card__visual card__visual-link"
        tabIndex={-1}
        aria-hidden="true"
      >
        {cover ? (
          <img
            className="card__image"
            src={photoSrc(listing, cover.id)}
            alt=""
            loading="lazy"
          />
        ) : (
          <span className="card__image-fallback">Фото ще немає</span>
        )}
      </Link>
      <div className="card__content">
        <p className="card__eyebrow">
          {artisanListingTypeLabels[listing.listing_type]}
          {formats ? ` · ${formats}` : ""}
        </p>
        <h3 className="card__title">
          <Link className="card__title-link" href={href}>
            {listing.title}
          </Link>
        </h3>
        <p className="card__description showcase-clamp">
          {listing.description}
        </p>
        <div className="card__meta">
          <strong>{formatListingPrice(listing) ?? "Ціна за запитом"}</strong>
          <Link
            className="text-link"
            href={`/people/${listing.artisan.handle}`}
          >
            {listing.artisan.name}
          </Link>
        </div>
      </div>
    </article>
  );
}

function ListingGrid({ listings }: { listings: ShowcaseListing[] }) {
  return listings.length > 0 ? (
    <div className="content-grid showcase-grid">
      {listings.map((listing) => (
        <ListingCard key={listing.id} listing={listing} />
      ))}
    </div>
  ) : (
    <EmptyState
      title="Тут поки немає позицій"
      description="Майстри вже готують нові вироби та послуги. Зазирніть трохи згодом."
    />
  );
}

function ArtisanCard({
  artisan,
  listings,
}: {
  artisan: ShowcaseArtisan;
  listings: ShowcaseListing[];
}) {
  const photo = listings.find(({ media }) => media.length > 0);
  return (
    <article className="card person-card">
      {photo ? (
        <Link
          href={`/people/${artisan.handle}`}
          className="card__visual card__visual-link"
          tabIndex={-1}
          aria-hidden="true"
        >
          <img
            className="card__image"
            src={photoSrc(photo, photo.media[0]!.id)}
            alt=""
            loading="lazy"
          />
        </Link>
      ) : null}
      <div className="card__content">
        {artisan.location ? (
          <p className="card__eyebrow">{artisan.location}</p>
        ) : null}
        <h3 className="card__title">
          <Link className="card__title-link" href={`/people/${artisan.handle}`}>
            {artisan.name}
          </Link>
        </h3>
        {artisan.summary ? (
          <p className="card__description showcase-clamp">{artisan.summary}</p>
        ) : null}
        <div className="card__meta">
          <span>{positions(listings.length)}</span>
        </div>
      </div>
    </article>
  );
}

function BetaNotice() {
  return (
    <aside className="notice" aria-label="Як це працює">
      <h2 className="notice__title">Як замовити</h2>
      <p>
        ЛАЙФ працює в бета-режимі, без онлайн-оплати. Оберіть позицію та
        напишіть майстру: деталі, оплату й доставку ви узгоджуєте напряму.
      </p>
    </aside>
  );
}

export async function ShowcaseHome() {
  const listings = await getShowcaseListings();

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
            <div className="content-grid showcase-grid">
              {getShowcaseArtisans(listings)
                .slice(0, 3)
                .map((entry) => (
                  <ArtisanCard key={entry.artisan.handle} {...entry} />
                ))}
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}

export async function ShowcaseCatalog({ category }: { category?: string }) {
  const label = category ? getCategoryLabel(category) : null;
  if (category && !label) notFound();

  const listings = await getShowcaseListings();
  const categories = vendorCategoryOptions
    .map((option) => ({
      ...option,
      count: (listings ?? []).filter(
        ({ category_slug }) => category_slug === option.value,
      ).length,
    }))
    .filter(({ count }) => count > 0);

  return (
    <section className="page-section page-section--spacious">
      <div className="page-shell showcase-stack">
        <div className="page-intro">
          <p className="page-intro__eyebrow">Каталог</p>
          <h1>{label ?? "Вироби та послуги майстрів"}</h1>
        </div>
        <BetaNotice />
        {categories.length > 0 ? (
          <nav aria-label="Категорії">
            <ul className="chip-list">
              <li>
                <Link
                  className="chip"
                  href="/catalog"
                  aria-current={category ? undefined : "page"}
                >
                  Усі ({listings?.length ?? 0})
                </Link>
              </li>
              {categories.map(({ value, label: name, count }) => (
                <li key={value}>
                  <Link
                    className="chip"
                    href={`/catalog/${value}`}
                    aria-current={category === value ? "page" : undefined}
                  >
                    {name} ({count})
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        {listings ? (
          <ListingGrid
            listings={
              category
                ? listings.filter(
                    ({ category_slug }) => category_slug === category,
                  )
                : listings
            }
          />
        ) : (
          <Unavailable />
        )}
      </div>
    </section>
  );
}

export async function ShowcaseListingView({
  category,
  id,
}: {
  category: string;
  id: string;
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
  const details = [
    ["Формат", formatListingServiceFormats(listing)],
    ["Тривалість", listing.listing_type === "service" ? listing.duration : ""],
    ["Участь", formatListingParticipation(listing)],
    ["Де", artisan.location],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));

  return (
    <article className="page-section page-section--spacious">
      <div className="page-shell">
        <p>
          <Link className="text-link" href={`/catalog/${category}`}>
            ← {getCategoryLabel(category)}
          </Link>
        </p>
        <div className="product-detail-layout">
          <div className="product-detail-media showcase-photos">
            {listing.media.length > 0 ? (
              listing.media.map((photo, index) => (
                <img
                  key={photo.id}
                  src={photoSrc(listing, photo.id)}
                  alt={`${listing.title}, фото ${index + 1}`}
                  width={photo.width ?? undefined}
                  height={photo.height ?? undefined}
                  loading={index === 0 ? "eager" : "lazy"}
                />
              ))
            ) : (
              <div className="card__image-fallback">Фото ще немає</div>
            )}
          </div>

          <div className="product-detail-info showcase-stack">
            <div>
              <p className="card__eyebrow">
                {artisanListingTypeLabels[listing.listing_type]}
              </p>
              <h1>{listing.title}</h1>
              <p>
                <Link className="text-link" href={`/people/${artisan.handle}`}>
                  {artisan.name}
                </Link>
              </p>
            </div>
            <p className="showcase-price">
              {formatListingPrice(listing) ?? "Ціна за запитом"}
            </p>
            {listing.price_variants?.length ? (
              <dl className="data-list" aria-label="Варіанти та ціни">
                {listing.price_variants.map(({ label, price_uah }, index) => (
                  <div className="data-list__item" key={index}>
                    <dt className="data-list__label">{label}</dt>
                    <dd className="data-list__value">
                      {formatHryvnia(price_uah)}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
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
            {WELLNESS_CATEGORIES.includes(category) ? (
              <aside className="notice">
                <p>
                  Це не медична послуга чи лікарський засіб. За наявності
                  захворювань спершу порадьтеся з лікарем.
                </p>
              </aside>
            ) : null}
            <InquiryForm listingId={listing.id} />
          </div>
        </div>
      </div>
    </article>
  );
}

export async function ShowcasePeople() {
  const listings = await getShowcaseListings();
  const artisans = getShowcaseArtisans(listings ?? []);

  return (
    <section className="page-section page-section--spacious">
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
    <section className="page-section page-section--spacious">
      <div className="page-shell showcase-stack">
        {entry ? (
          <>
            <div className="page-intro">
              <p className="page-intro__eyebrow">
                {entry.artisan.location ?? "Майстер"}
              </p>
              <h1>{entry.artisan.name}</h1>
              {entry.artisan.summary ? (
                <p className="page-intro__lead showcase-text">
                  {entry.artisan.summary}
                </p>
              ) : null}
            </div>
            <ListingGrid listings={entry.listings} />
          </>
        ) : (
          <Unavailable />
        )}
      </div>
    </section>
  );
}
