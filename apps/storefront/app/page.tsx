import type { Metadata } from "next";
import type { Partner } from "@life/types";
import Link from "next/link";

import {
  CategoryCard,
  DemoCatalogNote,
  EventCard,
  PersonCard,
  ProductCard,
  SectionHeading,
  StoryCard,
} from "@/components";
import { charityProjects, events, partners, people, stories } from "@/fixtures";
import { getCatalogSnapshot, resolveCatalogView } from "@/catalog/server";
import { isShowcaseEnabled } from "@/showcase/server";
import { ShowcaseHome } from "@/showcase/views";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (isShowcaseEnabled()) {
    return {
      title: { absolute: "ЛАЙФ — вироби та послуги українських майстрів" },
      description:
        "Знаходьте вироби й послуги українських майстрів та пишіть їм напряму.",
    };
  }
  return {
    title: "Life-MP — демонстраційна вітрина спільноти",
    description:
      "Демонстраційна вітрина Life-MP: знайомтеся з майстрами, виробами та історіями локальної спільноти.",
  };
}

function HomeHero({ showcase = false }: { showcase?: boolean }) {
  return (
    <section
      className={`hero-section${showcase ? " hero-section--showcase" : ""}`}
      aria-labelledby="hero-title"
    >
      <div className="page-shell hero-section__layout">
        <div className="hero-section__copy page-intro">
          <p className="page-intro__eyebrow">
            {showcase
              ? "ЛАЙФ · маркетплейс майстрів"
              : "Life-MP · локальне поруч"}
          </p>
          <h1 id="hero-title">
            {showcase
              ? "Речі з історією. Майстри поруч."
              : "Речі з історією. Люди, яких хочеться підтримати."}
          </h1>
          <p className="page-intro__lead">
            {showcase
              ? "Знаходьте вироби й послуги українських майстрів, обирайте зручний варіант і домовляйтеся напряму."
              : "Знаходьте українські вироби, знайомтеся з майстрами та долучайтеся до спільноти, що створює тепло навколо."}
          </p>
          <div className="hero-section__actions">
            <Link href="/catalog" className="button button--primary button--lg">
              {showcase ? "Переглянути каталог" : "Переглянути вироби"}
            </Link>
            {showcase ? (
              <Link
                href="/people"
                className="hero-section__text-link text-link"
              >
                Знайти майстра
              </Link>
            ) : (
              <>
                <Link
                  href="/people"
                  className="button button--secondary button--lg"
                >
                  Познайомитися з майстрами
                </Link>
                <Link
                  href="/artisan/register"
                  className="button button--secondary button--lg"
                >
                  Зареєструвати кабінет майстра
                </Link>
              </>
            )}
          </div>
          {showcase ? (
            <ul className="hero-trust">
              <li>
                <span className="hero-trust__icon" aria-hidden="true">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </span>
                Без онлайн-оплати в беті — домовляйтеся напряму
              </li>
              <li>
                <span className="hero-trust__icon" aria-hidden="true">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </span>
                Майстри з України та своїми історіями
              </li>
              <li>
                <span className="hero-trust__icon" aria-hidden="true">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </span>
                Звернення без реєстрації
              </li>
            </ul>
          ) : null}
        </div>
        <div className="hero-section__media">
          <img
            src="/images/hero/hero-marketplace.webp"
            alt="Українські крафтові вироби на дерев’яному столі в горах"
            width="1584"
            height="672"
            fetchPriority="high"
          />
        </div>
      </div>
    </section>
  );
}

export default async function HomePage() {
  if (isShowcaseEnabled()) {
    return (
      <>
        <HomeHero showcase />
        <ShowcaseHome />
      </>
    );
  }

  const catalogView = resolveCatalogView(await getCatalogSnapshot());

  const isCatalogReady = catalogView.kind === "ready";
  const isDemoCatalogFallback =
    catalogView.kind === "ready" && catalogView.origin === "demo-fixtures";
  const categories = isCatalogReady ? catalogView.snapshot.categories : [];
  const products = isCatalogReady ? catalogView.snapshot.products : [];

  return (
    <>
      <HomeHero />

      <section
        className="page-section page-section--notice"
        aria-label="Статус вітрини"
      >
        <div className="page-shell">
          <aside className="notice prototype-disclosure" role="status">
            <div>
              <p className="notice__eyebrow">Статус вітрини</p>
              <h2 className="notice__title">Демонстраційний режим</h2>
              <p>
                У цій версії використано синтетичні дані для перевірки структури
                та інтерфейсу. Каталог, кошик і оформлення працюють у sandbox-
                режимі: оплату, доставку, виплати майстрам і збір даних покупців
                не виконують (контактні дані обробляються лише в анкеті майстра
                за окремою згодою).
              </p>
            </div>
            <Link
              className="button button--secondary button--sm"
              href="/catalog"
            >
              Переглянути вітрину
            </Link>
          </aside>
        </div>
      </section>

      <section
        className="page-section page-section--muted"
        aria-label="Тематичні добірки"
      >
        <div className="page-shell">
          <SectionHeading
            eyebrow="Напрями"
            title="Почніть саме з того, в чому маєте потребу"
            description="Добірки, які допомагають швидко знайти своє."
            actionHref="/catalog"
            actionLabel="Усі категорії"
          />
          {!isCatalogReady ? (
            <aside className="notice notice--warning" role="status">
              <p>Каталог тимчасово недоступний.</p>
            </aside>
          ) : (
            <div className="content-grid content-grid--cards category-grid">
              {categories.map((category) => (
                <CategoryCard category={category} key={category.id} />
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="page-section" aria-label="Популярні вироби">
        <div className="page-shell">
          <SectionHeading
            eyebrow="Вітрина"
            title="Речі, якими варто володіти"
            description="Вибрані крафтові вироби, натуральні смаколики та продукція від майстрів."
            actionHref="/catalog"
            actionLabel="Відкрити каталог"
          />
          {!isCatalogReady ? (
            <aside className="notice notice--warning" role="status">
              <p>Вітрина тимчасово недоступна.</p>
            </aside>
          ) : (
            <>
              {isDemoCatalogFallback ? <DemoCatalogNote compact /> : null}
              <div className="content-grid content-grid--cards product-grid">
                {products.slice(0, 4).map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      <section
        className="page-section page-section--muted"
        aria-label="Люди спільноти"
      >
        <div className="page-shell">
          <SectionHeading
            eyebrow="Майстри"
            title="Ті, хто додає сенсу"
            description="Познайомтеся з людьми, чиї руки та досвіди формують цю спільноту."
            actionHref="/people"
            actionLabel="Усі майстри"
          />
          <div className="content-grid content-grid--wide-cards people-grid">
            {people.slice(0, 3).map((person) => (
              <PersonCard key={person.id} person={person} />
            ))}
          </div>
        </div>
      </section>

      <section className="page-section" aria-label="Найближчі події">
        <div className="page-shell">
          <SectionHeading
            eyebrow="Події"
            title="Зустрічі та спільні моменти"
            description="Календар зустрічей, майстерень і розмов для спільноти."
            actionHref="/events"
            actionLabel="Усі події"
          />
          <div className="content-grid content-grid--wide-cards event-grid">
            {events.slice(0, 3).map((event) => (
              <EventCard event={event} key={event.id} />
            ))}
          </div>
        </div>
      </section>

      <section
        className="page-section page-section--muted"
        aria-label="Історії спільноти"
      >
        <div className="page-shell">
          <SectionHeading
            eyebrow="Історії"
            title="Досвіди, якими хочеться ділитися"
            description="Читайте короткі історії про людей і те, що їх надихає."
            actionHref="/stories"
            actionLabel="Усі історії"
          />
          <div className="content-grid content-grid--wide-cards story-grid">
            {stories.slice(0, 3).map((story) => (
              <StoryCard key={story.id} story={story} />
            ))}
          </div>
        </div>
      </section>

      <section
        className="page-section page-section--accent"
        aria-label="Демонстраційні профілі та ініціативи"
      >
        <div className="page-shell">
          <SectionHeading
            eyebrow="Демонстраційні дані"
            title="Приклади профілів та ініціатив"
            description="Усі картки цього блоку — приклади для прототипу; вони не підтверджують реальні організації, партнерства чи послуги."
            actionHref="/partners"
            actionLabel="Демо-профілі"
          />
          <div className="content-grid content-grid--wide-cards partner-grid">
            {charityProjects.slice(0, 2).map((project) => (
              <article className="card partner-card" key={project.id}>
                <div className="card__content">
                  <p className="card__eyebrow">Ініціатива</p>
                  <h3 className="card__title">{project.title}</h3>
                  <p className="card__description">{project.summary}</p>
                  <Link href="/charity" className="text-link">
                    Детальніше про ініціативи
                  </Link>
                </div>
              </article>
            ))}
            {partners.slice(0, 2).map((partner: Partner) => (
              <article className="card partner-card" key={partner.id}>
                <div className="card__content">
                  <div className="partner-card__topline">
                    <p className="card__eyebrow">
                      {partner.categoryLabel || "Демонстраційний запис"}
                    </p>
                    {partner.videoDuration && (
                      <span
                        className="badge badge--demo"
                        style={{ fontSize: "0.75rem" }}
                      >
                        ▶ Відео · {partner.videoDuration}
                      </span>
                    )}
                  </div>
                  <h3 className="card__title">{partner.name}</h3>
                  <p className="card__description">{partner.summary}</p>
                  {partner.videoTitle && (
                    <p
                      className="partner-card__video-title"
                      style={{
                        fontSize: "0.8125rem",
                        color: "var(--color-ink)",
                        fontWeight: 600,
                        margin: "0.35rem 0",
                        display: "flex",
                        alignItems: "center",
                        gap: "0.35rem",
                      }}
                    >
                      <span aria-hidden="true">📹</span>
                      <span>{partner.videoTitle}</span>
                    </p>
                  )}
                  <Link href="/partners" className="text-link">
                    Переглянути демо-профілі
                  </Link>
                </div>
              </article>
            ))}
          </div>
          <p
            style={{
              marginTop: "2rem",
              fontSize: "0.8125rem",
              color: "#c9e2d0",
              opacity: 0.95,
              lineHeight: 1.5,
              textAlign: "center",
            }}
          >
            Усі профілі та зв’язки в цьому блоці — приклади для інтерфейсу; вони
            не підтверджують реальні організації, партнерства чи послуги.
          </p>
        </div>
      </section>
    </>
  );
}
