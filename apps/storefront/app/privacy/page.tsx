import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Політика конфіденційності",
  description:
    "Політика конфіденційності та обробники даних закритої бети платформи ЛАЙФ. Захист персональних даних, перелік субобробників і права користувачів.",
};

interface DataProcessor {
  name: string;
  country: string;
  dataTransferred: string;
  purposeAndPolicy: string;
}

const DATA_PROCESSORS: readonly DataProcessor[] = [
  {
    name: "Token Harbor (TH TECHNOLOGY PTE. LTD., модель DeepSeek V4.1 Flash)",
    country: "Сінгапур; обробка також у США, ЄС та Малайзії",
    dataTransferred:
      "Текст карток, чату ШІ-асистента, текст і фото чернеток та зведені показники кабінету (за згодою майстра, без контактів покупців); текст позицій під час автоматичної модерації; запитання до публічного ШІ-помічника.",
    purposeAndPolicy:
      "Основна модель для підказок, чернеток, порад, публічного помічника й модерації тексту. Використовується безкоштовний тариф: Token Harbor і його провайдери можуть зберігати запити й відповіді (архівні копії — до 24 місяців), переглядати їх і використовувати для навчання моделей.",
  },
  {
    name: "OpenAI",
    country: "США",
    dataTransferred:
      "Текст карток, чату ШІ-асистента й завантажені фото чернетки (за згодою, GPT-5.4), оброблені фото позицій (omni-moderation-latest) та зведені показники кабінету для порад майстру (за згодою, без контактів покупців).",
    purposeAndPolicy:
      "Підказки для описів, чернетки, автоматична модерація тексту й дорадча перевірка фото.",
  },
  {
    name: "OpenRouter (модель GLM-5.3 для тексту, Nemotron VL для фото та фінальний текстовий резерв Nemotron)",
    country: "США",
    dataTransferred:
      "Текст карток/чату та (лише для мультимодальної моделі Nemotron VL за згодою) фото чернетки; текстова модель GLM-5.3 і фінальна текстова модель Nemotron фото не отримують; зведені показники кабінету для порад майстру (за згодою, без контактів покупців); для публічного ШІ-помічника маркетплейсу (коли активний) — запитання відвідувачів без збереження історії розмови на сервері.",
    purposeAndPolicy:
      "Резервна обробка ШІ-підказок і модерації тексту; для моделей, які отримують дані (GLM-5.3 для тексту, Nemotron VL для фото), передається заборона на збір даних провайдером, фінальна текстова модель Nemotron працює за стандартною політикою провайдера.",
  },
  {
    name: "Google Gemini",
    country: "США",
    dataTransferred:
      "Текст, зведені показники кабінету для порад майстру (за згодою, без контактів покупців) і завантажені фото чернетки (за згодою).",
    purposeAndPolicy: "Резервна генерація чернеток, порад і модерація.",
  },
  {
    name: "Cloudflare Workers AI (FLUX.1 schnell)",
    country: "США",
    dataTransferred:
      "Назва, опис, категорія позиції та коротка нотатка майстра (контакти автоматично приховуються; власні фото майстра не передаються).",
    purposeAndPolicy:
      "Генерація ілюстрацій для позицій за окремою згодою майстра; за стандартного інференсу Cloudflare не зберігає запити й не навчає моделі на вхідних даних.",
  },
  {
    name: "Cloudflare R2 та Cloudflare Tunnel / CDN",
    country: "США / глобальна мережа",
    dataTransferred:
      "Завантажені й згенеровані фото позицій (без EXIF), мережевий трафік.",
    purposeAndPolicy:
      "Приватне зберігання медіафайлів та захищена доставка сайту.",
  },
  {
    name: "Resend",
    country: "США",
    dataTransferred:
      "Email одержувача, службові повідомлення (заявки майстрів, статуси модерації, скидання пароля), початкове звернення покупця (ім’я, обраний контакт і текст звернення) та — коли діалог звернень активний — посилання на діалог і подальші службові сповіщення про відповідь без тексту повідомлення.",
    purposeAndPolicy:
      "Доставка транзакційних листів, передача початкового звернення покупця майстру та команді ЛАЙФ, а за активного діалогу — службові сповіщення про нові відповіді без тексту повідомлення.",
  },
];

export default function PrivacyPage() {
  return (
    <div className="privacy-page">
      <section className="page-section page-section--spacious privacy-page__header-section">
        <div className="page-shell">
          <div className="page-intro privacy-page__intro">
            <p className="page-intro__eyebrow">
              ДОКУМЕНТИ · ВЕРСІЯ 2026-12-14-v2
            </p>
            <h1>Політика конфіденційності та обробники даних</h1>
            <p className="page-intro__lead">
              ЛАЙФ поважає приватність користувачів і забезпечує прозору обробку
              персональних даних під час закритої бети платформи відповідно до
              Закону України «Про захист персональних даних». Ми обробляємо лише
              мінімально необхідні відомості для функціонування каталогу,
              зв’язку між майстрами та покупцями й забезпечення безпеки
              спільноти.
            </p>
          </div>
          <aside
            className="notice privacy-page__beta-notice"
            aria-label="Правова примітка закритої бети"
          >
            <h2 className="notice__title">
              Правовий статус закритого бета-тестування
            </h2>
            <p>
              Платформа ЛАЙФ наразі перебуває на етапі закритої бети. Цей
              документ описує дійсні технічні процеси та перелік сервісів, які
              задіюються для обробки даних. Перед комерційним запуском юридичні
              формулювання політики пройдуть фінальний правовий аудит із
              залученням зовнішніх юридичних радників.
            </p>
          </aside>
        </div>
      </section>

      <section
        className="page-section--tint privacy-page__content-section"
        aria-label="Розділи політики конфіденційності"
      >
        <div className="page-shell">
          <div className="privacy-page__content">
            {/* Розділ 1: Які дані ми збираємо */}
            <article className="privacy-page__section" id="data-collected">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">01</span>
                <h2 className="privacy-page__section-title">
                  Які дані ми збираємо
                </h2>
              </header>
              <p className="privacy-page__section-lead">
                Ми збираємо персональні дані у мінімально необхідному обсязі,
                розділяючи ролі користувачів платформи:
              </p>
              <div className="privacy-page__cards">
                <div className="privacy-page__card">
                  <h3 className="privacy-page__card-title">
                    Майстри (заявка та кабінет)
                  </h3>
                  <ul className="privacy-page__card-list">
                    <li>Ім’я та контактна адреса електронної пошти (email).</li>
                    <li>
                      Назва, публічний опис майстерні та місто розташування.
                    </li>
                    <li>Посилання на портфоліо чи соціальні мережі.</li>
                    <li>
                      Тексти описів, параметри та завантажені фотографії виробів
                      і послуг.
                    </li>
                    <li>
                      Журнал дій модерації (історія статусів, рішень та
                      коментарів).
                    </li>
                  </ul>
                </div>

                <div className="privacy-page__card">
                  <h3 className="privacy-page__card-title">
                    Покупці (звернення до майстра)
                  </h3>
                  <ul className="privacy-page__card-list">
                    <li>Ім’я покупця для звернення.</li>
                    <li>
                      Обраний канал зв’язку: email, номер телефону або месенджер
                      (Telegram, Viber, WhatsApp, Facebook Messenger).
                    </li>
                    <li>
                      Текст звернення та обраний варіант/ціна позиції: коли
                      діалог звернень вимкнено, вони надсилаються майстру та
                      команді ЛАЙФ електронною поштою через Resend і не
                      зберігаються в базі даних платформи (фіксується лише
                      знеособлений лічильник звернень за позицією); коли діалог
                      звернень активний, ім’я покупця, обраний контакт і
                      повідомлення діалогу зберігаються в базі даних платформи
                      до 12 місяців після архівування діалогу.
                    </li>
                    <li>
                      Коли діалог звернень активний, для доступу до діалогу за
                      фрагментним посиланням із листа використовується захищена
                      httpOnly cookie для доступу до діалогу: токен доступу
                      зберігається лише у цій cookie, недоступній сценаріям
                      сторінки.
                    </li>
                    <li>
                      Коли функція відгуків для послуг активна, після
                      підтвердження надання послуги покупець може залишити
                      відгук: публічне ім’я, оцінка від 1 до 5 і текст відгуку.
                      Усі відгуки проходять модерацію перед публікацією;
                      контакти покупця не публікуються.
                    </li>
                    <li>
                      Коли публічний ШІ-помічник маркетплейсу активний,
                      запитання відвідувача (контакти автоматично приховуються)
                      обробляються через Token Harbor (модель DeepSeek V4.1
                      Flash; резерв — OpenRouter / Gemini). ЛАЙФ не зберігає
                      історію розмови на своєму сервері, але Token Harbor і його
                      провайдери можуть зберігати запитання й відповіді та
                      використовувати їх для навчання моделей. Не пишіть у чат
                      особисті дані.
                    </li>
                  </ul>
                </div>

                <div className="privacy-page__card">
                  <h3 className="privacy-page__card-title">
                    Технічні дані та безпека
                  </h3>
                  <ul className="privacy-page__card-list">
                    <li>
                      Сесійні захищені httpOnly cookies для авторизації в
                      кабінеті майстра та порталі модерації, а коли діалог
                      звернень активний — httpOnly cookie для доступу покупця до
                      його діалогу за фрагментним посиланням.
                    </li>
                    <li>
                      Мінімальні серверні технічні логи без збереження паролів
                      чи чутливих автентифікаторів.
                    </li>
                    <li>
                      <strong>Платіжні картки:</strong> ЛАЙФ не збирає та не
                      зберігає платіжні дані (онлайн-оплата у беті вимкнена;
                      розрахунки відбуваються напряму між майстром і покупцем).
                    </li>
                  </ul>
                </div>
              </div>
            </article>

            {/* Розділ 2: Сторонні обробники даних (субобробники) */}
            <article className="privacy-page__section" id="processors">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">02</span>
                <h2 className="privacy-page__section-title">
                  Сторонні обробники даних (субобробники)
                </h2>
              </header>
              <p className="privacy-page__section-lead">
                Для роботи вебсервісу, доставки сповіщень та опціональних
                допоміжних ШІ-інструментів ми залучаємо перевірених технічних
                субобробників:
              </p>

              <div
                className="privacy-page__table-wrapper"
                tabIndex={0}
                aria-label="Таблиця сторонніх обробників даних"
              >
                <table className="privacy-page__table">
                  <thead>
                    <tr>
                      <th scope="col">Обробник</th>
                      <th scope="col">Країна / юрисдикція</th>
                      <th scope="col">Які дані передаються</th>
                      <th scope="col">Мета і політика</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DATA_PROCESSORS.map((processor) => (
                      <tr key={processor.name}>
                        <td className="privacy-page__cell-name">
                          <strong>{processor.name}</strong>
                        </td>
                        <td className="privacy-page__cell-country">
                          <span className="privacy-page__badge">
                            {processor.country}
                          </span>
                        </td>
                        <td className="privacy-page__cell-data">
                          {processor.dataTransferred}
                        </td>
                        <td className="privacy-page__cell-purpose">
                          {processor.purposeAndPolicy}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="privacy-page__note">
                <p>
                  <strong>Важливо щодо штучного інтелекту:</strong> Будь-яка
                  генерація текстів чи фото за допомогою штучного інтелекту є
                  повністю добровільною. Майстри можуть самостійно заповнювати
                  всі поля позицій і завантажувати власні фотографії без участі
                  ШІ. При виклику ШІ-генератора контактні дані автоматично
                  відсікаються, а власні фотографії майстра не передаються до
                  генератора зображень.
                </p>
              </div>
            </article>

            {/* Розділ 3: Строки зберігання */}
            <article className="privacy-page__section" id="retention">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">03</span>
                <h2 className="privacy-page__section-title">
                  Строки зберігання
                </h2>
              </header>
              <div className="privacy-page__cards">
                <div className="privacy-page__card">
                  <h3 className="privacy-page__card-title">
                    Дані кабінету й позицій майстра
                  </h3>
                  <p className="privacy-page__card-text">
                    Зберігаються протягом усього строку дії облікового запису
                    майстра, а також упродовж необхідного періоду після закриття
                    для аудиту рішень модерації та вирішення спірних питань.
                  </p>
                </div>

                <div className="privacy-page__card">
                  <h3 className="privacy-page__card-title">
                    Звернення покупців
                  </h3>
                  <p className="privacy-page__card-text">
                    Коли діалог звернень вимкнено, персональні дані зі звернень
                    покупців не зберігаються в базі даних ЛАЙФ — вони
                    передаються електронною поштою майстру та команді підтримки,
                    а в журналі платформи фіксується лише знеособлена подія
                    відправлення. Коли діалог звернень активний, ім’я покупця,
                    обраний контакт і повідомлення діалогу зберігаються в базі
                    даних платформи до 12 місяців після архівування діалогу; для
                    доступу до діалогу за фрагментним посиланням
                    використовується захищена httpOnly cookie, початкове
                    звернення надсилається майстру через Resend, а подальші
                    сповіщення про відповіді в діалозі не містять тексту
                    повідомлення.
                  </p>
                </div>

                <div className="privacy-page__card">
                  <h3 className="privacy-page__card-title">
                    Відгуки про послуги
                  </h3>
                  <p className="privacy-page__card-text">
                    Коли функція відгуків для послуг активна, відгуки покупців
                    (публічне ім’я, оцінка та текст) зберігаються до видалення
                    за запитом покупця чи рішенням модерації. Контакти покупця у
                    відгуках не публікуються.
                  </p>
                </div>

                <div className="privacy-page__card">
                  <h3 className="privacy-page__card-title">
                    Заявки на приєднання майстрів
                  </h3>
                  <p className="privacy-page__card-text">
                    Зберігаються в черзі модерації протягом часу розгляду заявки
                    та необхідного періоду для зворотного зв’язку й аудиту
                    рішень, або до видалення за запитом заявника.
                  </p>
                </div>
              </div>
            </article>

            {/* Розділ 4: Права користувача */}
            <article className="privacy-page__section" id="rights">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">04</span>
                <h2 className="privacy-page__section-title">
                  Права користувача
                </h2>
              </header>
              <p className="privacy-page__section-lead">
                Відповідно до законодавства про захист персональних даних кожен
                користувач має право:
              </p>
              <ul className="privacy-page__rights-list">
                <li>
                  <strong>Право на доступ:</strong> отримувати інформацію про
                  те, які саме персональні дані зберігаються та обробляються.
                </li>
                <li>
                  <strong>Право на виправлення:</strong> оновлювати або
                  виправляти неповні чи неточні відомості у своєму профілі чи
                  картках позицій.
                </li>
                <li>
                  <strong>Право на видалення («бути забутим»):</strong> вимагати
                  видалення своїх персональних даних або закриття кабінету.
                </li>
                <li>
                  <strong>Право на обмеження обробки:</strong> зупинити або
                  обмежити використання окремих даних за власним рішенням.
                </li>
                <li>
                  <strong>Відкликання згоди на ШІ-обробку:</strong> генерація за
                  допомогою ШІ завжди є добровільною та опціональною. Ви можете
                  у будь-який момент припинити використання підказок ШІ та
                  видалити згенерований контент.
                </li>
              </ul>
            </article>

            {/* Розділ 5: Контакти та версія документа */}
            <article className="privacy-page__section" id="contacts">
              <header className="privacy-page__section-header">
                <span className="privacy-page__section-number">05</span>
                <h2 className="privacy-page__section-title">
                  Контакти та версія документа
                </h2>
              </header>
              <div className="privacy-page__meta-box">
                <div className="privacy-page__meta-item">
                  <span className="privacy-page__meta-label">
                    Ідентифікатор редакції:
                  </span>
                  <span className="privacy-page__meta-value">
                    <code>2026-12-14-v2</code>
                  </span>
                </div>
                <div className="privacy-page__meta-item">
                  <span className="privacy-page__meta-label">
                    Дата останнього оновлення:
                  </span>
                  <span className="privacy-page__meta-value">14.12.2026</span>
                </div>
                <div className="privacy-page__meta-item">
                  <span className="privacy-page__meta-label">
                    Запитання та звернення:
                  </span>
                  <span className="privacy-page__meta-value">
                    З усіх питань щодо конфіденційності, реалізації прав
                    суб’єкта персональних даних або запитів на видалення
                    інформації звертайтеся до служби підтримки закритої бети
                    ЛАЙФ через кабінет майстра або форму звернення на сайті.
                  </span>
                </div>
              </div>
            </article>
          </div>
        </div>
      </section>
    </div>
  );
}
