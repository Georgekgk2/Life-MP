# ADR 0015 — Адаптер LiqPay у пісочниці (Sandbox Payment Adapter)

- **Статус:** `Прийнято` (як архітектурне рішення для тестового контуру пісочниці)
- **Дата:** 2026-09-18
- **Власник:** технічний власник Life-MP + фінансовий архітектор
- **Межа:** це рішення визначає технічний контракт та архітектуру sandbox-адаптера LiqPay для Medusa v2. Воно **не авторизує** підключення бойових ключів LiqPay, не є дозволом на здійснення реальних фінансових розрахунків і не скасовує блокування комерційних гейтів (`COM-1`, `COM-2`, `COM-3`, `COM-5`). Бойове ввімкнення вимагає закриття `COM-1`/`COM-2`/`COM-3` та окремого GO.
- **Замінює / замінено:** Немає. Розширює [ADR 0014](0014-payment-gateway-sandbox-architecture.md) (контрактне ядро Monobank/HMAC) та правила [ADR 0004](0004-production-isolation.md). Зв'язок із рішенням COM-7: LiqPay обрано кандидатом на бойового провайдера (див. [open-questions](../decisions/open-questions.md)); цей ADR покриває **лише sandbox-код**.

---

## 1. Контекст

За рішенням COM-7 (`docs/decisions/open-questions.md`) LiqPay визначено обраним кандидатом на платіжного провайдера маркетплейсу. Комерційний запуск залишається заблокованим (`COM-1`, `COM-2`, `COM-3` — юридичні та податкові погодження моделі продавця й оператора коштів), тому потрібен ізольований sandbox-контур LiqPay, який не торкається production і не приймає бойових ключів.

Архітектурний контракт sandbox-шлюзу вже задано [ADR 0014](0014-payment-gateway-sandbox-architecture.md): fail-closed вебхуки, ідемпотентність через durable ledger, односпрямований FSM, заборона ретраїв на мутуючих запитах, мінімізація PII. Цей ADR застосовує той самий контракт до LiqPay, перевикористовуючи спільні типи та FSM із Monobank-ядра шляхом імпорту (`MedusaPaymentStatus`, `ALLOWED_STATUS_TRANSITIONS`/`isValidStatusTransition`, `WebhookEventLedger`, `LedgerInvoiceRecord` із `paymentType: "hold"` та `currency = 980` для UAH).

---

## 2. Рішення

### 2.1. Архітектура: framework-free ядро + тонка Medusa-обгортка

Sandbox-адаптер LiqPay складається з двох шарів:

1. **Ядро** `apps/commerce/src/services/liqpay-payment-adapter.ts` — не залежить від Medusa:
   - `LiqpayTransport` (інтерфейс `requestAction(action, params)`), `FakeLiqpayTransport` (in-memory Map за `order_id`: `hold -> hold_wait`, `hold_completion -> success`, `refund -> reversed`, `status -> поточний`) та `LiqpayHttpTransport` (urlencoded POST `data`+`signature` на `{baseUrl}request`, `AbortController`-таймаут, без ретраїв на мутуючих діях, ретраї ≤2 лише для `status`, захисне base64-декодування відповіді, суворі Zod-схеми, структуровані логи без секретів і PII);
   - `LiqpaySandboxPaymentAdapter` — методи `createPayment`, `processCallback`, `captureHold`, `cancelHold`, `refundPayment`, `syncStatus` (команди: лок -> перевірки -> транспорт -> ledger; помилка ledger після успіху провайдера -> явна `LiqpayReconciliationError`).
2. **Обгортка** `apps/commerce/src/services/liqpay-payment-provider.ts` — тонкий `AbstractPaymentProvider` (Medusa v2.18 контракт) із `static identifier = "liqpay"`, який делегує всю логіку ядру.

### 2.2. Sandbox-ключі як жорсткий fail-closed арм

- `validateOptions` провайдера та конструктори ядра/транспорту **відхиляють** будь-які ключі без префікса `sandbox_`; бойові ключі неможливо подати в цей контур у принципі.
- Реєстрація модуля в `medusa-config.ts` виконується через `liqpayPaymentModules()` (`apps/commerce/src/modules/liqpay-payment/config.ts`), який повертає `[]`, доки обидва env (`LIQPAY_SANDBOX_PUBLIC_KEY`, `LIQPAY_SANDBOX_PRIVATE_KEY`) не присутні та не мають префікса `sandbox_`. Без них prod-поведінка незмінна (прецедент Resend). `pg.Pool` створюється лише всередині env-present гілки; якщо sandbox-ключі присутні, а `DATABASE_URL` відсутній — конфіг кидає явну помилку (fail-closed, без тихого fallback на pg defaults). У Medusa 2.18 `AbstractPaymentProvider` не має lifecycle-хука для завершення пулу: пул живе протягом життя процесу (прийнятно для sandbox-шляху).
- Прапор **`allow_live_payment_gateway: false`** у `infra/deployment-policy.json` залишається недоторканим; жодних змін у `deploy/docker-compose*.yml` не вноситься; провайдер у production compose не реєструється.

### 2.3. Підпис: підписання SHA3-256, верифікація SHA3-256 або SHA1

- Формат LiqPay: `data = base64(JSON)`, підпис обчислюється над `privateKey + data + privateKey`; у JSON надсилаються `version: 7` та `public_key`, `private_key` ніколи не потрапляє в payload.
- **Підписання (signer): SHA3-256** — підтверджено step-zero spike з реальними sandbox-ключами (2026-12-16). І серверний API (`/api/request`), і браузерний checkout-POST (`/api/3/checkout`) **відхиляють SHA1** (`status=error, err_code=invalid_signature`); той самий запит із SHA3-256 приймається. Усі вихідні виклики підписуються `signLiqpayDataSha3`; `signLiqpayData` (SHA1) збережено лише для тестових векторів і **не** використовується для вихідних запитів.
- **Верифікація (verifier): SHA3-256 або SHA1** — спершу перевіряється SHA3-256 (підтверджений алгоритм провайдера), потім SHA1; порівняння constant-time (`timingSafeEqual` на буферах рівної довжини) з логуванням лише імені алгоритму, без секретів. Dual-accept лишається свідомим рішенням про толерантну верифікацію, а не твердженням, що SHA1 ще чинний для вихідних запитів.
- **Hold-реєстрація: лише браузерний checkout.** Серверний `action:"hold"` через `/api/request` **відхиляється** (`status=failure, err_code=err_missing, key=card`), тому `createPayment` не робить жодного транспортного виклику: зберігає `pending`-інвойс у ledger (обов'язково — callback повертає `422` для невідомого інвойсу) і повертає checkout-payload (`data` + SHA3-256-підпис) для браузерного POST. Повторний `createPayment` з тим самим `orderId` і тією ж сумою ідемпотентний; з іншою сумою — відхиляється, щоб не розсинхронізувати checkout і ledger.
- **Набір полів callback** підтверджено реальним callback (37 полів, див. §2.4): `LiqpayCallbackSchema` розширено типізованими полями (`language`, `mpi_eci`, `agent_commission`, `receiver_commission`, `sender_bonus`, `sender_commission`, `amount_bonus`, `amount_credit`, `amount_debit`, `amount_debit_total`, `currency_credit`, `currency_debit`). Відповідь `refund` (`{status:"reversed", wait_amount:true, payment_id, result}`) розбирається схемою дій: `LiqpayActionResponseSchema` приймає `wait_amount` (boolean/number — у реальній відповіді boolean) та `result` (string). Процедура спайку: [runbook](../runbooks/liqpay-sandbox-spike.md).

### 2.4. Вебхук (callback): fail-closed, ідемпотентно, без PII

Конвеєр `processCallback({ dataB64, signature })` повторює контракт ADR 0014:

1. Відсутній підпис -> `401`; невалідний підпис (обидва алгоритми) -> `401`; жодних змін стану.
2. Base64/JSON-парсинг -> `400`; Zod-валідація `LiqpayCallbackSchema` (коерція числових рядків `payment_id`/`amount`/epoch-ms дат, `currency: "UAH"`, обов'язкові `order_id` і `public_key`) -> `400`. Схема **не** є `.strict()`: невідомі поля LiqPay відсікаються (strip), а не відхиляють легітимний callback — інакше провайдер мапив би `400` у `pending` і подія мовчки губилася б без ретраю з боку LiqPay. Типізовані поля включають документовані (`acq_id`, `liqpay_order_id`, `ip`, `sender_card_type`, `amt` тощо); валідації підлягають усі поля, від яких залежить адаптер. Реальний sandbox-callback (2026-12-16) підтвердив 37 полів; розбіжності зі схемою (наприклад, `language`, `mpi_eci`, `agent_commission`, `receiver_commission`, `sender_bonus`, `sender_commission`, `amount_bonus`, `amount_credit`, `amount_debit`, `amount_debit_total`, `currency_credit`, `currency_debit`) додано типізованими, тож вони потрапляють у розпарсений payload, а не відсікаються. `sender_bonus`/`sender_commission` додатково прибираються PII-редакцією за префіксом `sender_`.
3. **Мінімізація PII:** у ledger зберігається редаґований **розпарсений** (post-Zod-strip) payload, а не сирий JSON: невідомі поля не потрапляють у сховище взагалі, а поля `sender_*`, `card_token`, `customer` та `ip` додатково вирізаються перед збереженням. Хеш події при цьому лишається за сирим `dataB64` (п. 5).
4. Бізнес-інваріанти (збіг `public_key`, валюта UAH, сума у копійках == сумі інвойсу) -> `422`; невідомий інвойс -> `422`.
5. `payloadHash = sha256(dataB64)`; атомарне застосування в ledger (`PostgresWebhookEventLedger(pool, "liqpay")` у prod, in-memory фейк у тестах); конфлікт хешу на тому самому ключі події -> `409`; дубль -> валідна відповідь-дубль (200-еквівалент).
6. Помилки інфраструктури -> санітизована `503`, ніколи не маскуються під успіх.

Статус події в ledger зберігається за наявною типізацією (`hold_wait` -> `"hold"`, прецедент HMAC-адаптера).

### 2.5. Матриця статусів та FSM

| Статус LiqPay                                 | Статус Medusa           | Семантика                                               |
| --------------------------------------------- | ----------------------- | ------------------------------------------------------- |
| `hold_wait`                                   | `authorized`            | Кошти заблоковано (hold)                                |
| `success`                                     | `captured`              | Кошти списано після `hold_completion`                   |
| `failure` / `error` / `expired`               | `failed`                | Помилка або прострочення оплати                         |
| `reversed` (контекстно)                       | `canceled` / `refunded` | `authorized -> canceled` (void), `captured -> refunded` |
| проміжні (`processing`, `wait_*`, `*_verify`) | `pending`               | Обробка триває                                          |

FSM — виключно односпрямований (перевикористано з ADR 0014): захоплення лише з `authorized`, прямий перехід `pending -> captured` заборонено і в callback, і в `syncStatus`. Часткове захоплення у v1 заборонено (повна сума) на рівні ядра (`captureHold`); частковий refund лишає статус `captured`, повний -> `refunded`. Проміжні статуси, що мапяться в `pending` для вже-`pending` інвойсу, не записують подію в ledger (no-op), щоб різні проміжні callback не колапсували в один ключ `(invoice, processing, modified_date)` зі spurious `409`.

**Обмеження провайдерного шару (захоплення):** Medusa 2.18 `CapturePaymentInput` не несе суми, тому частковий запит на захоплення на провайдерному шарі **невиявлюваний**: провайдер завжди захоплює повну авторизовану суму. Заборона часткового захоплення забезпечується ядром, а не провайдером; це задокументовано в коді та тут чесно, а не маскується.

### 2.6. Зіставлення Medusa-сесії (session-id mapping)

LiqPay у callback повертає мерчантський `order_id`, а не Medusa session id. `PaymentModuleService.createPaymentSession` додає внутрішній `payment_session.id` у `data.session_id` після даних викликача; на відміну від нього, `context.idempotency_key` є необов'язковим і може бути перевизначений викликачем.

- `initiatePayment` використовує непорожній `data.session_id` як LiqPay `order_id` і повертає його в `id`, `data.order_id` та `data.session_id`.
- Якщо `data.session_id` відсутній, порожній або має крайові пробіли, провайдер відхиляє запит до створення інвойсу. Він не генерує випадковий `order_id`, який не можна зіставити із сесією.
- `getWebhookActionAndData` повертає перевірений LiqPay `order_id` як `session_id`. Тому початковий order id і Medusa session id збігаються.
- **Фаза B виконана 16.12.2026 (локально):** Store API flow підтвердив `data.session_id = payment_session.id`; тест із підробленим `context.idempotency_key` підтверджує, що це внутрішнє значення має пріоритет. `authorizePayment` додатково запитує актуальний статус LiqPay, тому один callback сам по собі не авторизує платіж.

### 2.7. Межі sandbox-реалізації (Scope)

1. Dev/checkout payload: `createPayment` зберігає pending-інвойс у ledger (hold, 980) і повертає `{ checkoutUrl: "https://www.liqpay.ua/api/3/checkout", data, signature, action: "hold" }`; split rules передаються дослівно після базової валідації (масив ≤5, сума == сумі платежу).
2. Команди: `captureHold` (лише повна сума, лише з `authorized`, ідемпотентно), `cancelHold` (лише з `authorized`, через `refund`), `refundPayment` (лише з `captured`), `syncStatus`. `updatePayment` у провайдері: `order_id` обов'язково з payment data (ніколи не вигадується), оновлюваний лише `pending`-інвойс, зміна суми після ініціації не підтримується (ledger Postgres не оновлює суму в ON CONFLICT) — лише регенерація payload з тією самою сумою.
3. Транспорт: мутації без ретраїв, `status` — до 2 ретраїв; відповіді валідуються Zod; логи без секретів/PII.
4. Реєстрація провайдера — лише за наявності sandbox env; у compose-файлах змін немає.
5. Тести — лише фейковий транспорт та stubbed `fetch`; реальних мережевих викликів у тестах немає.

---

## 3. Наслідки

### Позитивні

- Повний sandbox-контур LiqPay (ядро + Medusa-провайдер) готовий до ізольованого тестування без жодної зміни prod-поведінки за відсутності env.
- Перевикористання FSM/ledger-типізацій ADR 0014 зменшує ризик розсинхрону контрактів між провайдерами.
- Жорсткий `sandbox_`-арм робить випадкове підключення бойових ключів технічно неможливим у цьому контурі.

### Негативні та ризики

- **Алгоритм підпису sandbox підтверджено spike-ом (2026-12-16): SHA3-256** (SHA1 відхиляється і сервером, і checkout-формою). Використовуйте `signLiqpayDataSha3` для всіх вихідних запитів.
- Якщо внутрішній `data.session_id` не переданий, створення платежу завершується помилкою; інтеграційний виклик має йти через Medusa Payment Module, який формує цю мітку. Неперевірене ручне викликання провайдера без session context не підтримується.
- Невідомі поля callback відсікаються схемою (strip); семантика нових полів LiqPay визначається через оновлення схеми з тестами за підтвердженим набором полів (2026-12-16).
- **Hold реєструється лише браузерним checkout**: серверний `action:"hold"` через `{baseUrl}request` відхиляється (`err_missing`/`card`), тому `createPayment` більше не робить серверної реєстрації — лише зберігає `pending`-інвойс і повертає checkout-payload.

### Що залишається суворо заблокованим

- **`allow_live_payment_gateway: false`** у `infra/deployment-policy.json` — без змін;
- бойові ключі LiqPay заборонені в конфігураціях, env і коді цього контуру;
- реєстрація провайдера в production compose заборонена до окремого GO.

---

## 4. Докази та критерії приймання

| Критерій                               | Необхідний доказ                                                                             | Поточний статус                                                       | Відповідальний    |
| -------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------- |
| **Fail-Closed верифікація підпису**    | Тести: відсутній/битий підпис -> `401`, стан не змінено; обидва алгоритми приймаються        | `ВЕРИФІКОВАНО (unit)`                                                 | Security-власник  |
| **Idempotency & FSM**                  | Тести: дубль -> duplicate, hash-конфлікт -> `409`, backward-перехід заборонено               | `ВЕРИФІКОВАНО (unit)`                                                 | Технічний власник |
| **Sandbox-арм**                        | Тести: `validateOptions` і конфіг відхиляють non-`sandbox_` ключі; без env реєструється `[]` | `ВЕРИФІКОВАНО (unit)`                                                 | Security-власник  |
| **PII minimization**                   | Тест: `sender_*`/`card_token` відсутні у збереженому raw payload                             | `ВЕРИФІКОВАНО (unit)`                                                 | Security-власник  |
| **Step-zero spike із sandbox-ключами** | Реальний sandbox-прогін: алгоритм підпису, поля callback, реєстрація hold через API          | `ВИКОНАНО (2026-12-16, sandbox)` — SHA3-256; hold лише через checkout | Технічний власник |
| **Збереження заборони бойових оплат**  | `verify-deployment-containment.mjs` проходить; політика та compose без змін                  | `ДІЄ / VERIFIED`                                                      | Security-власник  |

---

## 5. Безпека та приватність

1. **Мінімізація PII:** номери карток/CVV не обробляються й не зберігаються; у ledger потрапляє лише редаґований розпарсений payload (невідомі поля відсічені схемою; `sender_*`, `card_token`, `customer`, `ip` вирізані).
2. **Санітизоване логування:** лише `order_id`, статус, дія, `durationMs`, correlation id та ім'я спрацьованого алгоритму підпису.
3. **Ізоляція ключів:** ключі — лише серверні env/options; приватний ключ ніколи не надсилається в JSON і не логується; `GET`/`POST`-тіла з підписами не потрапляють у логи.

## 6. Відкат або заміна

1. Видалення env-змінних `LIQPAY_SANDBOX_*` (або їхніх `sandbox_`-значень) вимикає реєстрацію провайдера без жодних інших змін;
2. Поліморфна архітектура Medusa v2 дозволяє замінити провайдера без міграцій структури замовлень.

## 7. Етапи впровадження та подальші кроки

1. **Цей слайс — Sandbox Core + Provider:**
   - Ядро `LiqpaySandboxPaymentAdapter` (hold-only, повне захоплення у v1);
   - Тонка Medusa-обгортка `LiqpayPaymentProvider` (контракт v2.18);
   - Env-gated реєстрація через `liqpayPaymentModules()`; ledger — `PostgresWebhookEventLedger(pool, "liqpay")`;
   - Повний unit-набір: підписи, FSM, ідемпотентність, HTTP-транспорт із stubbed fetch, provider-юніти, env-gating.
2. **Step-zero spike із реальними sandbox-ключами — ВИКОНАНО 2026-12-16:**
   - Підтверджено алгоритм підпису: SHA3-256 (SHA1 відхиляється сервером і checkout-формою);
   - Підтверджено набір полів callback (37) та відповідей API (`hold_completion` -> `success`; `refund` -> `reversed` + `wait_amount:true`);
   - Підтверджено маршрут реєстрації hold: **лише браузерний checkout POST** (серверний `request` відхиляє `hold` з `err_missing`/`card`).
3. **Live enablement (окремий GO):** лише після закриття `COM-1`/`COM-2`/`COM-3`, юридичного рев'ю та окремого рішення власника; до того моменту `allow_live_payment_gateway: false` і відсутність реєстрації у production compose незмінні.
