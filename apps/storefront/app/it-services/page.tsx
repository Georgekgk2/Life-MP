import type { Metadata } from "next";
import Link from "next/link";

import {
  formatUah,
  operatorServices,
} from "../../src/content/operator-services";

export const metadata: Metadata = {
  title: "IT-послуги ФОП",
  description:
    "Послуги з обробки даних, впровадження та підтримки програмних систем, які надає ФОП Костяков Георгій Костянтинович: перелік, опис і вартість у гривнях.",
};

export default function OperatorItServicesPage() {
  return (
    <div className="privacy-page">
      <section className="page-section page-section--spacious privacy-page__header-section">
        <div className="page-shell">
          <div className="page-intro privacy-page__intro">
            <p className="page-intro__eyebrow">ПОСЛУГИ ФОП</p>
            <h1>IT-послуги</h1>
            <p className="page-intro__lead">
              ФОП Костяков Георгій Костянтинович надає послуги з обробки даних,
              впровадження та підтримки програмних систем за договором із
              клієнтом. Ціни вказано в гривнях. Ці послуги оплачують за
              договором або рахунком ФОП, а не через каталог ЛАЙФ.
            </p>
          </div>
        </div>
      </section>

      <section
        className="page-section--tint privacy-page__content-section"
        aria-label="Перелік послуг і ціни"
      >
        <div className="page-shell">
          <div className="privacy-page__content">
            {operatorServices.map((service, index) => (
              <article
                className="privacy-page__section"
                id={service.id}
                key={service.id}
              >
                <header className="privacy-page__section-header">
                  <span className="privacy-page__section-number">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <h2 className="privacy-page__section-title">
                    {service.name}
                  </h2>
                </header>
                <p className="privacy-page__section-lead">
                  {service.description}
                </p>
                <div className="privacy-page__meta-box">
                  <div className="privacy-page__meta-item">
                    <span className="privacy-page__meta-label">Вартість:</span>
                    <span className="privacy-page__meta-value">
                      {service.priceFrom ? "від " : ""}
                      {formatUah(service.priceUah)} {service.unit}
                    </span>
                  </div>
                </div>
              </article>
            ))}

            <article className="privacy-page__section" id="order">
              <header className="privacy-page__section-header">
                <h2 className="privacy-page__section-title">
                  Як замовити й оплатити
                </h2>
              </header>
              <p className="privacy-page__section-lead">
                Напишіть на{" "}
                <a href="mailto:georgiykostyakov@gmail.com">
                  georgiykostyakov@gmail.com
                </a>{" "}
                або зателефонуйте за номером{" "}
                <a href="tel:+380632599229">+380632599229</a>. Ми погодимо обсяг
                робіт, укладемо договір і надішлемо рахунок. Оплата платіжним
                посиланням можлива, якщо ми погодили такий спосіб.
              </p>
              <p className="privacy-page__section-lead">
                <Link className="text-link" href="/requisites">
                  Реквізити
                </Link>
                <span aria-hidden="true"> · </span>
                <Link className="text-link" href="/returns#it-services">
                  Повернення коштів за послуги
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
