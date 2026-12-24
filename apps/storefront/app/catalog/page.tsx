import type { Metadata } from "next";

import {
  CatalogBrowser,
  CategoryCard,
  DemoCatalogNote,
  ProductCard,
  SectionHeading,
} from "@/components";
import { getCatalogSnapshot, resolveCatalogView } from "@/catalog/server";
import { isShowcaseEnabled } from "@/showcase/server";
import { firstParam, parseCatalogSort } from "@/showcase/catalog-navigation";
import { ShowcaseCatalog } from "@/showcase/views";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (isShowcaseEnabled()) {
    return {
      title: "Каталог",
      description: "Вироби та послуги українських майстрів.",
    };
  }
  return {
    title: "Тематичні добірки",
    description:
      "Інформаційний каталог тематичних матеріалів Life-MP у демонстраційному прототипі.",
  };
}

export default async function CatalogPage({
  searchParams,
}: {
  searchParams?: Promise<{
    q?: string | string[];
    type?: string;
    sort?: string;
  }>;
}) {
  const { q, type, sort } = (await searchParams) ?? {};
  const listingType =
    type === "product" || type === "service" ? type : undefined;
  if (isShowcaseEnabled())
    return (
      <ShowcaseCatalog
        query={firstParam(q)}
        type={listingType}
        sort={parseCatalogSort(sort)}
      />
    );

  const catalogView = resolveCatalogView(await getCatalogSnapshot());

  const isCatalogReady = catalogView.kind === "ready";
  const isDemoCatalogFallback =
    catalogView.kind === "ready" && catalogView.origin === "demo-fixtures";
  const categories = isCatalogReady ? catalogView.snapshot.categories : [];
  const products = isCatalogReady ? catalogView.snapshot.products : [];

  return (
    <>
      <section className="page-section page-section--spacious">
        <div className="page-shell">
          <div className="page-intro">
            <p className="page-intro__eyebrow">Каталог</p>
            <h1>Тематичні добірки</h1>
            <p className="page-intro__lead">
              Перегляньте вироби та послуги з цінами у гривнях (₴) або оберіть
              напрям, щоб звузити добірку.
            </p>
          </div>
          <aside className="notice" aria-label="Статус каталогу">
            <h2 className="notice__title">Каталог у демонстраційному режимі</h2>
            <p>
              Ціни та доступність подано для ознайомлення з вітриною. Доступні
              пошук, фільтрація та перегляд кошика; оформлення замовлень і
              реальні оплати вимкнено.
            </p>
          </aside>
        </div>
      </section>

      {!isCatalogReady ? (
        <section
          className="page-section--tint"
          aria-label="Статус доступу до каталогу"
        >
          <div className="page-shell">
            <aside className="notice notice--warning">
              <h2 className="notice__title">Каталог тимчасово недоступний</h2>
              <p>
                Не вдалося завантажити актуальні дані каталогу з сервісу Medusa.
                Будь ласка, перевірте з'єднання або спробуйте пізніше.
              </p>
            </aside>
          </div>
        </section>
      ) : (
        <>
          <section
            className="page-section"
            aria-label="Вибрані вироби та послуги"
          >
            <div className="page-shell">
              {isDemoCatalogFallback ? <DemoCatalogNote /> : null}
              <SectionHeading
                eyebrow="Вітрина"
                title="Вибрані вироби та послуги"
                description="Позиції з цінами у гривнях (₴) — для ознайомлення з демонстраційною вітриною."
              />
              <div className="content-grid content-grid--cards product-grid">
                {products.slice(0, 8).map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
            </div>
          </section>
          <section
            className="page-section--tint"
            aria-label="Категорії каталогу"
          >
            <div className="page-shell">
              <SectionHeading
                eyebrow="Напрями"
                title="Оберіть добірку"
                description="Кожен напрям відкривається окремою сторінкою."
              />
              <div className="content-grid content-grid--cards">
                {categories.map((category) => (
                  <CategoryCard category={category} key={category.id} />
                ))}
              </div>
            </div>
          </section>
          <section className="page-section" aria-label="Усі матеріали каталогу">
            <div className="page-shell">
              <SectionHeading
                eyebrow="Інтерактивний перегляд"
                title="Пошук та фільтрація виробів"
                description="Шукайте за назвою, категорією, майстернею чи характеристиками."
              />
              <CatalogBrowser categories={categories} products={products} />
            </div>
          </section>
        </>
      )}
    </>
  );
}
