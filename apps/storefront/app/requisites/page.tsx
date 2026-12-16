import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Реквізити",
  description:
    "Контактні та реєстраційні дані оператора сайту life-mp.pp.ua: власник, реєстраційний номер облікової картки платника податків, юридична адреса, телефон і email.",
};

export default function RequisitesPage() {
  return (
    <div className="privacy-page">
      <section className="page-section page-section--spacious privacy-page__header-section">
        <div className="page-shell">
          <div className="page-intro privacy-page__intro">
            <p className="page-intro__eyebrow">ДОКУМЕНТИ · РЕКВІЗИТИ</p>
            <h1>Реквізити</h1>
            <p className="page-intro__lead">
              Нижче наведено контактні та реєстраційні дані оператора сайту
              life-mp.pp.ua.
            </p>
          </div>
        </div>
      </section>

      <section
        className="page-section--tint privacy-page__content-section"
        aria-label="Реквізити оператора сайту"
      >
        <div className="page-shell">
          <div className="privacy-page__content">
            <article className="privacy-page__section" id="operator">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">01</span>
                <h2 className="privacy-page__section-title">
                  Власник сайту та реєстраційні дані
                </h2>
              </header>
              <div className="privacy-page__meta-box">
                <div className="privacy-page__meta-item">
                  <span className="privacy-page__meta-label">
                    Власник сайту life-mp.pp.ua:
                  </span>
                  <span className="privacy-page__meta-value">
                    ФОП Костяков Георгій Костянтинович
                  </span>
                </div>
                <div className="privacy-page__meta-item">
                  <span className="privacy-page__meta-label">
                    Реєстраційний номер облікової картки платника податків:
                  </span>
                  <span className="privacy-page__meta-value">2931501594</span>
                </div>
                <div className="privacy-page__meta-item">
                  <span className="privacy-page__meta-label">
                    Юридична адреса:
                  </span>
                  <span className="privacy-page__meta-value">
                    54029, Україна, обл. Миколаївська, м. Миколаїв, просп.
                    Центральний, б. 16, кв. 34
                  </span>
                </div>
              </div>
            </article>

            <article className="privacy-page__section" id="contacts">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">02</span>
                <h2 className="privacy-page__section-title">Контакти</h2>
              </header>
              <p className="privacy-page__section-lead">
                З питань роботи сайту, замовлень і повернень звертайтеся за
                наведеними нижче контактами.
              </p>
              <div className="privacy-page__meta-box">
                <div className="privacy-page__meta-item">
                  <span className="privacy-page__meta-label">Телефон:</span>
                  <span className="privacy-page__meta-value">
                    <a href="tel:+380632599229">+380632599229</a>
                  </span>
                </div>
                <div className="privacy-page__meta-item">
                  <span className="privacy-page__meta-label">Email:</span>
                  <span className="privacy-page__meta-value">
                    <a href="mailto:georgiykostyakov@gmail.com">
                      georgiykostyakov@gmail.com
                    </a>
                  </span>
                </div>
              </div>
            </article>

            <article className="privacy-page__section" id="documents">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">03</span>
                <h2 className="privacy-page__section-title">Інші документи</h2>
              </header>
              <p className="privacy-page__section-lead">
                <Link className="text-link" href="/returns">
                  Обмін і повернення
                </Link>
                <span aria-hidden="true"> · </span>
                <Link className="text-link" href="/privacy">
                  Політика конфіденційності
                </Link>
              </p>
            </article>
          </div>
        </div>
      </section>
    </div>
  );
}
