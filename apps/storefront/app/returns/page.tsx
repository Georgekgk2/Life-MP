import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Обмін і повернення",
  description:
    "Умови повернення та обміну товарів, придбаних на life-mp.pp.ua, і повернення коштів за IT-послуги ФОП: строки повернення, порядок оформлення, повернення коштів і контакти.",
};

export default function ReturnsPage() {
  return (
    <div className="privacy-page">
      <section className="page-section page-section--spacious privacy-page__header-section">
        <div className="page-shell">
          <div className="page-intro privacy-page__intro">
            <p className="page-intro__eyebrow">
              ДОКУМЕНТИ · ОБМІН І ПОВЕРНЕННЯ
            </p>
            <h1>Обмін і повернення</h1>
            <p className="page-intro__lead">
              Умови повернення та обміну товарів, придбаних на сайті
              life-mp.pp.ua, і повернення коштів за IT-послуги ФОП.
            </p>
          </div>
        </div>
      </section>

      <section
        className="page-section--tint privacy-page__content-section"
        aria-label="Умови обміну та повернення"
      >
        <div className="page-shell">
          <div className="privacy-page__content">
            <article
              className="privacy-page__section"
              id="what-can-be-returned"
            >
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">01</span>
                <h2 className="privacy-page__section-title">
                  Що можна повернути
                </h2>
              </header>
              <p className="privacy-page__section-lead">
                Товар належної якості можна повернути протягом 14 днів, якщо
                збережено умови, наведені нижче.
              </p>
              <div className="privacy-page__cards">
                <div className="privacy-page__card">
                  <h3 className="privacy-page__card-title">
                    Товар належної якості
                  </h3>
                  <p className="privacy-page__card-text">
                    Протягом 14 днів товар можна повернути, якщо він не
                    використовувався, збережено його товарний вигляд, споживчі
                    властивості, упаковку або пломби та документ про оплату.
                  </p>
                </div>
                <div className="privacy-page__card">
                  <h3 className="privacy-page__card-title">Винятки</h3>
                  <p className="privacy-page__card-text">
                    Окремі категорії товарів не підлягають поверненню й обміну
                    відповідно до законодавства України.
                  </p>
                </div>
              </div>
            </article>

            <article className="privacy-page__section" id="how-to-return">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">02</span>
                <h2 className="privacy-page__section-title">
                  Як оформити повернення
                </h2>
              </header>
              <p className="privacy-page__section-lead">
                Щоб розпочати повернення, виконайте такі кроки:
              </p>
              <ol className="privacy-page__rights-list">
                <li>
                  Напишіть листа на{" "}
                  <a href="mailto:georgiykostyakov@gmail.com">
                    georgiykostyakov@gmail.com
                  </a>{" "}
                  або зателефонуйте на{" "}
                  <a href="tel:+380632599229">+380632599229</a>.
                </li>
                <li>
                  У зверненні вкажіть номер замовлення та причину повернення.
                </li>
                <li>Витрати на зворотну доставку товару несе покупець.</li>
              </ol>
            </article>

            <article className="privacy-page__section" id="refunds">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">03</span>
                <h2 className="privacy-page__section-title">
                  Повернення коштів
                </h2>
              </header>
              <p className="privacy-page__section-lead">
                Кошти повертаються протягом 7 днів після отримання й перевірки
                поверненого товару.
              </p>
            </article>

            <article className="privacy-page__section" id="it-services">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">04</span>
                <h2 className="privacy-page__section-title">
                  Повернення коштів за IT-послуги ФОП
                </h2>
              </header>
              <p className="privacy-page__section-lead">
                Ці умови стосуються{" "}
                <Link className="text-link" href="/it-services">
                  IT-послуг ФОП
                </Link>
                . Якщо договір із клієнтом встановлює інші умови, діє договір.
              </p>
              <ul className="privacy-page__rights-list">
                <li>
                  До початку робіт від послуги можна відмовитися. Сплачені кошти
                  повертаються повністю.
                </li>
                <li>
                  Після початку робіт повертається сума за вирахуванням вартості
                  фактично наданих послуг.
                </li>
                <li>
                  Якщо послугу надано з недоліками, клієнт може вимагати
                  безоплатно їх усунути або зменшити ціну.
                </li>
                <li>
                  Щоб повернути кошти, напишіть на email нижче та вкажіть номер
                  договору або рахунку. Кошти повертаються протягом 7 днів після
                  погодження суми.
                </li>
              </ul>
              <p className="privacy-page__section-lead">
                Ці умови не обмежують прав споживача, встановлених
                законодавством України.
              </p>
            </article>

            <article className="privacy-page__section" id="contacts">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">05</span>
                <h2 className="privacy-page__section-title">
                  Контакти та документи
                </h2>
              </header>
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
              <p className="privacy-page__section-lead">
                <Link className="text-link" href="/requisites">
                  Реквізити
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
