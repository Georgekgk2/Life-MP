import type { Metadata } from "next";
import Link from "next/link";
import { ArtisanForm, SectionHeading } from "@/components";
import { isShowcaseEnabled } from "@/showcase/server";

const demoMetadata: Metadata = {
  title: "Стати майстром",
  description:
    "Приєднуйтесь до спільноти українських майстрів та ремісників Life-MP. Подайте заявку на розміщення виробів у каталозі.",
};

export function generateMetadata(): Metadata {
  if (isShowcaseEnabled()) {
    return {
      title: "Стати майстром",
      description:
        "Приєднуйтесь до спільноти українських майстрів і ремісників ЛАЙФ. Подайте заявку на розміщення виробів у каталозі.",
    };
  }
  return demoMetadata;
}

export default function JoinAsArtisanPage() {
  const showcase = isShowcaseEnabled();

  return (
    <div className="page-shell page-section page-section--spacious">
      <SectionHeading
        level="h1"
        eyebrow="Для майстрів та виробників"
        title={`Стати частиною спільноти ${showcase ? "ЛАЙФ" : "Life-MP"}`}
        description="Ми об'єднуємо українських ремісників, крафтові майстерні та локальні виробництва натуральних товарів. Запрошуємо до простору, де цінують автентичність, якість та працю людини."
      />

      <p className="artisan-join__jump">
        <a className="button button--primary" href="#artisan-application">
          Подати заявку
        </a>
      </p>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(18rem, 1fr))",
          gap: "1.5rem",
          marginTop: "2rem",
          marginBottom: "3rem",
        }}
      >
        <div className="card" style={{ padding: "1.75rem" }}>
          <span style={{ fontSize: "2rem" }} role="img" aria-label="Рослина">
            🌿
          </span>
          <h3
            style={{
              fontSize: "1.2rem",
              marginTop: "0.75rem",
              marginBottom: "0.5rem",
              color: "var(--color-primary-strong)",
            }}
          >
            100% Локальність та склад
          </h3>
          <p
            style={{
              color: "var(--color-ink-subtle)",
              fontSize: "0.95rem",
              lineHeight: "1.5",
            }}
          >
            Ми підтримуємо українське крафтове виробництво: вироби з натуральної
            глини, льону, вовни, воску та органічних складників без шкідливих
            домішок.
          </p>
        </div>

        <div className="card" style={{ padding: "1.75rem" }}>
          <span style={{ fontSize: "2rem" }} role="img" aria-label="Люди">
            👥
          </span>
          <h3
            style={{
              fontSize: "1.2rem",
              marginTop: "0.75rem",
              marginBottom: "0.5rem",
              color: "var(--color-primary-strong)",
            }}
          >
            Впізнаваність та історія
          </h3>
          <p
            style={{
              color: "var(--color-ink-subtle)",
              fontSize: "0.95rem",
              lineHeight: "1.5",
            }}
          >
            Кожен майстер на {showcase ? "ЛАЙФ" : "Life-MP"} має власну
            персональну сторінку та розділ в історіях, щоб покупці бачили людину
            та філософію за кожним виробом.
          </p>
        </div>

        <div className="card" style={{ padding: "1.75rem" }}>
          <span style={{ fontSize: "2rem" }} role="img" aria-label="Щит">
            🛡️
          </span>
          <h3
            style={{
              fontSize: "1.2rem",
              marginTop: "0.75rem",
              marginBottom: "0.5rem",
              color: "var(--color-primary-strong)",
            }}
          >
            Дбайлива модерація
          </h3>
          <p
            style={{
              color: "var(--color-ink-subtle)",
              fontSize: "0.95rem",
              lineHeight: "1.5",
            }}
          >
            Ми перевіряємо вироби на відповідність критеріям якості, надаємо
            маркування «Органічні вироби» та «Перевірений майстер» для довіри
            покупців.
          </p>
        </div>
      </div>

      <aside
        className="notice artisan-join-callout"
        aria-label="Особистий кабінет майстра"
        style={{ marginBottom: "2rem" }}
      >
        <div>
          <p className="notice__eyebrow">Кабінет майстра</p>
          <h2 className="notice__title">
            Готові одразу створити кабінет майстерні?
          </h2>
          <p>
            Окрім анкети нижче, ви можете зареєструвати власний кабінет майстра,
            щоб самостійно додавати чернетки виробів і послуг та надсилати їх на
            перевірку.
          </p>
        </div>
        <div className="artisan-join-callout__actions">
          <Link
            href="/artisan/register"
            className="button button--primary button--sm"
          >
            Зареєструвати кабінет
          </Link>
          <Link
            href="/artisan/login"
            className="button button--secondary button--sm"
          >
            Увійти в кабінет
          </Link>
        </div>
      </aside>

      <section
        className="artisan-application"
        aria-labelledby="artisan-application"
      >
        <h2
          id="artisan-application"
          className="artisan-application__title"
          tabIndex={-1}
        >
          Заявка майстра
        </h2>
        <p>Заповніть анкету, щоб команда ЛАЙФ розглянула вашу заявку.</p>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr",
            maxWidth: "48rem",
            margin: "0 auto",
          }}
        >
          <ArtisanForm />
        </div>
      </section>
    </div>
  );
}
