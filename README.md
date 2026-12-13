# Life-MP — «ЛАЙФ»

Life-MP — український монорепозиторій для багатопостачальницького маркетплейсу. Код у цьому репозиторії підтримує локальну розробку й контрольовані сценарії. Закрита бета `public-demo` працює на `https://life-mp.pp.ua`; **це не комерційний production і не дозвіл на комерційний запуск.**

> **Коротко про межу:** на `https://life-mp.pp.ua` працює закрита бета (`public-demo`) із кабінетом майстра, модерацією та публічною вітриною. Образи зібрано з merge commit PR #199 (`71be6b4`) і закріплено за digest у релізному PR #200 (`b79c11c`, після злиття `e3a9a35`). Комерційний запуск і далі заблокований: бойові платежі, фіскалізація, реальна доставка, виплати та юридична модель не ввімкнені.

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

## Статус розгортання та політика ізоляції (2026-12-13)

Проєкт Life-MP розділений на два контури:

- **Public-demo Closed Beta (`https://life-mp.pp.ua`)** — source commit `71be6b4b975cf9f885cef8a806db0f35b897e2eb` пройшов CI у PR #199 і створив образи в GitHub Release Container Images run 49070513498. PR #200 лише зафіксував перевірені digest для promotion і пройшов CI; злитий commit `e3a9a35b3159dddf3d3eb362554ff7a982500a7b`. Commerce працює з `ghcr.io/georgekgk2/life-commerce@sha256:e77755971d75513d6bf817b7ce9acc04204267d9a98ebbebcd352f7259f8b783`; storefront — з `ghcr.io/georgekgk2/life-storefront@sha256:1971a5ff9bbe5161035b4ef3b3162b10873ba492b0e02d0ded17c441dc51376e`. Перед міграцією створено й перевірено резервну копію `/var/backups/life-mp/demo-71be6b4`. `Migration20261213090000` додала `catalog_listing.approved_snapshot`; лічильники міграцій змінилися з `188 21 5 15` на `189 21 5 15`. Перевірка знайшла 10 схвалених позицій, 10 знімків і 0 розбіжностей. Усі сервіси були healthy після переходу.
- **Перевірка сайту:** домашня сторінка, каталог, збережене, майстри, кошик і вхід у кабінет відповіли HTTP 200 на ширинах 320, 390, 728 і 1366 px. Форма звернення була видима на сторінці позиції. Запит не надсилали; живі операції майстра й реальна відповідь AI в цьому проході не перевіряли.
- **Комерційна межа:** закрита бета не вмикає бойові платежі, фіскалізацію, доставку, виплати або комерційне оформлення замовлень. Відкриті рішення перелічено в `docs/decisions/open-questions.md`.
- **Commercial production** — `STRICT NO-GO` до закриття бізнес-рішень у `docs/decisions/open-questions.md` (`CAT-1..6`, `COM-1..8`, `LOG-1..7`, `EVT-1..7`, `AFF-1..2`) і ADR 0004 (production server isolation).

Релізні образи походять із PR #199 і його перевіреної збірки. PR #200 зафіксував їхні digest, пройшов CI та злився до promotion. Попередня пара образів і перевірений дамп збережені для відкату. Операційні докази зафіксовано у [воротах readiness](docs/decisions/production-readiness-gate.md). Посібник V3 описує використання продукту, а комерційний production gate лишається закритим.

## Безпека

- Не додавайте секрети, auth tokens, PII, реальні документи вендорів або `.env` до Git.
- Не використовуйте `.env.example` як production-конфігурацію.
- Не обходьте decision gates «тимчасовим» checkout, payment, shipment або vendor onboarding.
- Не використовуйте комерційний production runbook для змін `public-demo`; застосовуйте лише окремий погоджений операційний контур із точним образом, резервною копією та міграцією.
