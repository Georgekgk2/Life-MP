import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  CatalogBrowser,
  DemoCatalogNote,
  EmptyState,
  SectionHeading,
} from "@/components";
import { getCatalogSnapshot, resolveCatalogView } from "@/catalog/server";
import { getCategoryLabel, isShowcaseEnabled } from "@/showcase/server";
import { firstParam, parseCatalogSort } from "@/showcase/catalog-navigation";
import { ShowcaseCatalog } from "@/showcase/views";
import { categories as fixtureCategories } from "@/fixtures";

export const dynamic = "force-dynamic";

type CategoryPageProps = Readonly<{
  params: Promise<{
    category: string;
  }>;
}>;

export function generateStaticParams() {
  const source = process.env["CATALOG_SOURCE"] || "fixtures";
  if (source === "fixtures") {
    return fixtureCategories.map((category) => ({ category: category.slug }));
  }
  return [];
}

export async function generateMetadata({
  params,
}: CategoryPageProps): Promise<Metadata> {
  const { category: categorySlug } = await params;
  if (isShowcaseEnabled()) {
    return { title: getCategoryLabel(categorySlug) ?? "Каталог" };
  }
  const catalogView = resolveCatalogView(await getCatalogSnapshot());

  if (catalogView.kind === "unavailable") {
    throw new Error(
      "CATALOG_UNAVAILABLE: Medusa catalog service is unreachable or not configured",
    );
  }

  const category = catalogView.snapshot.categories.find(
    ({ slug }) => slug === categorySlug,
  );

  if (!category) {
    notFound();
  }

  return {
    title: `${category.name} — тематична добірка`,
    description: category.description,
  };
}

export default async function CategoryPage({
  params,
  searchParams,
}: CategoryPageProps & {
  searchParams?: Promise<{
    q?: string | string[];
    type?: string;
    sort?: string;
  }>;
}) {
  const { category: categorySlug } = await params;
  const { q, type, sort } = (await searchParams) ?? {};
  const listingType =
    type === "product" || type === "service" ? type : undefined;
  if (isShowcaseEnabled()) {
    return (
      <ShowcaseCatalog
        category={categorySlug}
        query={firstParam(q)}
        type={listingType}
        sort={parseCatalogSort(sort)}
      />
    );
  }

  const catalogView = resolveCatalogView(await getCatalogSnapshot());

  if (catalogView.kind === "unavailable") {
    throw new Error(
      "CATALOG_UNAVAILABLE: Medusa catalog service is unreachable or not configured",
    );
  }

  const isDemoCatalogFallback = catalogView.origin === "demo-fixtures";
  const category = catalogView.snapshot.categories.find(
    ({ slug }) => slug === categorySlug,
  );

  if (!category) {
    notFound();
  }

  const categoryProducts = catalogView.snapshot.products.filter(
    (product) => product.categorySlug === category.slug,
  );

  return (
    <>
      <section className="page-section page-section--spacious">
        <div className="page-shell">
          <div className="page-intro">
            <p className="page-intro__eyebrow">Тематична добірка</p>
            <h1>{category.name}</h1>
            <p className="page-intro__lead">{category.description}</p>
            <p>
              <Link href="/catalog">Повернутися до всіх добірок</Link>
            </p>
          </div>
          <aside className="notice" aria-label="Статус матеріалів">
            <h2 className="notice__title">Матеріали тільки для огляду</h2>
            <p>
              Це відфільтрований перелік у демонстраційному прототипі. Жодної
              покупки, резервування чи оформлення тут немає.
            </p>
          </aside>
        </div>
      </section>

      <section
        className="page-section--tint"
        aria-label={`Матеріали: ${category.name}`}
      >
        <div className="page-shell">
          <SectionHeading
            eyebrow="Матеріали"
            title={`Усі матеріали напряму «${category.name}»`}
            description="Використовуйте пошук та фільтри нижче для звуження переліку."
          />
          {isDemoCatalogFallback ? <DemoCatalogNote /> : null}
          {categoryProducts.length > 0 ? (
            <CatalogBrowser
              categories={catalogView.snapshot.categories}
              products={categoryProducts}
              initialCategorySlug={category.slug}
            />
          ) : (
            <EmptyState
              title="У цій добірці поки немає матеріалів"
              description="Оберіть інший напрям, щоб продовжити знайомство з прототипом."
              href="/catalog"
              linkLabel="До всіх добірок"
            />
          )}
        </div>
      </section>
    </>
  );
}
