# Life-MP — «ЛАЙФ»

Life-MP — український монорепозиторій для багатопостачальницького маркетплейсу. Код у цьому репозиторії підтримує локальну розробку й контрольовані сценарії. Закрита бета `public-demo` працює на `https://life-mp.pp.ua`; **це не комерційний production і не дозвіл на комерційний запуск.**

> **Коротко про межу:** на `https://life-mp.pp.ua` працює закрита бета (`public-demo`) із кабінетом майстра, модерацією та публічною вітриною. Розгорнутий реліз і докази його перевірки записано у [воротах readiness](docs/decisions/production-readiness-gate.md). Комерційний запуск і далі заблокований: бойові платежі, фіскалізація, реальна доставка, виплати та юридична модель не ввімкнені.

## Перед початком

- Node.js 22;
- pnpm 11;
- Docker Compose через OrbStack або сумісне локальне середовище.

Локальні PostgreSQL, Redis та Meilisearch прив’язані лише до `127.0.0.1`. Вони не є production-інфраструктурою.

## Швидкий старт

```bash
corepack enable
pnpm install
make dev-infra-up
make dev-infra-wait
```

Основні перевірки:

```bash
pnpm docs:check
pnpm format:check
pnpm lint
pnpm build:packages
pnpm typecheck
pnpm test
pnpm build
# повний локальний набір:
pnpm run ci
```

Для повного локального середовища, міграцій, синтетичного seed і тестів використовуйте [посібник локальної розробки](docs/runbooks/local-development.md).

## Локальна вітрина

```bash
pnpm --filter @life/storefront dev
```

Вітрина доступна за адресою [http://127.0.0.1:3100](http://127.0.0.1:3100). За замовчуванням каталог читає локальні fixtures. Це UI-прототип із draft/sandbox-сценаріями; він не приймає бойові платежі та не створює реальні відправлення чи виплати.

Щоб свідомо читати синтетичний каталог із Medusa у development, потрібні `CATALOG_SOURCE=medusa`, `MEDUSA_BACKEND_URL` та явний `ALLOW_SYNTHETIC_CATALOG=true`. У production синтетичні дані мають бути недоступні.

## Поточна реалізація

| Контур                   | Фактична роль                                                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `apps/storefront`        | Next.js App Router: локальна вітрина, fixtures/Medusa catalog seam, пошук, профіль і sandbox UX.                                   |
| `apps/commerce`          | Medusa v2.18.0 із модулем `marketplace`: vendor/listing/moderation/compliance, customer-order/review тестові межі та локальні API. |
| `packages/types`         | Спільні TypeScript-контракти DTO каталогу, customer orders/reviews і sandbox-моделей.                                              |
| `packages/config`        | Типізовані конфігурації та правила інструментів.                                                                                   |
| `apps/cms`               | Структурна межа без Payload runtime; Payload заблокований відповідно до ADR 0005.                                                  |
| `docker-compose.dev.yml` | Лише локальні PostgreSQL 16, Redis 7 і Meilisearch; прикладні застосунки запускаються окремо.                                      |

## Що прямо не є реалізованим production-контуром

- юридичний продавець та одержувач коштів;
- платіжний еквайринг, ідемпотентні бойові webhook-и та повернення;
- ПРРО/фіскалізація;
- реальний API Нової Пошти, бойові ЕН/ТТН і fulfillment SLA;
- vendor settlements, affiliate payouts і booking;
- production auth/onboarding для комерційного запуску (живе лише invite-only бета-кабінет майстра), public regulated claims та CMS runtime;
- комерційний production server і promotion для комерційного запуску (живе лише `public-demo` closed-beta хост; див. [посібник покупця й майстра V3](docs/runbooks/life-v3.md) та [аварійне відновлення](docs/runbooks/disaster-recovery.md)).

Внутрішні кошик, checkout, order split, escrow та tracking fixtures можуть існувати як **sandbox/draft** для UI або тестів. Вони не є фінансовою, юридичною чи логістичною операційною системою. Commerce capability guard у `apps/commerce/src/index.ts` навмисно залишає checkout, payment, fiscalization, order split, shipment, affiliate payout і booking поза production scope.

## Куди дивитися далі

- [Карта документації та ієрархія джерел](docs/README.md)
- [Реєстр документації, статусів і власників](docs/documentation-register.md)
- [Межі запуску](docs/decisions/launch-scope.md)
- [Реєстр відкритих рішень](docs/decisions/open-questions.md)
- [Огляд фактичної архітектури](docs/architecture/overview.md)
- [ERD v1](docs/architecture/erd-v1.md)
- [Ворота production readiness](docs/decisions/production-readiness-gate.md)

## Статус розгортання та політика ізоляції (2026-12-24)

Проєкт Life-MP розділений на два контури:

- **Public-demo Closed Beta (`https://life-mp.pp.ua`)** — розгорнуто `DEMO-UPDATE-7fc5445`. Digest образів, резервну копію, результати живих перевірок і непідтверджені пункти записано у [воротах readiness](docs/decisions/production-readiness-gate.md), історію релізів — в [ADR 0013](docs/adr/0013-immutable-container-pipeline-and-promotion.md).
- **Комерційна межа:** закрита бета не вмикає бойові платежі, фіскалізацію, доставку, виплати або комерційне оформлення замовлень. Відкриті рішення перелічено в `docs/decisions/open-questions.md`.
- **Commercial production** — `STRICT NO-GO` до закриття бізнес-рішень у `docs/decisions/open-questions.md` (`CAT-1..6`, `COM-1..8`, `LOG-1..7`, `EVT-1..7`, `AFF-1..2`) і ADR 0004 (production server isolation).

Кожен реліз `public-demo` збирається один раз із `main`, закріплюється за digest в окремому PR і розгортається лише з дозволу власника. Попередня пара образів і резервна копія лишаються для відкату. [Посібник V3](docs/runbooks/life-v3.md) описує використання продукту, а комерційний production gate лишається закритим.

## Безпека

- Не додавайте секрети, auth tokens, PII, реальні документи вендорів або `.env` до Git.
- Не використовуйте `.env.example` як production-конфігурацію.
- Не обходьте decision gates «тимчасовим» checkout, payment, shipment або vendor onboarding.
- Не використовуйте комерційний production runbook для змін `public-demo`; застосовуйте лише окремий погоджений операційний контур із точним образом, резервною копією та міграцією.
