import type { Person, StorefrontCatalogProduct } from "@life/types";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CardImage } from "@/components/card-image";
import { WorkshopContacts } from "@/components/workshop-contacts";
import { EmptyState } from "@/components/empty-state";
import { PersonCard } from "@/components/person-card";
import { SectionHeading } from "@/components/section-heading";
import { getCatalogSnapshot } from "@/catalog/server";
import { people as fixturePeople } from "@/fixtures";
import {
  formatListingParticipation,
  formatListingPrice,
  formatListingServiceFormats,
} from "@/lib/artisan-listing-display";
import { formatHryvnia } from "@/formatters";
import { artisanListingTypeLabels } from "@/schema/artisan-cabinet";
import { vendorCategoryOptions } from "@/schema/vendor-product";
import { CatalogSearch } from "./catalog-search";
import {
  catalogCategoryHref,
  catalogReturnHref,
  normalizeCatalogSearchTerm,
} from "./catalog-navigation";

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

function ListingCard({
  listing,
  returnTo,
}: {
  listing: ShowcaseListing;
  returnTo?: string | undefined;
}) {
  const href = listingHref(listing);
  const cover = listing.media[0];
  const formats = formatListingServiceFormats(listing);

  return (
    <article className="card product-card">
      <Link
        href={returnTo ? `${href}?from=${encodeURIComponent(returnTo)}` : href}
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
          <Link
            className="card__title-link"
            href={
              returnTo ? `${href}?from=${encodeURIComponent(returnTo)}` : href
            }
          >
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

function ListingGrid({
  listings,
  returnTo,
  query,
}: {
  listings: ShowcaseListing[];
  returnTo?: string | undefined;
  query?: string;
}) {
  return listings.length > 0 ? (
    <div className="content-grid showcase-grid">
      {listings.map((listing) => (
        <ListingCard key={listing.id} listing={listing} returnTo={returnTo} />
      ))}
    </div>
  ) : (
    <EmptyState
      title={
        query ? "За цим запитом позицій не знайдено" : "Тут поки немає позицій"
      }
      description={
        query
          ? "Змініть назву або ім’я майстерні, або очистьте пошук."
          : "Майстри вже готують нові вироби та послуги. Зазирніть трохи згодом."
      }
    />
  );
}

/** Demo-only fixtures shown below the real approved listings. */
export const DEMO_NOTICE =
  "Демо-оголошення — приклади для перегляду структури вітрини. Це не реальні товари майстрів, замовлення та оплата недоступні. Приберемо їх перед комерційним запуском.";

/**
 * Fixture products come from the catalog snapshot and are always synthetic.
 * A missing or unavailable snapshot never breaks the real showcase.
 */
export async function getDemoProducts(): Promise<StorefrontCatalogProduct[]> {
  const result = await getCatalogSnapshot().catch(() => null);
  if (!result || result.kind !== "ready") return [];
  return result.snapshot.products.filter((product) => product.isSynthetic);
}

function demoProductHref({ categorySlug, slug }: StorefrontCatalogProduct) {
  return `/catalog/${categorySlug}/${slug}` as const;
}

function DemoProductCard({ product }: { product: StorefrontCatalogProduct }) {
  const href = demoProductHref(product);

  return (
    <article className="card product-card" data-demo-product>
      <Link
        href={href}
        className="card__visual card__visual-link"
        tabIndex={-1}
        aria-hidden="true"
      >
        <CardImage src={product.imageSrc} alt="" />
      </Link>
      <div className="card__content">
        <p className="card__eyebrow">Демо · приклад</p>
        <h3 className="card__title">
          <Link className="card__title-link" href={href}>
            {product.name}
          </Link>
        </h3>
        <p className="card__description showcase-clamp">
          {product.description}
        </p>
        <div className="card__meta">
          <strong>{formatHryvnia(product.priceUah)}</strong>
          <span>{product.provider.name}</span>
        </div>
        <p>
          <span className="badge badge--demo">Демо-оголошення</span>
        </p>
      </div>
    </article>
  );
}

function DemoProductsSection({
  products,
  title = "Демо-оголошення",
}: {
  products: StorefrontCatalogProduct[];
  title?: string;
}) {
  if (products.length === 0) return null;

  return (
    <section className="showcase-stack" aria-label={title} data-demo-products>
      <SectionHeading eyebrow="Демо" title={title} description={DEMO_NOTICE} />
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

function DemoPeopleSection({ people }: { people: readonly Person[] }) {
  return (
    <section
      className="showcase-stack"
      aria-label="Демо-майстри"
      data-demo-people
    >
      <SectionHeading
        eyebrow="Демо"
        title="Демо-майстри"
        description={DEMO_NOTICE}
      />
      <div className="content-grid showcase-grid">
        {people.map((person) => (
          <PersonCard key={person.slug} person={person} />
        ))}
      </div>
    </section>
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
      {demoProducts.length > 0 ? (
        <div className="page-section page-section--muted">
          <div className="page-shell">
            <DemoProductsSection products={demoProducts.slice(0, 4)} />
          </div>
        </div>
      ) : null}
      <div className="page-section">
        <div className="page-shell">
          <DemoPeopleSection people={fixturePeople.slice(0, 3)} />
        </div>
      </div>
    </>
  );
}

export async function ShowcaseCatalog({
  category,
  query = "",
}: {
  category?: string;
  query?: string;
}) {
  const label = category ? getCategoryLabel(category) : null;
  if (category && !label) notFound();

  const [listings, demoProducts] = await Promise.all([
    getShowcaseListings(),
    getDemoProducts(),
  ]);
  const normalizedQuery = normalizeCatalogSearchTerm(query);
  const visibleListings = (listings ?? []).filter((listing) => {
    if (category && listing.category_slug !== category) return false;
    if (!normalizedQuery) return true;
    return normalizeCatalogSearchTerm(
      `${listing.title} ${listing.description} ${listing.artisan.name}`,
    ).includes(normalizedQuery);
  });
  const visibleDemoProducts = category
    ? demoProducts.filter(({ categorySlug }) => categorySlug === category)
    : demoProducts;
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
        <CatalogSearch
          query={query}
          clearHref={category ? `/catalog/${category}` : "/catalog"}
        />
        {categories.length > 0 ? (
          <nav aria-label="Категорії">
            <ul className="chip-list">
              <li>
                <Link
                  className="chip"
                  href={catalogCategoryHref(undefined, query)}
                  aria-current={category ? undefined : "page"}
                >
                  Усі ({listings?.length ?? 0})
                </Link>
              </li>
              {categories.map(({ value, label: name, count }) => (
                <li key={value}>
                  <Link
                    className="chip"
                    href={catalogCategoryHref(value, query)}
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
          <>
            <SectionHeading
              eyebrow="Реальні оголошення"
              title={
                category
                  ? "Схвалені позиції в цій категорії"
                  : "Схвалені позиції майстрів"
              }
              description="Ці позиції опублікували реальні майстри. Можна надіслати запит напряму."
            />
            <ListingGrid
              listings={visibleListings}
              query={query}
              returnTo={catalogCategoryHref(category, query)}
            />
          </>
        ) : (
          <Unavailable />
        )}
        {normalizedQuery ? null : (
          <DemoProductsSection products={visibleDemoProducts} />
        )}
      </div>
    </section>
  );
}

export async function ShowcaseListingView({
  category,
  id,
  returnTo,
}: {
  category: string;
  id: string;
  returnTo?: string | undefined;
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
              <dl
                className="data-list showcase-variants"
                aria-label="Варіанти та ціни"
              >
                {listing.price_variants.map(
                  ({ label, price_uah, description }, index) => (
                    <div className="data-list__item" key={index}>
                      <dt className="data-list__label">{label}</dt>
                      <dd className="data-list__value">
                        {formatHryvnia(price_uah)}
                        {description?.trim() ? (
                          <span className="artisan-cabinet__variant-description">
                            {description.trim()}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                  ),
                )}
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
            <WorkshopContacts contacts={listing.artisan.public_contacts} />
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

  return (
    <article className="page-section page-section--spacious">
      <div className="page-shell">
        <p>
          <Link className="text-link" href={`/catalog/${category}`}>
            ← {getCategoryLabel(category) ?? category}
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
            <p className="showcase-price">{formatHryvnia(product.priceUah)}</p>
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
