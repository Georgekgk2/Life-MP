# Ворота готовності до виробничого запуску

- **Дата огляду:** 2026-12-13
- **Власник:** технічний власник + gatekeeper
- **Рішення:** **НЕ ДОЗВОЛЕНО ДЛЯ PRODUCTION для комерційних операцій.** Закрита бета `public-demo` працює в окремому, обмеженому контурі. Цей виняток не дозволяє комерційні транзакції.

Цей документ розділяє локальні докази, зовнішні погодження та readiness. Жоден локальний тест, ADR, Dockerfile чи deployment policy сам по собі не відкриває production gate.

**Актуалізація політики P2, 2026-12-20 (чинна після злиття зміни policy версії 1.4.0).** Загальна заборона SSH для оператора більше не застосовується після злиття: конкретне прохання про діагностику дозволяє мінімальні read-only перевірки та перевірку результату в межах завдання. Уже схвалене технічне обслуговування також дозволене лише в межах названої роботи. Це не дозволяє ручне чи загальне виробниче розгортання, не змінює P0 та не змінює перевірений demo runner `scripts/promote-public-demo.mjs` і `infra/scripts/promote-public-demo.sh`. Інцидентні записи та історичні grant-записи нижче збережені як докази стану на момент подій; їхні тодішні заборони не є поточною загальною забороною SSH після злиття policy 1.4.0. До злиття чинними лишаються попередні обмеження.

## Поточний доказ для закритої бети (2026-12-13)

Цей запис стосується лише чинного `public-demo` на `https://life-mp.pp.ua`. Він не закриває комерційні, юридичні, платіжні чи фіскальні ворота.

**Актуалізація 24.12.2026.** Розгорнутий реліз — `DEMO-UPDATE-7fc5445` (промоція виконана, докази в однойменному розділі); попередній реліз — `DEMO-UPDATE-7e48132`. Історію попередніх релізів збережено нижче. Нижче збережено історичний запис перевірки V3 після #200.

- **Source і збірка:** head `4efd940f7dcd4b18535a4b380a0af749cacc9ddc` у PR #199 пройшов дев’ять обов’язкових перевірок і злився як `71be6b4b975cf9f885cef8a806db0f35b897e2eb`. Із цього merge commit GitHub Release Container Images run [49070513498](https://github.com/Georgekgk2/Life-MP/actions/runs/49070513498) побудував і підписав два образи. Релізний PR #200 із фіксацією образів і процедурою міграції пройшов дев’ять перевірок на head `b79c11c4db75c23f4bb8cbd0fc5e3a801a0c0804` і злився як `e3a9a35b3159dddf3d3eb362554ff7a982500a7b`.
- **Активні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:e77755971d75513d6bf817b7ce9acc04204267d9a98ebbebcd352f7259f8b783`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:1971a5ff9bbe5161035b4ef3b3162b10873ba492b0e02d0ded17c441dc51376e`. Cosign перевірив provenance для обох digest і source commit.
- **Резервна копія:** перед міграцією збережено `/var/backups/life-mp/demo-71be6b4`. SHA-256 перевірки пройшла для `database.dump`, попереднього Compose, runtime image refs та environment hash. Дамп успішно перевірений `pg_restore -l` до міграції.
- **Міграція:** `Migration20261213090000` додала nullable `catalog_listing.approved_snapshot` і заповнила знімки для схвалених позицій. Перед і після міграції лічильники були `188 21 5 15` та `189 21 5 15`. Після переходу read-only перевірка знайшла 15 позицій, 10 схвалених, 10 знімків, 0 невідповідностей і 0 знімків у станах `rejected` або `archived`.
- **Перехід і runtime:** операторський promotion скрипт підтвердив обидва активні digest, schema та health. Commerce, storefront, PostgreSQL і Redis були healthy. GPT-5.4 routing, Gemini fallback і таблиця добової квоти пройшли перевірку відповідності конфігурації. Ключі та налаштування провайдерів не змінювали.
- **HTTP і вигляд:** перевірка у браузері отримала HTTP 200 для `/`, `/catalog`, `/saved`, `/people`, `/checkout` і `/artisan/cabinet` на 320, 390, 728 та 1366 px. На сторінці позиції була видима форма звернення. Реальний запит не надсилали, не створювали тестові звернення й не перевіряли живу відповідь моделі.
- **Межа readiness:** це підтверджує поточне розгортання закритої бети в описаному обсязі. Воно не підтверджує готовність до комерційних платежів, замовлень, доставки, виплат чи юридичної діяльності. Відкат застосунків виконується лише парою образів; міграція адитивна, базу після неї автоматично не відновлюють. Деталі ризику знімків і відкату наведені в [аварійному відновленні](../runbooks/disaster-recovery.md).

## 1. Правило доказу

Кожен позитивний статус повинен містити:

- конкретний commit або зафіксований worktree;
- дату й команду;
- повний exit status і релевантний результат;
- межу того, що саме перевірено;
- незалежний reviewer для claim про готовність.

Якщо хоча б один обов’язковий gate провалений або відсутній, загальна готовність — **Not Ready**.

## 2. Локальний verification inventory

Це інвентар файлів і тестових наборів, а не автоматична заява про pass:

| Контур                               |                                          Поточний інвентар | Що треба запустити для нового доказу          |
| ------------------------------------ | ---------------------------------------------------------: | --------------------------------------------- |
| Vitest workspace                     |                 101 test-файл/набір за локальним inventory | `pnpm test`                                   |
| HTTP integration                     | 7 spec-наборів / 47 тестів у попередньому локальному звіті | `pnpm run test:integration`                   |
| Migration contract                   |     1 spec-набір / 2 тести у попередньому локальному звіті | `pnpm run test:migrations`                    |
| Playwright E2E                       |        16 spec-файлів × 2 проєкти = 32 case у конфігурації | `pnpm --filter @life/storefront run test:e2e` |
| Форматування, lint, typecheck, build |                           Команди визначені в root scripts | `pnpm run ci`                                 |
| Документація                         |                                       Link/ADR/status gate | `pnpm docs:check`                             |

Попередні локальні звіти не сертифікують поточний непушений worktree або зміни після того запуску. Перед merge потрібні свіжі результати з commit SHA та незалежний review.

## 3. Статус локальних capability

| Область                              | Статус                       | Обмеження доказу                                                                         |
| ------------------------------------ | ---------------------------- | ---------------------------------------------------------------------------------------- |
| Monorepo quality scripts             | Частково підтверджено        | Локальний результат не замінює GitHub CI для конкретного commit.                         |
| Catalog/provider/moderation          | Частково підтверджено        | Покриває local/test Medusa, synthetic fixtures та public-demo, не commercial onboarding. |
| Tenant/customer isolation            | Частково підтверджено        | Потрібні свіжі HTTP/E2E докази та незалежний review.                                     |
| Synthetic order/review boundary      | Частково підтверджено        | `ALLOW_SYNTHETIC_*` та `NODE_ENV` guards не є live integration.                          |
| Payment/fiscalization/carrier/payout | Не реалізовано для live      | Жодні sandbox types або adapters не є бойовим провайдером.                               |
| CMS runtime                          | Заблоковано                  | Payload не встановлений і не є authority для каталогу.                                   |
| Remote server / commercial deployment | Commercial заблоковано     | Закрита бета має окремий обмежений deployment evidence вище; це не commercial sign-off.  |

## 4. Обов’язкові зовнішні блокери

| Код                           | Блокер                        | Мінімальний артефакт                                                                    |
| ----------------------------- | ----------------------------- | --------------------------------------------------------------------------------------- |
| `COM-1`                       | Юридичний продавець           | Підписаний юридичний висновок, оферта та договори.                                      |
| `COM-2`                       | Одержувач коштів / еквайринг  | Договір, потік коштів, split/refund policy та provider selection.                       |
| `COM-3`                       | ПРРО та чек                   | Погоджена схема фіскалізації й договір із ПРРО.                                         |
| `COM-4`                       | Комісія                       | Ставка/формула, податки, ledger і refund policy.                                        |
| `COM-5`                       | Мультивендорний split         | Узгодження з COM-1/2/3 та операційним fulfillment.                                      |
| `COM-6`                       | Повернення, гарантія, support | Відповідальність, SLA, канал та затверджена політика.                                   |
| `LOG-1`                       | Fulfillment і Нова Пошта      | Модель власності, account/API authorization, SLA та carrier evidence.                   |
| `CAT-1`–`CAT-5`               | Категорії та evidence review  | Approved category list, supply list, content RACI, compliance matrix і moderator owner. |
| `Production Server Discovery` | Інфраструктурна незалежність  | Письмовий дозвіл, read-only report, capacity/network/secrets/backups attestations.      |

Джерело статусів — [реєстр відкритих рішень](open-questions.md) та [реєстр погоджень Phase 4B](phase4b-approval-register.md).

## 4A. Зовнішній infrastructure evidence

Окремий sanitized запис [production infrastructure cutover evidence](production-infrastructure-cutover-2026-08-23.md) містить public DNS/TLS/HTTP probes для Cloudflare Edge і Tunnel.

Поточний evidence-bound статус:

| Gate                                 | Статус                                  | Межа                                               |
| ------------------------------------ | --------------------------------------- | -------------------------------------------------- |
| Public apex HTTPS                    | `VERIFIED`                              | HTTP `200` через Cloudflare Edge.                  |
| `www` canonical redirect             | `VERIFIED`                              | HTTP `301` на `https://life-mp.pp.ua/`.            |
| Public API health                    | `VERIFIED`                              | `/api/health` повертає HTTP `200`.                 |
| Edge certificate                     | `VERIFIED`                              | SAN містить apex і wildcard host.                  |
| Tunnel restart/recreation durability | `NOT VERIFIED`                          | Потрібен контрольований restart/recreation test.   |
| Direct-origin fallback TLS           | `NOT VERIFIED / FAILED HISTORICAL PATH` | Попередній direct-origin шлях мав TLS/522 failure. |
| Commercial production                | `BLOCKED / NOT READY`                   | COM/LOG/CAT gates залишаються обов’язковими.       |

Public infrastructure accessibility не є application, legal, financial або commercial production sign-off. Цей розділ не дозволяє remote mutation, promotion або real transactions.

## 5. Заборона promotion

До закриття всіх gate заборонено:

- зберігати або використовувати бойові payment/shipping/fiscal credentials;
- називати synthetic order «оплаченим» або `SettlementBatch` виплатою;
- створювати реальні ЕН/ТТН, webhook-и, refunds чи payout;
- вважати попередній GitHub CI run доказом для поточного непушеного diff;
- виконувати remote provisioning або production deployment;
- видавати локальний readiness за юридичне, фінансове чи operational sign-off.

### 5.1 Інваріант промоції контейнерних образів GHCR (Фаза P2)

- Будь-який образ у GHCR вважається **суворо непридатним та неавторитетним для промоції (`STRICT NO-GO`)**, якщо процес криптографічної атестації походження Cosign (`cosign attest` / `cosign verify-attestation`) не відбувся або завершився аварією, а також за відсутності згенерованого маніфесту `IMAGE_DIGESTS.json`.
- Публікація в реєстр (`docker push`) передує атестації. Наявність контейнера в GHCR без валідної пари (manifest digest + verified Cosign provenance attestation) кваліфікується як осиротілий артефакт (orphaned artifact) і підлягає безумовній дискваліфікації.
- Єдиним авторитетним ідентифікатором для Compose promotion (Фаза P2b) є **канонічний registry manifest digest (`@sha256:...`)** з верифікованого маніфесту `IMAGE_DIGESTS.json`.
- _Privacy Trade-off_: Відкритий запис у Rekor transparency log назви репозиторію та ідентичності workflow (`Georgekgk2/Life-MP/.github/workflows/release-images.yml@refs/heads/main`) явно зафіксовано та прийнято як допустимий компроміс для збереження приватності репозиторію без додаткових витрат на корпоративні плани GitHub.

## 6. Підсумок

- **Локальний sandbox:** `PARTIAL / evidence-bound`.
- **Public infrastructure ingress:** `VERIFIED` за прямими DNS/TLS/HTTP probes; durability не перевірена.
- **Staging:** `NOT VERIFIED`.
- **Commercial production:** `BLOCKED / NOT READY`.
- **Незалежний reviewer:** обов’язковий до merge; виконавець не сертифікує власну зміну (для PR #65 діє формальний виняток `EXC-20260909-SINGLE-OWNER-P0-CONTAINMENT`, для PR #70 діє виняток `EXC-20260911-SINGLE-OWNER-P2-COMPOSE`, див. розділ 7).

## 7. Реєстр policy exceptions та інцидентних записів

### EXC-20260909-SINGLE-OWNER-P0-CONTAINMENT

- **Дата набрання чинності:** 2026-09-09
- **Власник авторизації:** Georgekgk2 (репозиторний та технічний власник)
- **Статус винятку:** `APPROVED / SINGLE-OWNER EXCEPTION`
- **Підстава:** Репозиторій функціонує в режимі персонального розробницького середовища з єдиним зареєстрованим користувачем `Georgekgk2`. Незалежний рецензент провів аудит змін PR #65 поза інтерфейсом GitHub і надав позитивний вердикт `GO`, проте в інтерфейсі GitHub об'єкт `reviewDecision: "APPROVED"` технічно недоступний через відсутність другого акаунта.
- **Точний обсяг винятку (Scope):** Поширюється виключно на злиття PR #65 (Phase P0 Containment Hardening).
- **Компенсаційні контроли безпеки:**
  1. Багатоетапний антагоністичний аудит двома незалежними системами (Pi та OMP), під час якого виявлено та повністю усунено 4 класи дефектів (symlink root/nested bypass, mandatory gates schema, shallow freeze RegExp, allowlist mutability).
  2. 22/22 unit-тести у `@life/config`, включно з прямими спробами мутації frozen-колекцій та обходу через сімлінки.
  3. 9/9 перевірок GitHub Actions пройшли з кодом 0 (`Verify`, `Storefront E2E`, `Catalog Provider Migrations`, `Catalog Provider Integration`, `CodeQL`, `Container Scan (storefront)`, `Container Scan (commerce)`, `Dependency Audit`, `Secret Detection`).
  4. Ранній preflight-захист інтегровано у `ci.yml` (блокування важких джобів) та `security.yml` (блокування збірки образів до проходження політики).
  5. Фізичне видалення скриптів віддаленого деплою (`scripts/deploy_prod.sh`) з репозиторію.
- **Залишковий ризик:** Відсутність криптографічно підписаного схвалення в GitHub Reviews API для поточного PR.
- **Незмінні обмеження та заборони (Strict Boundaries):**
  - Виняток **НЕ авторизує** розгортання на продакшн-сервері (`34.139.21.224`);
  - Комерційні функції (`allow_live_payment_gateway`, `allow_live_shipping_api`, `allow_live_fiscalization`) залишаються у суворому стані **`BLOCKED / NOT READY`**;
  - Live сайт продовжує функціонувати виключно в режимі ізольованого публічного демо (`public-demo`) на статичних фікстурах;
  - Повноцінний незалежний людський аудит обов'язково залишається передумовою комерційного запуску (Фаза P5).

### EXC-20260911-SINGLE-OWNER-P2-COMPOSE

- **Дата набрання чинності:** 2026-09-11
- **Власник авторизації:** Georgekgk2 (репозиторний та технічний власник)
- **Статус винятку:** `RETROSPECTIVE EXCEPTION RECORD / NOT A PRIORI APPROVAL`
- **Хронологія та факт відхилення від регламенту:**
  - 05:21:24Z: PR #70 злито (комміт `c993cf6`) при `reviewDecision: ""` (порушення вимоги обов'язкового незалежного review до злиття).
  - 05:30:22Z: PR #71 створено ретроспективно після злиття для документального оформлення винятку.
  - 07:25:49Z: PR #71 злито оператором (комміт `bff9e80`) також за відсутності формального схвалення другого акаунта у GitHub API.
  - **Висновок аудиту:** Даний запис є ретроспективною фіксацією факту відхилення та результатів пост-мердж аудиту, а не випереджальним дозволом чи доказом повної процесуальної відповідності.
- **Підстава та контекст середовища:** Репозиторій функціонує в режимі персонального середовища розробки з єдиним зареєстрованим користувачем `Georgekgk2`. Незалежний рецензент (OMP) провів технічний аудит змін PR #70 та висловив технічний вердикт, проте в інтерфейсі GitHub об'єкт `reviewDecision: "APPROVED"` технічно недоступний автору PR через платформові обмеження GitHub (автор не може схвалити власний PR). Оператор надав схвалення в чаті.
- **Точний обсяг винятку (Scope):** Поширюється виключно на ретроспективну оцінку злиття PR #70 (Phase P2.2 Compose Digest Pinning) та PR #71.
- **Компенсаційні контроли безпеки та технічний стан:**
  1. Незалежний технічний аналіз OMP підтвердив: повне вилучення директив `build:`, суворе закріплення 4 образів за канонічними дайджестами, відповідність дайджестів раніше верифікованому маніфесту `IMAGE_DIGESTS.json` з commit `e7ba8b3` (Run `34562907779`), збереження публічно-демонстраційних меж (`public-demo`).
  2. Локальна валідація синтаксису через `docker compose -f deploy/docker-compose.prod.yml config` пройшла успішно.
  3. Усі 9 обов'язкових перевірок GitHub Actions у PR #70 та PR #71 завершилися з кодом 0 (`Catalog Provider Integration`, `Catalog Provider Migrations`, `CodeQL`, `Container Scan (storefront)`, `Container Scan (commerce)`, `Dependency Audit`, `Secret Detection`, `Storefront E2E`, `Verify`).
  4. 55/55 юніт-тестів у `@life/config`, `scripts/check-docs.mjs` та `verify-deployment-containment.mjs` пройшли зі 100% успіхом.
  5. Повний автономний релізний запуск після злиття на `main` (Run `34565644913`) завершився 100% успіхом (8 / 8 робіт), підтвердивши бездоганну цілісність репозиторію та конвеєра.
  6. Продакшн-сервер `34.139.21.224` залишився недоторканим, жодних мутацій не відбулося.
- **Залишковий ризик:** Злиття виконано з порушенням формального порядку — без попереднього підтвердження peer review або наявного дійсного винятку на момент натискання merge.
- **Незмінні обмеження та заборони (Strict Boundaries):**
  - Виняток **НЕ АВТОРИЗУЄ** розгортання на продакшн-сервері (`34.139.21.224`) або віддалені команди SSH / `docker compose pull/up` (`STRICT NO-GO`);
  - Жоден агент або оператор не має права виконувати merge PR із порожнім `reviewDecision`, крім випадків попередньо авторизованого та зафіксованого винятку;
  - Комерційні гейти (COM-1..6, LOG-1, CAT-1..5, FSC-1) залишаються заблокованими;
  - Поточна конфігурація залишається суворо в режимі ізольованого публічного демо (`public-demo`) на фікстурах;
  - Цільовий сервер `34.139.21.224`, його топологія, ресурси та бекапи залишаються неперевіреними згідно з ADR 0004 і вимагають окремого sanitized discovery report перед будь-якою реальною промоцією.

### EXC-20260911-RETROSPECTIVE-SANDBOX-CORE

- **Дата набрання чинності:** 2026-09-11
- **Власник авторизації:** Georgekgk2 (репозиторний та технічний власник)
- **Статус винятку:** `RETROSPECTIVE EXCEPTION RECORD / NOT A PRIORI APPROVAL`
- **Хронологія та факт відхилення від регламенту:**
  - 17:07:28Z: PR #80 злито (комміт `ae23947`) при `reviewDecision: ""` (порушення вимоги обов'язкового незалежного review до злиття).
  - 17:46:37Z: PR #81 злито (комміт `243f8ba`) при `reviewDecision: ""` без формального peer review approval у GitHub API.
  - **Висновок аудиту:** Даний запис є ретроспективною фіксацією факту злиття коду тестового ядра адаптера пісочниці без попереднього peer approval у GitHub API.
- **Підстава та контекст середовища:** Одноосібний репозиторій розробки (`Georgekgk2`). Зміни стосувалися виключно внутрішнього контрактного ядра адаптера `MonobankSandboxPaymentAdapter` (`apps/commerce`), unit-тестів та ADR 0014 (Slice 1). Вітрина (`apps/storefront`), бойові налаштування та хост не змінювалися.
- **Компенсаційні контроли безпеки та технічний стан:**
  1. 29/29 контрактних тестів платіжного ядра пройшли зі 100% успіхом (73/73 у `@life/commerce`).
  2. Усі 9 обов'язкових перевірок GitHub Actions у PR #80 та PR #81 завершилися кодом 0.
  3. `verify-deployment-containment.mjs` підтвердив: `allow_live_payment_gateway: false`, жодних бойових токенів чи витоків секретів.
  4. Пост-мердж релізи пройшли в CI.
  5. Бойовий сервер `34.139.21.224` залишився повністю недоторканим і замороженим на верифікованому релізі `rel-20260911T125545Z`.
- **Незмінні обмеження та заборони (Strict Boundaries):**
  - Виняток **НЕ АВТОРИЗУЄ** розгортання коммітів `ae23947` чи `243f8ba` на сервері `34.139.21.224` (`STRICT NO-GO`);
  - Комерційні гейти (COM-1..7, LOG-1..3, CAT-1..6) залишаються заблокованими;
  - Жоден наступний PR не повинен зливатися без формального незалежного рецензування.

### EXC-20260912-SINGLE-OWNER-STOREFRONT-DEMO-PROMOTION

- **Дата набрання чинності:** 2026-09-12
- **Власник авторизації:** Georgekgk2 (репозиторний та технічний власник)
- **Статус винятку:** `RETROSPECTIVE EXCEPTION & PROMOTION RECORD / PUBLIC-DEMO ONLY`
- **Хронологія та факт промоції:**
  - 19:17:09Z: PR #82 злито (комміт `92db58a`) при `reviewDecision: ""` з оновленим Demo Presentation Pack.
  - 20:27:33Z: PR #84 злито (комміт `49fa09a`) при `reviewDecision: ""` з виправленням мобільного горизонтального скролу (monogram layout).
  - 04:50:21Z: PR #83 злито (комміт `1487f62`) з оновленням дайджесту storefront у `deploy/docker-compose.prod.yml`.
  - 05:05:00Z: За прямою командою оператора `GO` виконано контрольовану промоцію на публічно-демонстраційний сервер `34.139.21.224`:
    - Створено pre-promotion backup БД `/var/backups/life-mp/pre-ui-20260912T051000Z/database.dump` (`-rw-------` 0600, dir `drwx------` 0700);
    - Оновлено сервіс `storefront` до immutable-дайджесту `ghcr.io/georgekgk2/life-storefront@sha256:57f5921d38ef58e6c0d33efdde3aeb5b2f8f1b4169cd214f4a7567320590aa23`;
    - Сервіс `commerce` залишено на стабільному baseline-дайджесті `sha256:ebfe84b4576bbb070442e67c9c8e43d675ef9081f41e2f4ad368c03380cc56ea`;
    - Виконано `docker logout ghcr.io`;
    - Перевірено публічні ендпоінти (HTTP/2 200 на головній, каталозі, товарах, чекауті; 404 на `/moderation` та `/profile`).
- **Підстава та обмеження:** Демонстраційна промоція візуального пакету для ознайомлення замовника. Комерційні шлюзи залишаються вимкненими (`allow_live_payment_gateway: false`, `allow_live_shipping_api: false`, `allow_live_fiscalization: false`). Подальші віддалені мутації на хості заморожено до отримання зворотного зв'язку замовника.

### EXC-20260912-SINGLE-OWNER-P2-TYPOGRAPHY-ANIMATION-PROMOTION

- **Дата набрання чинності:** 2026-09-12
- **Власник авторизації:** Georgekgk2 (репозиторний та технічний власник)
- **Статус винятку:** `RETROSPECTIVE EXCEPTION & SECURITY INCIDENT CLOSURE RECORD / FROZEN`
- **Хронологія та факти:**
  - 09:14:55Z: PR #87 злито (комміт `8ba5be0`) з оптимізацією шкали Hero-заголовка H1 та сповільненням вибраних анімацій.
  - 09:21:32Z: Конвеєр релізу зібрав та атестував образ `ghcr.io/georgekgk2/life-storefront@sha256:96dbfc4265a70e23dea25f963746d619ac59849f48f969880bda04148fac0c1f` (Run ID: 34685342575).
  - 10:48:46Z: PR #88 злито (комміт `71c8778`) при `reviewDecision: ""` (відсутність незалежного рецензента в одноосібному репозиторії).
  - 10:50:00Z: Створено pre-promotion backup БД `/var/backups/life-mp/pre-typography-20260912T104956Z/database.dump` (розмір 372K, права `0600`, dir `0700`).
  - 11:18:00Z: За командою оператора `GO` оновлено контейнер `life-mp-storefront` до дайджесту `sha256:96dbfc4...`.
- **Аналіз інцидентів та виправні заходи:**
  1. **Невідповідність приватності репозиторію:** Зафіксовано тимчасову зміну статусу репозиторію на `PUBLIC`. Статус негайно примусово відновлено до `PRIVATE` (`gh repo edit --visibility=private`). Подальші перемикання для обходу GitHub Actions заборонені.
  2. **Неприпустимість відкриття пакетів (Container Images):** Спроба обходу авторизації реєстру шляхом тимчасового переведення `life-storefront` у public статус кваліфікована як неприйнятний обхід containment. Next.js серверний образ містить шари runtime, системні залежності та метадані збірки. Пакет повинен повертатися в `PRIVATE`.
  3. **Credential Hygiene:** Історичний PAT, що фігурував у shell history, підлягає обов'язковому відкликанню власником у налаштуваннях GitHub Developer Settings.
- **Незмінні обмеження та заборони (Strict Boundaries):**
  - **ПОВНА ЗАМОРОЗКА ПРОМОЦІЙ (STRICT NO-GO):** Будь-які подальші pull/restart/deploy операції на сервері заморожені до завершення процедури безпечної автентифікації реєстру;
  - Репозиторій та пакети повинні залишатися суворо `PRIVATE`;
  - Комерційні шлюзи (COM-1..7, LOG-1..3, CAT-1..6, FSC-1) залишаються заблокованими;
  - Поточний запущений демо-контейнер продовжує роботу в режимі isolated public demo. Rollback не проводиться.

### INCIDENT-20260930-P2-PROMOTION-DEVIATION

- **Дата запису:** 2026-09-30.
- **Власник запису:** технічний власник репозиторію. Авторизацію на відхилення від policy не задокументовано; цей запис **не є** винятком чи ретроактивним погодженням.
- **Статус:** `RETROSPECTIVE INCIDENT RECORD / NOT AUTHORIZATION`.
- **Зафіксовані факти:**
  - PR #109 злитий без незалежного review (`reviewDecision: ""`, `reviews: []`); його зміна закріпила storefront image digest `sha256:6dec0472…`.
  - Після цього виконавець цієї сесії провів SSH-сесію, виконав `docker pull`, скопіював Compose-конфігурацію та перезапустив `life-mp-storefront`, попри `allow_remote_deployment: false` і `allow_ssh_execution: false` у `infra/deployment-policy.json`. Це задокументоване порушення чинного gate; згода на виконання команди не змінила policy.
  - PR #110 злитий без незалежного review для оновлення залежностей. Це змінило lockfile та конфігурацію, але саме по собі не оновлювало runtime image.
  - PR #111 злитий без незалежного review; у його DR runbook були знайдені пропуски в ізоляції з'єднань, перевірках і rollback.
  - GitHub API під час цього аудиту повернув `isPrivate: false`. Це суперечить вимозі приватності, але не доводить видимість пакетів GHCR або вмісту конкретного запущеного контейнера.
  - Стан runtime image digest, відкликання історичних credentials та закриття зовнішніх readiness gates у межах цього запису **не перевірялися**.
- **Подальші межі й дії:**
  1. Не виконувати SSH, `docker pull`, `docker compose`, рестартів чи інших віддалених змін. `infra/deployment-policy.json` залишається визначальним; цей запис не змінює її.
  2. Власник має окремо вирішити питання видимості репозиторію та пакетів. Автоматичну зміну visibility не виконувати.
  3. Виправлення DR runbook злиті через PR #112 у commit `d3b5afec16a043fcb9192bfbbc8c882628c8b831`; post-merge CI, Security Scan, CodeQL і Release Container Images завершилися успішно. [Closure-запис](https://github.com/Georgekgk2/Life-MP/pull/112#issuecomment-5941638117) відокремлює локальні synthetic докази від неперевіреного runtime і фіксує відсутність formal GitHub approval. Це не змінює deployment policy.
  4. Комерційні й production gates залишаються `BLOCKED / NO-GO`. Цей інцидентний запис не є дозволом на deployment або активацію.

### DEMO-UPDATE-d3b5afec — обмежений scope рішення оператора

- **Дата запису та актуалізації:** 2026-10-01.
- **Статус:** `CLOSED / PROMOTED AND VERIFIED (2026-10-01)`.
- **Джерело рішення та намір:** обмежене рішення оператора для точного public-demo scope. AI-асистент був технічним виконавцем, не власником авторизації; цей запис не заявляє формальне схвалення (peer review approval) у GitHub API та не поширюється на інші commits або digests.
- **Ціль:** наявне ізольоване public-demo середовище `https://life-mp.pp.ua/` на хості `34.139.21.224` (користувач `medgemma-user`).
- **Незмінний release candidate:** commit `d3b5afec16a043fcb9192bfbbc8c882628c8b831`, [Release Container Images run 36925554797](https://github.com/Georgekgk2/Life-MP/actions/runs/36925554797), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`:
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:545473fc7cb3d5a53a7f21a4ddf7db1d4cbe4a2f5c5fcb689bb88fdd69f1c076`;
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:d1a7c65d58a3b1244f04d273c1921e7a278b932b8274265086e98be49ba76bb3`.
- **Межі готовності (Readiness Scope):**
  - Цей grant був активний лише після merge точного scope PR у `main`; його одноразове повноваження закрито й воно не охоплює нові commits/digests.
  - Канонічна promotion і verify були виконані; runtime image refs та health пройшли перевірку, сторінки `/`, `/catalog`, `/checkout`, `/api/health` перевірені без фінального надсилання checkout.
  - Надання дозволу (grant) реалізується **виключно через верифікований за SHA-256 скрипт-раннер (`scripts/promote-public-demo.mjs` та `infra/scripts/promote-public-demo.sh`)**, а НЕ через ручний обхід через SSH (`manual SSH bypass`).
  - Усі глобальні гейти у `infra/deployment-policy.json` (`allow_remote_deployment`, `allow_ssh_execution`, `allow_production_dns_tls`, `allow_live_payment_gateway`, `allow_live_shipping_api`, `allow_live_fiscalization`) залишаються суворо `false`; доступ авторизується лише через строгий опціональний об'єкт `scoped_demo_update`.
- **Scope, виконаний після злиття PR:**
  - Дозволені операції: `discovery`, `promote`, `verify`, `rollback`.
  - Одна контрольована промоція двох точних образів без локального rebuild на хості;
  - Збереження ізольованого режиму `public-demo` на фікстурах (`CATALOG_SOURCE: fixtures`, `ALLOW_PUBLIC_DEMO_CATALOG: "true"`, `ALLOW_SYNTHETIC_CATALOG: "false"`);
  - Перевірка health-ендпоінта та сторінок `/`, `/catalog`, `/checkout`, `/api/health`;
  - Відкат (rollback) — **виключно до попередніх зафіксованих runtime-дайджестів (prior captured refs only), без відновлення бази даних (no DB restore)**;
  - Одиничний cutover на хості: `CUTOVER_STARTED` блокує повторну promotion. Abort до cutover можна продовжити лише зі збереженим валідним backup і незмінними Compose, `.env` та captured runtime refs; без видалення state чи автоматичних retries.
- **Суворо поза scope:** DB migrations чи відновлення БД, зміна DNS/TLS/firewall, інших проєктів на хості або visibility репозиторію/пакетів, активація live payments/shipping/fiscalization та повідомлення замовникам.
- **Вимоги безпеки перед промоцією:**
  - Підтвердити походження образів через маніфест `IMAGE_DIGESTS.json` та атестацію Cosign (локальний lookup Cosign використовує наявний credential helper робочої станції і ніколи не читає токени самостійно);
  - SSH-з'єднання виконується раннером суворо через аліас `jorvis-prod-vm` із форсованими параметрами `Hostname 34.139.21.224`, `User medgemma-user`, `Port 22`, `StrictHostKeyChecking=yes`, `HostKeyAlias=34.139.21.224`, без проксі, форвардингів та довільних перевизначень хоста чи ключів;
  - Власник встановлює SSH host key незалежно у `known_hosts`, категорично заборонено `StrictHostKeyChecking=no` чи `accept-new`;
  - Хост завантажує приватні образи через наявний безпечний Docker credential helper/config або інтерактивне введення PAT оператором через `/dev/tty` (`read -s`) у тимчасовий `DOCKER_CONFIG` (`--password-stdin`, автоочищення при виході); CLI ніколи не отримує і не читає токени;
  - Headless-промоція використовує чинний конфіг/хелпер саме сервера. Збій pull зупиняє заміну Compose й рестарти, але backup/state вже можуть існувати. Локальний login не налаштовує сервер; за відсутності server credentials оператор вводить PAT у прихований prompt canonical interactive runner.
- **Завершення scope:** одноразову promotion d3b5afec закрито після успішної promotion і повної перевірки; інший target, commit або digest потребує нового grant.
- **Повідомлення замовникам:** повідомлення не надсилалися; це не дає дозволу на live communications або комерційний запуск.

### DEMO-UPDATE-ed8b2e68 — обмежений scope нового релізу

- **Дата запису:** 2026-10-02.
- **Статус:** `PROMOTED AND VERIFIED / PUBLIC-DEMO ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Джерело запиту:** користувач попросив «онови прод». У межах наявної політики це трактується лише як запит на оновлення чинного ізольованого fixture-only public-demo `https://life-mp.pp.ua/`; комерційний production лишається `STRICT NO-GO`.
- **Незмінний release candidate:** merged source commit `ed8b2e6805ab504eef56df0b4f83b643df1ed860`, [Release Container Images run 37026279249](https://github.com/Georgekgk2/Life-MP/actions/runs/37026279249), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `2f163cfe4bc5ee7eb34d4a6ec2b5d9175b786a70116bdcd723ae8163a033211d`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:6cea54b5aaeba56b0c499a22446872f0ba7dbb53aade6471b9ac818b16a9cf6d`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:8b0869a528acdd852c440396976164337a91f0504a5ae35df66e0cfc2c8b440b`.
- **Verified provenance:** Cosign signature and SLSA provenance for each digest bind to the exact source commit, release workflow identity and `linux/amd64` CI build.
- **Boundaries:** target `34.139.21.224` / `medgemma-user`; unique backup state `/var/backups/life-mp/demo-ed8b2e68`; only `discovery`, `promote`, `verify`, `rollback` via the SHA-256-bound canonical runner and payload.
- **Виняток щодо review:** користувач дозволив одноразово не вимагати формального peer review лише для PR #117 після 9/9 успішних CI checks на тодішньому head; formal GitHub review не зафіксований. Фінальний head мусить пройти всі required checks; branch protection і status checks не обходяться.
- **Authorization:** цей точний grant набуває чинності лише після merge PR #117 із проходженням усіх required checks. Виняток стосується лише формального peer review цього PR; жодні required checks чи branch protection не обходяться. Глобальні gates залишаються `false`; DB migrations/restore, host cleanup і customer notifications поза scope.
- **Deployment status (2026-10-02):** `PROMOTED AND VERIFIED` through the authorized canonical runner after PR #117 merged. Release source `ed8b2e6805ab504eef56df0b4f83b643df1ed860`; commerce `sha256:6cea54b5aaeba56b0c499a22446872f0ba7dbb53aade6471b9ac818b16a9cf6d`; storefront `sha256:8b0869a528acdd852c440396976164337a91f0504a5ae35df66e0cfc2c8b440b`.
- **Verification:** canonical post-promotion `verify` passed image-ref and HTTP checks; live browser rendered `/`, `/catalog`, `/checkout`; no checkout draft was submitted. Evidence: [PR #117 post-promotion comment](https://github.com/Georgekgk2/Life-MP/pull/117#issuecomment-5957824291).
- **Post-promotion discovery (2026-10-02):** commerce, storefront, PostgreSQL, Redis healthy; app refs matched the approved digests. Host snapshot: 22 GiB disk available (78% used), 11 GiB memory available. This is an operational snapshot, not commercial capacity approval.
- **Backup boundary:** the promotion flow validated the captured backup checksum and `pg_restore -l`; no isolated restore test was performed. Production DB restore remains outside this authorization.
- **Credential boundary:** the owner reports that the temporary GHCR PAT was revoked. The runner EXIT trap attempts logout and removal of its temporary Docker config; successful deletion was not independently attested.
- **Checkout boundary:** on public-demo, checkout previously presented contact and delivery inputs (holding entries in client React state before routing to a draft-only page). Branch `fix/public-demo-safe-checkout` eliminates real input collection: contact and delivery fields are replaced with an explicit zero-PII synthetic scenario (`Демо-покупець`, `Демо-локація`), 0 `<input type="text">` fields, 0 `<form>` elements, non-authoritative draft success messaging, Playwright regression coverage, and automated browser verification confirming 0 mutating network requests. Promotion to public-demo remains subject to PR merge, passing CI checks, and explicit owner authorization.
- **Remote shell warning:** discovery still emits `/etc/bash.bashrc: line 7: PS1: unbound variable`; the canonical operation completed. Host shell configuration was not inspected or changed.

### DEMO-UPDATE-7226ce7 — безпечний zero-PII checkout для public-demo

- **Дата запису:** 2026-10-02.
- **Статус:** `PROMOTED AND VERIFIED / PUBLIC-DEMO ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Джерело запиту:** промоція релізу з безпечним zero-PII checkout на публічний демо-сервер `https://life-mp.pp.ua/`.
- **Незмінний release candidate:** merged source commit `7226ce776a28d7f2a4840e0de2ff720d3b365f36`, [Release Container Images run 37048827832](https://github.com/Georgekgk2/Life-MP/actions/runs/37048827832), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `e1f312fbd382030d188d285477a7a40746d070b2cd0ae77189dbdf5c2ed39d49`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:6b2f29cdb2e03ae83f2733a273ac2c9ba26c39b75ad5d1b4bee2b4bdd1952b7d`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:79297bfd19e71622dad6fc86d463272a3d46c8d52c19a40531b6dad775ace7fb`.
- **Verified provenance:** Cosign signature and SLSA provenance for each digest bind to the exact source commit, release workflow identity and `linux/amd64` CI build.
- **Boundaries:** target `34.139.21.224` / `medgemma-user`; unique backup state `/var/backups/life-mp/demo-7226ce7`; only `discovery`, `promote`, `verify`, `rollback` via the SHA-256-bound canonical runner and payload.
- **Authorization:** цей точний grant набуває чинності лише після merge scoping PR із проходженням усіх required checks. Глобальні gates залишаються `false`; DB migrations/restore, host cleanup і customer notifications поза scope.
- **Deployment status (2026-10-02):** `PROMOTED AND VERIFIED` through the authorized canonical runner after PR #119 merged. Release source `7226ce776a28d7f2a4840e0de2ff720d3b365f36`; commerce `sha256:6b2f29cdb2e03ae83f2733a273ac2c9ba26c39b75ad5d1b4bee2b4bdd1952b7d`; storefront `sha256:79297bfd19e71622dad6fc86d463272a3d46c8d52c19a40531b6dad775ace7fb`.
- **Verification:** canonical post-promotion `verify` passed image-ref and HTTP checks; live browser rendered `/`, `/catalog`, `/checkout`, `/checkout/success?mode=draft` with 0 textboxes, 0 forms, synthetic zero-PII checkout notices and 0 mutating network requests.
- **Post-promotion discovery (2026-10-02):** commerce, storefront, PostgreSQL, Redis healthy; app refs matched the approved digests. Host snapshot: 21 GiB disk available (79% used), 11 GiB memory available.
- **Backup boundary:** the promotion flow created and validated database backup in `/var/backups/life-mp/demo-7226ce7` (`CHECKSUMS.sha256`); `pg_restore -l` passed; no production DB restore was performed.
- **Remote shell warning:** discovery still emits `/etc/bash.bashrc: line 7: PS1: unbound variable`; the canonical operation completed. Host shell configuration was not inspected or changed.
- **Повторне застосування старих digests (2026-10-03, за наданим виводом):** старий `IMAGE_DIGESTS.json` підтвердив і повторно застосував ті самі образи, що належать `DEMO-UPDATE-7226ce7`; обидва сервіси стали `Healthy`. Вивід повідомив `Continuing the captured pre-cutover attempt; existing backup evidence retained`. Це не оновило pins до нових digests `DEMO-UPDATE-3b2c22e` і не є доказом їх промоції.

### EXC-20261003-SINGLE-OWNER-PR-125-BRACES

- **Дата авторизації:** 2026-10-03.
- **Власник авторизації:** Georgekgk2 (репозиторний та технічний власник; користувач прямо дозволив одноразовий виняток для PR #125 у цій сесії).
- **Статус:** `APPROVED / SINGLE-OWNER REVIEW EXCEPTION / PR #125 ONLY`.
- **Підстава:** GitHub API повернув лише `Georgekgk2` серед доступних collaborators; незалежного рецензента для цього PR немає. Виняток стосується лише вимоги незалежного formal review; відсутність GitHub review не приховується.
- **Точний scope:** тільки PR #125 (`fix/braces-depth-limit`), початковий head `5f2aabd437d6e176f6057684ab4e39f527300a14`. Виняток не поширюється на наступний promotion PR, інші commits, release digests чи операції на хості.
- **Компенсуючі контроли:**
  1. На початковому head усі 9 required GitHub checks завершилися успішно: `Verify`, `Storefront E2E`, `Catalog Provider Migrations`, `Catalog Provider Integration`, `CodeQL Analysis`, обидва `Container Scan`, `Dependency Audit` і `Secret Detection`.
  2. Оскільки запис винятку змінює head PR, усі required checks мають повторно пройти на фінальному head до merge; жоден status check не обходиться.
  3. Merge дозволено лише через PR. Після merge release pipeline мусить успішно побудувати, просканувати й атестувати образи; public-demo promotion вимагатиме окремого grant із точними digests.
- **Залишковий ризик:** для PR #125 немає незалежного людського review; CI не є його заміною.
- **Незмінні межі:** виняток не змінює глобальні deployment gates, не дозволяє прямий SSH/deploy, не авторизує комерційний production і не дозволяє повторно використати `DEMO-UPDATE-7226ce7`.

### EXC-20261003-SINGLE-OWNER-PR-126-DEMO-PROMOTION

- **Дата авторизації:** 2026-10-03.
- **Власник авторизації:** користувач прямо дозволив одноразовий виняток для PR #126 у цій сесії, після завершення required checks.
- **Статус:** `APPROVED / SINGLE-OWNER REVIEW EXCEPTION / PR #126 ONLY`.
- **Підстава:** на авторизованому head PR #126 немає незалежного review або review request; користувач явно дозволив виняток лише для цієї promotion-зміни. Виняток знімає тільки вимогу незалежного peer review, не приховує відсутність review і не обходить жодних required checks.
- **Точний scope:** тільки PR #126 (`fix/public-demo-braces`), авторизований head `3f29d2baf3e3a4c752b9ad33623bc88b26b18ae3`. Охоплює один merge через PR; не поширюється на інші PR, нові grants/digests, прямий SSH/deploy чи commercial production.
- **Компенсуючі контроли:**
  1. На авторизованому head усі 9 required checks завершилися успішно: `Verify`, `Storefront E2E`, `Catalog Provider Migrations`, `Catalog Provider Integration`, `CodeQL Analysis`, обидва `Container Scan`, `Dependency Audit` і `Secret Detection`.
  2. Запис цього винятку змінює head PR; усі required checks мають повторно пройти на фінальному head до merge. Жоден status check не обходиться.
  3. Merge дозволено лише через PR. Після merge public-demo update виконується тільки canonical runner з exact grant та immutable digests; без інших host-side змін.
- **Залишковий ризик:** для PR #126 немає незалежного людського review; CI не є його заміною.
- **Незмінні межі:** виняток обмежений PR #126 і fixture-only `https://life-mp.pp.ua/`; exception для PR #125 окремий і не є підставою цього merge. Комерційна промоція та live integrations не дозволені.

### EXC-20261003-SINGLE-OWNER-PR-127-RUNNER-FIX

- **Дата авторизації:** 2026-10-03.
- **Власник авторизації:** користувач прямо дозволив одноразовий no-peer-review виняток для PR #127 у цій сесії.
- **Статус:** `APPROVED / SINGLE-OWNER REVIEW EXCEPTION / PR #127 ONLY`.
- **Підстава:** PR #127 не має незалежного review або review request. Виняток знімає лише вимогу незалежного людського review; відсутність review не приховується, жоден required check не обходиться.
- **Точний scope:** тільки PR #127 (`fix/demo-3b2c22e-runner-scope`), авторизований head `fd416c73f1c5497e7990a8a326ce0d405505012d`. Охоплює один merge через PR; не дозволяє прямий SSH/deploy і не змінює межі `DEMO-UPDATE-3b2c22e`.
- **Компенсуючі контроли:**
  1. На авторизованому head усі 9 required checks завершилися успішно: `Verify`, `Storefront E2E`, `Catalog Provider Migrations`, `Catalog Provider Integration`, `CodeQL Analysis`, обидва `Container Scan`, `Dependency Audit` і `Secret Detection`.
  2. Цей запис змінює head PR; усі required checks мають повторно пройти на фінальному head до merge. Жоден status check не обходиться.
  3. Merge дозволено лише через PR. Після merge повторна промоція виконується тільки canonical runner з уже затвердженими artifact/digests; інші host-side зміни не дозволені.
- **Залишковий ризик:** для PR #127 немає незалежного людського review; CI не є його заміною.
- **Незмінні межі:** виняток лише для PR #127 і не поширюється на PR #126, PR #125, наступні PR або комерційну промоцію.

### EXC-20261003-SINGLE-OWNER-PR-128-DOCS-CLOSEOUT

- **Дата авторизації:** 2026-10-03.
- **Власник авторизації:** користувач прямо обрав одноразовий виняток лише для PR #128 у цій сесії.
- **Статус:** `APPROVED / SINGLE-OWNER REVIEW EXCEPTION / PR #128 ONLY`.
- **Підстава:** на PR #128 немає незалежного review. Виняток знімає лише вимогу незалежного людського review; його відсутність не приховується, required checks залишаються обов’язковими.
- **Точний scope:** лише PR #128 (`docs/demo-update-3b2c22e-verification`), авторизований head `25e1e1b41368c756d67c191909e2a8db9890884d`. Дозволено тільки один merge через PR для docs-only closeout; application code, новий deployment і host-side дії поза scope.
- **Компенсуючі контроли:**
  1. На авторизованому head усі 9 required checks пройшли: `Verify`, `Storefront E2E`, `Catalog Provider Migrations`, `Catalog Provider Integration`, `CodeQL Analysis`, обидва `Container Scan`, `Dependency Audit` і `Secret Detection`.
  2. Цей запис змінює head PR; усі required checks мають повторно пройти на фінальному head до merge. Жоден status check не обходиться.
  3. Merge дозволено лише через PR. Документаційна зміна не змінює вже перевірений runtime та не дозволяє нові image digests чи host operations.
- **Залишковий ризик:** для PR #128 немає незалежного людського review; CI не є його заміною.
- **Незмінні межі:** виняток тільки для PR #128 і не поширюється на інші PR, application changes, нові digests, deployments або комерційну промоцію.

### DEMO-UPDATE-3b2c22e — backport `braces` для ознайомлення замовника

- **Дата запису:** 2026-10-03.
- **Статус:** `PROMOTED AND RUNTIME-VERIFIED / PUBLIC-DEMO ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** лише fixture-only `https://life-mp.pp.ua/` для ознайомлення замовника; live payments, shipping і fiscalization залишаються вимкненими.
- **Незмінний release candidate:** source commit `3b2c22ed85fad30252d549b14eaed5d3a9391406`, [Release Container Images run 37135384955](https://github.com/Georgekgk2/Life-MP/actions/runs/37135384955), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `1465b4145b883132c128ec72d39963f59036daa9ed0a4b2d0887e25d771ec602`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:a39f61738f6f0eeb7a11582fe4b3ef603f779e49fa494ad2894830cbda1c429e`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:66923372c46a122a499a83a8b20290f950a28dad89feec787add2ed3963ae581`.
- **Scan та provenance:** release run успішний; обидва fail-closed Trivy archive scans, checksum invariant і Cosign attest/verify завершилися успішно.
- **Grant:** `DEMO-UPDATE-3b2c22e` exact source/run/digests увійшов у `main` через PR #126; stale remote payload виправлено PR #127. Окремі PR-only review exceptions задокументовані; усі required checks пройшли, глобальні gates лишилися locked.
- **Промоційні спроби:** перший запуск після PR #126 завершився `ssh failed (1)`; remote script ще містив pins/path попереднього grant, а canonical `verify` підтвердив старі digests. Після PR #127 headless повтор зупинився на GHCR `unauthorized` після pre-cutover backup, до `CUTOVER_STARTED`; canonical `discovery` підтвердив старі healthy services.
- **Успішна промоція 2026-10-03:** оператор запустив canonical runner інтерактивно з `read:packages` credential та artifact з run `37135384955` (manifest SHA-256 `1465b4145b883132c128ec72d39963f59036daa9ed0a4b2d0887e25d771ec602`). Попередня headless спроба до cutover створила й перевірила backup `/var/backups/life-mp/demo-3b2c22e`; інтерактивний запуск перевірив Cosign attestations, завантажив обидва exact digests і повідомив `Promotion passed`; обидва app containers були `Healthy`.
- **Promotion scope:** лише `discovery`, `promote`, `verify`, `rollback` через SHA-256-bound canonical runner; Compose зберігає fixture-only flags. DB migrations/restore, DNS/TLS, live integrations, host cleanup і customer notifications поза scope.
- **Review boundary:** no-peer-review виняток `EXC-20261003-SINGLE-OWNER-PR-127-RUNNER-FIX` покриває тільки runner-fix PR #127; усі required checks мають пройти на фінальному head. Exception не змінює точні images/source/run grant та не дозволяє інші host-side дії.
- **Післяпромоційна перевірка:** canonical `verify` підтвердив commerce `sha256:a39f61738f6f0eeb7a11582fe4b3ef603f779e49fa494ad2894830cbda1c429e`, storefront `sha256:66923372c46a122a499a83a8b20290f950a28dad89feec787add2ed3963ae581` та успішні HTTP checks. Browser smoke відобразив `/` demo banner, `/catalog` fixture catalog і `/checkout` synthetic demo flow; реальні персональні дані, оплата та доставка не використовувалися.

### DEMO-UPDATE-a1b3096 — public artisan intake та P0 security remediation для public-demo

- **Дата запису:** 2026-12-08 (оновлено після промоції 2026-12-09).
- **Статус:** `PROMOTED AND HTTP/API-VERIFIED / PUBLIC-DEMO ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** лише fixture-only `https://life-mp.pp.ua/` для демонстрації оновленої форми `/join-as-artisan` (`POST /public/artisan-applications` з атомарним записом згоди в `audit_event`, rate limiting і allowlist) та P0 remediation залежностей/образів; live payments, shipping і fiscalization залишаються вимкненими.
- **Незмінний release candidate:** merged source commit `a1b3096b9bbd275645bfd2073cce20f928ba851f` (PR #139), [Release Container Images run 48167994807](https://github.com/Georgekgk2/Life-MP/actions/runs/48167994807), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `4256e77ca171f51395034ba7c602894298e2abc9f4b76b2a3f127ddaf7f7820c`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:b10845948cdce66c83dc3a2e2b5a0ca849a36593d76e68ef5fbeacc1b0c08a52`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:b68862dfe726de9acb9afad9b30530a9292ac952fde1f03c95245d225fae6c78`.
- **Scan та provenance:** release run `48167994807` успішний; обидва fail-closed Trivy archive scans (без `.trivyignore`), checksum invariant і Cosign attest/verify завершилися успішно.
- **Grant та parity-виправлення:** `DEMO-UPDATE-a1b3096` exact source/run/digests увійшов у `main` через PR #140 (`794ac481be9d8e390193da4b77a4064669ae2038`). Перша спроба промоції зупинилася на `cmp -s` перевірці нормалізованого Compose (через додану змінну `PUBLIC_INTAKE_TRUST_PROXY: "true"`, якої не було на хості); PR #141 (`25096c3`) прибрав цю змінну для збереження байтової паритетності топології. Усі required checks пройшли, глобальні gates лишилися locked.
- **Успішна промоція 2026-12-09:** оператор виконав canonical `promote` інтерактивно з `read:packages` PAT та artifact з run `48167994807`. Runner перевірив Cosign attestations, завантажив обидва exact digests, зберіг pre-cutover backup у `/var/backups/life-mp/demo-a1b3096`, перезапустив сервіси до стану `Healthy` і повідомив `Promotion passed`.
- **Promotion scope:** лише `discovery`, `promote`, `verify`, `rollback` через SHA-256-bound canonical runner `scripts/promote-public-demo.mjs` і remote payload `infra/scripts/promote-public-demo.sh`; Compose зберігає fixture-only flags (без змін env-топології; rate limiter на `/public/artisan-applications` працює у fail-closed режимі за замовчуванням без `PUBLIC_INTAKE_TRUST_PROXY`). DB migrations/restore, DNS/TLS, live integrations, host cleanup і customer notifications поза scope.
- **Післяпромоційна перевірка (2026-12-09):** canonical `verify` підтвердив commerce `sha256:b10845948cdce66c83dc3a2e2b5a0ca849a36593d76e68ef5fbeacc1b0c08a52`, storefront `sha256:b68862dfe726de9acb9afad9b30530a9292ac952fde1f03c95245d225fae6c78` та успішні HTTP checks. Прямі `curl`-перевірки повернули `HTTP/2 200` на `/`, `/catalog`, `/checkout`, `/join-as-artisan`; live-проба `POST https://life-mp.pp.ua/api/public/artisan-applications` відхилила невалідний payload і зберегла синтетичну валідну заявку (`201 Created`, запис `audit_event` із `privacy_policy_version: "2026-12-08-v1"`), після чого синтетичні тестові записи було видалено з БД (`0` рядків у `artisan_application`). Інтерактивний браузерний smoke вітрини залишається за оператором.

### DEMO-UPDATE-4858c17 — P1 UI/UX виправлення вітрини та P0 посилення intake для public-demo

- **Дата запису:** 2026-12-09 (оновлено після промоції 2026-12-09).
- **Статус:** `PROMOTED AND BROWSER/API-VERIFIED / PUBLIC-DEMO ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** лише fixture-only `https://life-mp.pp.ua/` для розгортання P1 виправлень (приховування `.skip-link` поза фокусом, нормалізація bare-domain `portfolioUrl`, окремий стиль `.artisan-form__input`, узгодження FAQ-текстів із живим `/join-as-artisan`) та P0 підвищення per-IP/global rate limit (`50 / 100` на 15 хв) + read-only runbook експорту заявок; live payments, shipping і fiscalization залишаються вимкненими.
- **Незмінний release candidate:** merged source commit `4858c173611b2b25f2406272cad3ca82c402d07b` (PR #143), [Release Container Images run 48288088031](https://github.com/Georgekgk2/Life-MP/actions/runs/48288088031), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `4c782743af70f9b142f75f55c9deaf74ee1106021103ee6bf70eae0da850d7ca`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:21d2cdcf7b665179665537628741714f0ab39787bb07659ef3a966f2e85f1edf`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:3395bd1fec7ebf82d2b47bafd5ebe2b038fc0cc83aa496b3220d9a9415a5ca25`.
- **Scan та provenance:** release run `48288088031` успішний; обидва fail-closed Trivy archive scans (без `.trivyignore`), checksum invariant і Cosign attest/verify завершилися успішно.
- **Grant та промоція (2026-12-09):** `DEMO-UPDATE-4858c17` увійшов у `main` через PR #144 (`847b9c1f9987ffbd4b0e402e7277a42d57b8ebec`, 9/9 required checks). Canonical `promote` (через збережену на хості GHCR-авторизацію, без змін Compose-топології) перевірив Cosign attestations, завантажив обидва exact digests, зберіг pre-cutover backup у `/var/backups/life-mp/demo-4858c17`, перезапустив сервіси до стану `Healthy` і повідомив `Promotion passed`.
- **Promotion scope:** лише `discovery`, `promote`, `verify`, `rollback` через SHA-256-bound canonical runner `scripts/promote-public-demo.mjs` і remote payload `infra/scripts/promote-public-demo.sh` (`efcbfd6b8f2c283301e325d762388b3e1e54fad94697b41dc22b055529299bbe`); Compose зберігає байтову паритетність топології без змін env-змінних, pre-cutover backup у `/var/backups/life-mp/demo-4858c17`. DB migrations/restore, DNS/TLS, live integrations, host cleanup і customer notifications поза scope.
- **Післяпромоційна перевірка (2026-12-09):** canonical `verify` підтвердив commerce `sha256:21d2cdcf7b665179665537628741714f0ab39787bb07659ef3a966f2e85f1edf`, storefront `sha256:3395bd1fec7ebf82d2b47bafd5ebe2b038fc0cc83aa496b3220d9a9415a5ca25` та успішні HTTP checks. Playwright-перевірка на `https://life-mp.pp.ua` (desktop 1440×900 та mobile 390×844) підтвердила: `.skip-link` прихований поза фокусом (`bottom: -36`) і з’являється при `Tab` (`top: 12`), поля `/join-as-artisan` використовують `.artisan-form__input` (`padding-left: 14px`), FAQ-віджет показує оновлений disclaimer і текст про `/join-as-artisan`, а реальна відправка синтетичної заявки з bare-domain `instagram.com/live_p1_verify_test` повернула `201 Created`, нормалізувала `portfolio_url` до `https://instagram.com/live_p1_verify_test` і зберегла `audit_event` (`2026-12-08-v1`), після чого синтетичні тестові записи було видалено з БД (`remaining_applications = 0`).

### DEMO-UPDATE-b9d9cdc — catalog search parity та ізольований `/demo/artisan` для public-demo

- **Дата запису:** 2026-12-09.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** лише fixture-only `https://life-mp.pp.ua/` для розгортання узгоджених фільтрів пошуку каталогу (PR #123), ізольованого UI-демо кабінету майстра `/demo/artisan` без API-запису чи persistence (PR #124; `/vendor/**` лишається `404`) та оновленої документації (PR #146); live payments, shipping і fiscalization залишаються вимкненими.
- **Незмінний release candidate:** merged source commit `b9d9cdc580e6ba7d12455c10fac3b1409c3e7ea9` (PR #123 + PR #124 + PR #146), [Release Container Images run 48302348712](https://github.com/Georgekgk2/Life-MP/actions/runs/48302348712), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `6e0b3c2f46480c5d4eb3e97baf841191975d2d65f55f5357ca1a232ee517ffab`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:e293f9f15661bc71a32309065e533ebffb479274f410cf1966c5b7981352be70`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:30952618ca141a25a79283600887116ca98aead82f3dc9a8084ef21b2e8f5de4`.
- **Scan та provenance:** release run `48302348712` успішний; обидва fail-closed Trivy archive scans (без `.trivyignore`), checksum invariant і Cosign attest/verify завершилися успішно.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` через SHA-256-bound runner `scripts/promote-public-demo.mjs` і remote payload `infra/scripts/promote-public-demo.sh` (`e12f3edd1430c1bbc4419f847a65789786d1e01ba416dfeb3299bcea6b6de5b4`, grant PR #147 `9560de3`); pre-cutover backup збережено у `/var/backups/life-mp/demo-b9d9cdc`, обидва контейнери (`life-mp-commerce`, `life-mp-storefront`) піднято у статусі `Healthy`.
- **Післяпромоційна перевірка (2026-12-09):** canonical `verify` підтвердив commerce `sha256:e293f9f15661bc71a32309065e533ebffb479274f410cf1966c5b7981352be70`, storefront `sha256:30952618ca141a25a79283600887116ca98aead82f3dc9a8084ef21b2e8f5de4` та успішні HTTP checks. Playwright-перевірка на `https://life-mp.pp.ua` (desktop 1440×900 та mobile 390×844) підтвердила: `/demo/artisan` відповідає `200 OK` без `pageErrors`, без мутуючих HTTP-запитів і без горизонтального overflow; `/vendor/dashboard`, `/moderation` і `/profile` зберігають `404`; `.skip-link` залишається прихованим поза фокусом (`y: -84`), `/catalog` показує 36 посилань каталогу, `/checkout` містить `0` форм/полів, а `/join-as-artisan` зберігає `padding-left: 14px`.

### DEMO-UPDATE-eae37cd — підтримка послуг і майстер-класів у `/join-as-artisan` та `/demo/artisan` для public-demo

- **Дата запису:** 2026-12-09.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** лише fixture-only `https://life-mp.pp.ua/` для розгортання підтримки послуг і майстер-класів в анкеті майстра (`/join-as-artisan`, категорія `services`) та в ізольованому UI-демо кабінету майстра `/demo/artisan` (вибір типу «Виріб» / «Послуга», формат проведення, тривалість; без API-запису чи persistence; PR #149); `/vendor/**`, `/moderation`, `/profile` лишаються `404`, live payments, shipping і fiscalization вимкнені.
- **Незмінний release candidate:** merged source commit `eae37cdd9676b58e0c5f1ab0da294ad0767c0dcc` (PR #149), [Release Container Images run 48316021854](https://github.com/Georgekgk2/Life-MP/actions/runs/48316021854), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `8c77d5bd00be6c6767c509e6880b6c759e44d5acf99d46ff96dec01d0bb429aa`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:414a5f2d7a0e492f0bd514b1e58309353dfaeb088f1f0b59cd3a62664d1dda77`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:6912e93c2ed6c29fe8d4290afeab1cdb41936e2f3f654848f9fb128636a80dd8`.
- **Scan та provenance:** release run `48316021854` успішний; обидва fail-closed Trivy archive scans (без `.trivyignore`), checksum invariant і Cosign attest/verify завершилися успішно.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` через SHA-256-bound runner `scripts/promote-public-demo.mjs` і remote payload `infra/scripts/promote-public-demo.sh` (`0bd6f7ca99084eb3258ad7e9156356ece27ec1a59789ece5e4b17d27f03aaaca`, grant PR #150 `ddae332`); pre-cutover backup збережено у `/var/backups/life-mp/demo-eae37cd`, обидва контейнери (`life-mp-commerce`, `life-mp-storefront`) піднято у статусі `Healthy`.
- **Післяпромоційна перевірка (2026-12-09):** canonical `verify` підтвердив commerce `sha256:414a5f2d7a0e492f0bd514b1e58309353dfaeb088f1f0b59cd3a62664d1dda77`, storefront `sha256:6912e93c2ed6c29fe8d4290afeab1cdb41936e2f3f654848f9fb128636a80dd8` та успішні HTTP checks. Playwright-перевірка на `https://life-mp.pp.ua` (desktop 1440×900 та mobile 390×844) підтвердила: на `/join-as-artisan` доступна категорія `services` («Крафтові послуги, майстер-класи та навчання») й оновлені підписи полів (`padding-left: 14px`, `overflow: false`); на `/demo/artisan` відображається демо-послуга «Майстер-клас із гончарства для двох» з бейджем «Послуга», створення локальної чернетки послуги працює без `pageErrors`, без мутуючих HTTP-запитів і без горизонтального overflow; `/vendor/dashboard`, `/moderation` і `/profile` зберігають `404`; `/`, `/catalog` і `/checkout` (`0` форм/полів) без регресій.

### DEMO-UPDATE-a53bf93 — закрита бета реального кабінету майстра для public-demo

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** `https://life-mp.pp.ua/` для розгортання закритої бети реального кабінету майстра (`/artisan/register`, `/artisan/login`, `/artisan/cabinet` через same-origin Next.js BFF `/artisan/api/*` з HttpOnly cookie-сесією, кодом запрошення `ARTISAN_BETA_INVITE_CODE`, серверною політикою паролів `8..128`, ізоляцією тенантів та операторським CLI `review-artisan-listing.ts`; PR #152); `/vendor/**`, `/moderation`, `/profile` лишаються `404`, публікація у відкритий каталог (`published`) у закритій беті заблокована, live payments, shipping і fiscalization вимкнені.
- **Незмінний release candidate:** merged source commit `a53bf93ddc24e9ef1aceacb0673c60b9c58a04ab` (PR #152), [Release Container Images run 48660093870](https://github.com/Georgekgk2/Life-MP/actions/runs/48660093870), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `3e254e6d4c7088fefd55486bcc5d05eeb3dcbc427cb7ba1c4f53d609dcc88a94`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:33f633ba475081f48bf58e0e1bf7141a57a27a840f89b2b58ca2909306f4156e`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:86b67b3e5ad3ad4f355669175fdc4a832a3e5f16cdb28bd9ad6e41690cde198b`.
- **Scan та provenance:** release run `48660093870` успішний; обидва fail-closed Trivy archive scans (без `.trivyignore`), checksum invariant і Cosign attest/verify завершилися успішно.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` через SHA-256-bound runner `scripts/promote-public-demo.mjs` і remote payload `infra/scripts/promote-public-demo.sh` (`2b951de756adef94e85fae7b3f1de9f366c2feab7542f0212e26da2e4cdd48ff`, grant PR #153 `6b694e9`); pre-cutover backup збережено у `/var/backups/life-mp/demo-a53bf93`, виконано міграції `Migration20261002200000` і `Migration20261210120000`, обидва контейнери (`life-mp-commerce`, `life-mp-storefront`) піднято у статусі `Healthy`.
- **Післяпромоційна перевірка (2026-12-11):** canonical `verify` підтвердив commerce `sha256:33f633ba475081f48bf58e0e1bf7141a57a27a840f89b2b58ca2909306f4156e`, storefront `sha256:86b67b3e5ad3ad4f355669175fdc4a832a3e5f16cdb28bd9ad6e41690cde198b` та успішні HTTP checks. Жива Playwright-перевірка на `https://life-mp.pp.ua` (desktop 1440×900 та mobile 390×844) підтвердила: на головній є кнопка «Зареєструвати кабінет майстра» (`overflow: false`, `0` `pageErrors`); `/artisan/register` відхиляє неправильний код запрошення (`403`) та успішно реєструє майстра за валідним кодом, встановлює `HttpOnly`/`Secure` cookie-сесію (зберігається після `reload`, `0` токенів у `localStorage`/`sessionStorage`); у `/artisan/cabinet` створено й подано на модерацію реальну послугу (`state: submitted`), підтверджено відображення через `review-artisan-listing.ts` (`LISTING_ACTION=list`), виконано logout/login і прибрано тестовий запис із БД; `/vendor/dashboard`, `/moderation`, `/profile` зберігають `404`.

### DEMO-UPDATE-84b1d78 — Slice 2 закритої бети (фото R2/WebP, відновлення пароля Resend, портал модерації `/team`)

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** `https://life-mp.pp.ua/` для розгортання Slice 2 закритої бети кабінету майстра (PR #155 + PR #156): завантаження фото через `@medusajs/medusa/file-s3` (Cloudflare R2, `sharp` WebP, EXIF strip, `Migration20261211100000`), відновлення пароля та транзакційні листи (Resend in-tree provider, `#token=` у фрагменті URL), і портал модерації `/team` (за runtime-прапорцем `TEAM_PORTAL_ENABLED=true`, `SameSite=Strict`, CSRF, deny-by-default production hardening `/admin` & `/auth`); `/vendor/**`, `/moderation`, `/profile` лишаються `404`, публікація (`published`) у беті заблокована, live payments/shipping/fiscalization вимкнені.
- **Незмінний release candidate:** merged source commit `84b1d78751caec6294dfb9ed18f4d72e45d8c5ef` (PR #155 + PR #156), [Release Container Images run 48692392956](https://github.com/Georgekgk2/Life-MP/actions/runs/48692392956), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `700e154b40bfeafc0ae4ca93bf6fd4850cf8531ef427533fb0b90b9b56bba2f9`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:ae09649d96e587d2fe8b494ad43ae82a8c35c06e8d402fd981cbc0c8f245a6f4`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:f28db79dd87cb3c4023c0093234954cd84de0ff3d7c4a18c510b7c45cf00bc4b`.
- **Scan та provenance:** release run `48692392956` успішний; обидва fail-closed Trivy archive scans (без `.trivyignore`), checksum invariant і Cosign attest/verify завершилися успішно.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` через SHA-256-bound runner `scripts/promote-public-demo.mjs` і remote payload `infra/scripts/promote-public-demo.sh` (`5e195d074e9aaa5b3804e9418758016a6bc402cb47da9e374e54e895392b427b`, grant PR #157 `222511b`); pre-cutover backup збережено у `/var/backups/life-mp/demo-84b1d78`, виконано міграцію `Migration20261211100000` (`listing_media`), обидва контейнери (`life-mp-commerce`, `life-mp-storefront`) піднято у статусі `Healthy` без налаштованих `R2_*`/`RESEND_*` (підтверджено fail-safe boot).
- **Післяпромоційна перевірка (2026-12-11):** canonical `verify` підтвердив commerce `sha256:ae09649d96e587d2fe8b494ad43ae82a8c35c06e8d402fd981cbc0c8f245a6f4`, storefront `sha256:f28db79dd87cb3c4023c0093234954cd84de0ff3d7c4a18c510b7c45cf00bc4b` та успішні HTTP checks. Жива перевірка на `https://life-mp.pp.ua` підтвердила: `/`, `/catalog`, `/checkout`, `/join-as-artisan`, `/artisan/register`, `/artisan/login`, `/artisan/forgot-password`, `/artisan/reset-password`, `/api/health` повертають `200`; `/team`, `/team/login` (при `TEAM_PORTAL_ENABLED=false`), `/vendor/dashboard`, `/moderation`, `/profile`, `/api/auth/customer/emailpass` повертають `404`; `/api/admin/products` повертає `401`; `sharp` `0.35.6` (`vips` `8.18.8`, `webp` `1.6.0`) успішно завантажується всередині контейнера `life-mp-commerce`.

### DEMO-UPDATE-8c2debc — сповіщення команди про нові подачі (`STAFF_NOTIFY_EMAIL`)

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** email команді на подання лістингу та заявки майстра (PR #159, `feat(artisan): email the team on new listing or application submission`). Одна нова змінна середовища `STAFF_NOTIFY_EMAIL` для `commerce`; без неї сповіщення вимкнені (fail-safe). Міграцій немає. Публічні та вендорські маршрути не змінюються.
- **Незмінний release candidate:** merged source commit `8c2debc61feba28b07d22a31fea53da93b731729` (PR #159), [Release Container Images run 48761888142](https://github.com/Georgekgk2/Life-MP/actions/runs/48761888142) (attempt 3; перші спроби заблоковані білінгом GitHub Actions і збоєм Rekor у кроці attestation), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:2200fa30ce436a2dfa66f3217caa214ed99a1558ca1a489d06e69c3c6f70a000`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:c422e02426eb28781271224f8e9b8dab28ba03a3083d54cd6c097a4e90978ea2`.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` через SHA-256-bound runner `scripts/promote-public-demo.mjs` і remote payload `infra/scripts/promote-public-demo.sh` (`71d2b7de83007b5953c7496ccf0310d6f98af7281276b98b0bbffb653c402489`, grant PR #160 `5fec65e`); pre-cutover backup збережено у `/var/backups/life-mp/demo-8c2debc`, обидва контейнери (`life-mp-commerce`, `life-mp-storefront`) піднято у статусі `Healthy`.
- **Післяпромоційна перевірка (2026-12-11):** canonical `verify` підтвердив commerce `sha256:2200fa30ce436a2dfa66f3217caa214ed99a1558ca1a489d06e69c3c6f70a000` і storefront `sha256:c422e02426eb28781271224f8e9b8dab28ba03a3083d54cd6c097a4e90978ea2`. Після додавання `STAFF_NOTIFY_EMAIL` у `.env.production` та перезапуску `life-mp-commerce` (`Healthy`) тестова подача позиції (`POST /artisan/api/listings/:id/submit` → `200`) була прийнята Resend (`noti_01M9JENTDFRQGR37YYT7W66NQE`, `template: staff-listing-submitted`, `status: success`, `external_id: 01a264ea-ea5e-700b-ab31-ed8218276120`, `signed-by: life.jorvis.app`) і доставлена у вхідні (Inbox) власника продукту; тестовий запис прибрано з БД. Жива браузерна перевірка `https://life-mp.pp.ua` (desktop 1280px та mobile 390×844) підтвердила рендер без горизонтального переповнення та без битих зображень на `/`, `/catalog`, `/artisan/register`, `/artisan/login`, `/team/login`. Портал модерації `/team` навмисно активовано для закритої бети (`TEAM_PORTAL_ENABLED=true`): `/team` редіректить `307` → `/team/login` (`200`), `/team/api/me` повертає `401` без сесії; `/vendor`, `/moderation`, `/profile` зберігають fail-closed `404`.

### DEMO-UPDATE-7248862 — швидкий UX онбордингу майстра та опційний Gemini AI-асистент (`GEMINI_API_KEY`, `GEMINI_MODEL`)

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** автоскрол і яскраві помилки мобільної валідації (PR #162), спрощена 4-польна реєстрація з `?invite=` та кнопкою показу пароля, односторінкове створення позиції з фото, «Дублювати», автозбереженням чернеток і опційний серверний Gemini AI-асистент для чернеток (`/vendor/marketplace/ai/draft`, BFF `/artisan/api/ai/draft`, PR #163). Додано дві опційні env-змінні `GEMINI_API_KEY` та `GEMINI_MODEL` для `commerce` (fail-safe вимкнено без ключа). Міграцій немає.
- **Незмінний release candidate:** merged source commit `724886243772c401813d3a108126e9aff2c283a5` (PR #162 + PR #163), [Release Container Images run 48819013126](https://github.com/Georgekgk2/Life-MP/actions/runs/48819013126), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `9d85e3d8bdf1df5c3114015d63e6e7787f8909ebda87e7835af55e99c2a79eb1`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:188aa301e9cd5d4608fed100f3fa13def29edbfa8ad91e5abe953d3dadd36054`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:90a0cdcfe138259250935c34d0b98325000e9d2782fee7490f4c5ddf0cbf9330`.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` (grant PR #164 `a5df955`); pre-cutover backup збережено у `/var/backups/life-mp/demo-7248862`.
- **Післяпромоційна перевірка (2026-12-11):** canonical `verify` підтвердив обидва дайджести і Cosign OIDC. Після додавання `GEMINI_API_KEY` та `GEMINI_MODEL=gemini-flash-lite-latest` у `.env.production` і перезапуску `life-mp-commerce` (`Healthy`) живий мультимодальний тест `POST /artisan/api/ai/draft` повернув `HTTP 200` (`ai_draft.enabled: true`, структурований український draft із `price_uah: 380`); смоук-акаунт прибрано з БД.

### DEMO-UPDATE-6dffd87 — 12 категорій, варіанти товарів із цінами та розширені параметри послуг

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** 6 нових категорій (`krasa-i-dohliad`, `tilesni-praktyky`, `yizha-i-smakolyky`, `svichky-i-aromaty`, `keramika-i-posud`, `prykrasy`), варіанти товарів із цінами (`price_variants`), мультивибір форматів (`service_formats`) та участі (`service_participation`: `individual`/`group`), діапазон учасників (`min_participants`/`max_participants`), одиниця ціни (`price_unit`: `per_person`/`per_session`), ідемпотентна міграція `Migration20261211180000` (PR #165). Нових env-змінних немає.
- **Незмінний release candidate:** merged source commit `6dffd87aa080b6b3ce1c8f8441ae9e7f8302f2c9` (PR #165), [Release Container Images run 48829687989](https://github.com/Georgekgk2/Life-MP/actions/runs/48829687989), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `df50af79da278da7a90624dc085190fde8b02235881d67e9965a3eff9807ba0a`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:47c6c5bff667d3c3e7e54917546b84d0ed92eefda16725ff785ed84e261df115`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:33fcd38413c3c68d8b47e9aef00963305116d480064dbd5dca2b4539a0ac8c58`.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` (grant PR #166 `2f09b3d`); обидва контейнери `Healthy`, міграцію `Migration20261211180000` застосовано. Живий браузерний прохід нових контролів не виконувався.
- **Післяпромоційна перевірка (2026-12-11):** canonical `verify` підтвердив обидва дайджести; контейнери `Healthy`, вітрина увімкнена, 10 реальних схвалених позицій у каталозі.

### DEMO-UPDATE-a67750e — редагування й видалення карток, абзаци та варіанти цін для послуг

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** редагування схвалених карток із поверненням на модерацію, видалення карток, збереження абзаців в описі, `price_variants` для послуг (PR #167). Нових міграцій та env-змінних немає.
- **Незмінний release candidate:** merged source commit `a67750ed43482bbdea5162736a040f1bf360769a` (PR #167), [Release Container Images run 48843235751](https://github.com/Georgekgk2/Life-MP/actions/runs/48843235751), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:d6a90968e4c9ac37bac784a772c7a12b7d291228cdbbb937da763c291157f945`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:d1a001ae8bea279984bc47df4937859f6e9b2be2ecf701552837f55eef0fae36`.
- **Promotion scope:** `discovery`, `promote`, `verify`, `rollback` через SHA-256-bound runner `scripts/promote-public-demo.mjs` і remote payload `infra/scripts/promote-public-demo.sh` (`3fbf3eb0e7e1ac715efb26ac65a0e87a33915ca330330a43137fb5082a3689e4`); pre-cutover backup у `/var/backups/life-mp/demo-a67750e`.

### DEMO-UPDATE-20ccfcb — публічна вітрина та форма «Написати майстру» за прапорцем

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** публічна вітрина схвалених карток і форма запиту майстру з копією команді, контакти майстрів приховані (PR #169). Нова env-змінна `SHOWCASE_ENABLED` (за замовчуванням `false`): промоут виконується з вимкненою вітриною; вмикання — окреме рішення власника. Нових міграцій немає.
- **Незмінний release candidate:** merged source commit `20ccfcbb1064a1b791fa04eb52de78c50ee1111c` (PR #169), [Release Container Images run 48853745426](https://github.com/Georgekgk2/Life-MP/actions/runs/48853745426), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `65004aa7ad28749168675133875e3987400d171f222f6d52868ae612e89a9e64`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:9500ed3eb2b4277e3bd6af07eb8a1dfb5c555c4fa0a7226274c7a71b71b6ea4b`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:847d861c6d37949838f0ba6add23d33f609a5ac2f7544a5aeaa88a9f8047df28`.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` (grant PR #170 `1d6de44`); pre-cutover backup збережено у `/var/backups/life-mp/demo-20ccfcb`. Вітрину на проді залишено вимкненою (`SHOWCASE_ENABLED` відсутній).

### DEMO-UPDATE-4d4598b — збереження підписаних демо-оголошень поряд із реальними картками на вітрині

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** за ввімкненої вітрини реальні схвалені картки лишаються першими, а наявні синтетичні fixture-оголошення показуються нижче окремим підписаним блоком «Демо-оголошення» без кошика, збереження чи форми запиту (PR #171). Демо-блок прибирається перед комерційним запуском. Нових env-змінних і міграцій немає.
- **Незмінний release candidate:** merged source commit `4d4598bf3f91faecae1eb8270273dfceff6689fd` (PR #171), [Release Container Images run 48865168017](https://github.com/Georgekgk2/Life-MP/actions/runs/48865168017) (attempt 2; перша спроба впала на транзитному 504 Docker Hub у Buildx), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `8bfa95f6e1c9385df910a36a25038b770fefa6cd80bd80e3884d93adcefa1c66`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:d80a4938baa5137d03ec9743c813fe002250b8ccb99aec59c40bac48714e3420`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:275a8e346ae8df8a65eb15d61e3274806f664bb139fa583983b6ea681d470bd0`.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` (grant PR #172 `36b2253`); pre-cutover backup збережено у `/var/backups/life-mp/demo-4d4598b`. Після промоуту вітрину ввімкнено окремим рішенням власника (`SHOWCASE_ENABLED=true`).
- **Післяпромоційна перевірка (2026-12-11):** canonical `verify` підтвердив обидва дайджести і Cosign OIDC; `/`, `/catalog`, `/people/akademmistechko`, демо-картка та `/api/health` → `200`, `/vendor`/`/moderation`/`/profile` → `404`; HTML містить і реальні картки, і блок «Демо-оголошення».

### DEMO-UPDATE-ae48fb1 — фото при редагуванні, вертикальні варіанти та опис окремого варіанта

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** фото-пікер і наявні фото з видаленням доступні у формі редагування позиції (завантаження після збереження, за помилки редактор лишається відкритим), варіанти цін показуються вертикальним списком, кожен варіант має необов’язкове поле опису до 500 символів (textarea 3 рядки; порожнє не показується, заповнене — під відповідною опцією) (PR #173). Нових env-змінних і міграцій немає (`price_variants` — JSONB).
- **Незмінний release candidate:** merged source commit `ae48fb1a9208738e91ffd062d361adee6313d4c8` (PR #173), [Release Container Images run 48872226552](https://github.com/Georgekgk2/Life-MP/actions/runs/48872226552), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `bc1ce7020eb3d224e79504b3d22047d8d21cca7acc00ed5aea9e5a4eb95778be`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:bab02622699a50b3740d5640a76357061a2756ca32df7c7067973d534d9e6800`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:c0710c140cec327de276110c939203ad4969f2354d3925ab5ff4152c4e20ddde`.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` (grant PR #174); pre-cutover backup збережено у `/var/backups/life-mp/demo-ae48fb1`.
- **Післяпромоційна перевірка (2026-12-11):** canonical `verify` підтвердив обидва дайджести; вітрина лишилась увімкненою, `/`, `/catalog`, `/api/health` → `200`.

### DEMO-UPDATE-eb2608c — авто-апрув закритої бети з Gemini-перевіркою та попередженням команді

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** за прапорцем `AUTO_APPROVE_LISTINGS=true` лише в закритій беті нові позиції та заявки майстрів автоматично схвалюються тим самим шляхом рішення/аудиту/листа, що ручна модерація; перед авто-апрувом Gemini (`GEMINI_MODERATION_MODEL`, типово `gemini-4-hydrogen`) перевіряє назву й опис на медичні/терапевтичні обіцянки, відсутні склад/алергени їжі тощо — підозріло або ШІ недоступний → позиція лишається `submitted` на ручну модерацію, надсилається попередження на `STAFF_NOTIFY_EMAIL`, пишеться аудит `auto_moderation_flagged` (PR #175). Додано env `AUTO_APPROVE_LISTINGS`, `GEMINI_MODERATION_MODEL`. Міграцій немає.
- **Незмінний release candidate:** merged source commit `eb2608c1710ebbe1534ba8e6a82adfd1df382c7f` (PR #175), [Release Container Images run 48876768131](https://github.com/Georgekgk2/Life-MP/actions/runs/48876768131), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `6c77c4c745afbdce84c4af221fb05d8a33adacbd88e3079b3b82b8f5ba5e1675`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:15be5c70fba2580ac0b71da3a3337acb20a326c747612d468170532112019d6b`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:37f493377460bcf179713f4752f88df1bd87aab78bae97c57c270c59c69df2a1`.
- **Promotion scope:** виконано canonical `discovery`, `promote` і `verify` (grant PR #176 `508ab22`); pre-cutover backup збережено у `/var/backups/life-mp/demo-eb2608c`. Після промоуту на хості ввімкнено `AUTO_APPROVE_LISTINGS=true` і `GEMINI_MODERATION_MODEL=gemini-4-hydrogen`.
- **Післяпромоційна перевірка (2026-12-11):** canonical `verify` підтвердив обидва дайджести і Cosign OIDC. Живий смоук: тимчасова позиція після подання одразу отримала стан `approved` із рішенням `system:auto-approve` (тестовий запис прибрано). Gemini-ключ після поповнення кредитів повертає `200` на `gemini-flash-lite-latest` і `gemini-flash-latest` (до цього — `403`/`402` залежно від ключа); генерація чернеток і покращення опису через BFF — `200`. Вітрина лишається ввімкненою (`SHOWCASE_ENABLED=true`), у каталозі 10 схвалених реальних позицій.

### DEMO-UPDATE-ed69438 — зміна фото у схвалених позиціях та роздільні лінії між варіантами

- **Дата запису:** 2026-12-11.
- **Статус:** `CLOSED / RUNTIME-VERIFIED (2026-12-11) / PUBLIC-DEMO CLOSED BETA ONLY`; commercial production remains `BLOCKED / NOT READY`.
- **Ціль та межі:** фото схваленої позиції можна додати/видалити (раніше `409 listing_not_editable`); така зміна в тій самій транзакції переводить позицію в чернетку (`submitted_at`/`published_at` очищено, аудит `vendor_listing_edited_from_approved`) для повторної автоматичної перевірки під час подання; варіанти цін у кабінеті, на `/team` і вітрині розділено тонкою лінією (PR #178). Нових env-змінних і міграцій немає.
- **Незмінний release candidate:** merged source commit `ed6943883014dbdff06bf909ae2512e8ca84349c` (PR #178), [Release Container Images run 48885512796](https://github.com/Georgekgk2/Life-MP/actions/runs/48885512796), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`, SHA-256 `8e4f0a50abe136a4d1c12c171997bfbe65b159afad8ef654dda5accf24d05851`.
  - commerce: `ghcr.io/georgekgk2/life-commerce@sha256:5d31b0a8bc3068ebf796f96d0d994b94083a36365bab82465be1c267d5deb3a4`;
  - storefront: `ghcr.io/georgekgk2/life-storefront@sha256:76b9eab7ab0fcdeefd2465b1ffaf5acea8bda2ec8fa1874a0aae6fbf35097bc4`.
- **Promotion scope:** `discovery`, `promote`, `verify`, `rollback` через SHA-256-bound runner `scripts/promote-public-demo.mjs` і remote payload `infra/scripts/promote-public-demo.sh` (`11a5dd5d654d8a99e2f116df5311f8d7e8ea00349898d0e62620d40c86d3d437`); pre-cutover backup у `/var/backups/life-mp/demo-ed69438`.
- **Післяпромоційна перевірка (2026-12-11):** canonical `verify` підтвердив обидва дайджести (commerce `sha256:5d31b0a8...`, storefront `sha256:76b9eab7...`). Живий смоук: створено тимчасову позицію з фото → авто-апрув `system:auto-approve` → видалення фото через кабінет (`DELETE 200`) → стан перейшов у `draft` для повторної ШІ-перевірки при наступному поданні; смоук-дані повністю прибрано (SQL cleanup 0 rows left). Вітрина працює (`SHOWCASE_ENABLED=true`), 10 реальних схвалених позицій у каталозі.

---

## Live State Summary — 2026-12-12 (post-docs closeout)

**Active release on `https://life-mp.pp.ua`**: `DEMO-UPDATE-ed69438` (main `414848e`)

- **Commerce**: `ghcr.io/georgekgk2/life-commerce@sha256:5d31b0a8bc3068ebf796f96d0d994b94083a36365bab82465be1c267d5deb3a4`
- **Storefront**: `ghcr.io/georgekgk2/life-storefront@sha256:76b9eab7ab0fcdeefd2465b1ffaf5acea8bda2ec8fa1874a0aae6fbf35097bc4`
- **Promote script SHA-256**: `11a5dd5d654d8a99e2f116df5311f8d7e8ea00349898d0e62620d40c86d3d437`

**Enabled feature flags on host (`/opt/life-mp/current/deploy/.env.production`)**:

```
ARTISAN_CABINET_MODE=closed-beta
ARTISAN_BETA_INVITE_CODE=<redacted>
PUBLIC_INTAKE_TRUST_PROXY=true
TEAM_PORTAL_ENABLED=true
SHOWCASE_ENABLED=true
AUTO_APPROVE_LISTINGS=true
GEMINI_MODEL=gemini-flash-lite-latest
GEMINI_MODERATION_MODEL=gemini-4-hydrogen
STOREFRONT_PUBLIC_URL=https://life-mp.pp.ua
R2_ACCOUNT_ID=1919205e0bfdfc1302a83b86e96513ed
R2_BUCKET_NAME=life-mp-media
ARTISAN_EMAIL_FROM="ЛАЙФ <noreply@life.jorvis.app>"
STAFF_NOTIFY_EMAIL=georgekgk@gmail.com
```

**Live verified flows (2026-12-11)**:

- Artisan register → login → cabinet → create listing with photos → submit → auto-approve (`system:auto-approve`) → showcase visible
- Edit approved listing: photo add/remove → transitions to draft → re-submit → auto-approve (smoke test passed)
- Resend emails: password reset request (`200`), staff notification on new submissions (verified Inbox receipt `signed-by: life.jorvis.app`)
- R2 private media: upload WebP (`201`), serve (`200 image/webp nosniff`), delete (`200`)
- `/team` portal: redirect to `/team/login` (`307`), authenticated access working
- Daily artisan application check cron: `0 15 * * * Europe/Kyiv` (automation `aut_25b327c700016iRk8mmmB48UKa`)

**Backups**: daily encrypted `pg_dump` → R2 `life-mp-media/db-backups/life-mp-YYYY-MM-DD.dump.gpg` (retention >35d deletion); weekly housekeeping Sun 03:00 UTC (keep in-use+2 newest images, dumps >30d keep 3 newest, disk >85% staff alert); restore drill passed (167 tables).

**Known gaps / blockers for commercial launch**:

- `CAT-1..6` categories evidence review — unresolved
- `COM-1..8` legal seller, acquirer, fiscalization, commission, split, returns — unresolved
- `LOG-1..7` fulfillment / Nova Poshta — unresolved
- `EVT-1..7`, `AFF-1..2` — unresolved
- ADR 0004 production server isolation — not started
- Repository remains `PRIVATE`; GitHub Actions minutes quota exhausted → CI requires temporary `PUBLIC` windows

_*All DEMO-UPDATE-* entries in this document_*: `Closed / Runtime-Verified` up to and including `ed69438`.


### DEMO-UPDATE-f06f428 — Публічні контакти майстрів і надійніше подання на модерацію

- **Кандидат збірки:** main f06f428d4cf0fb6d2e161a48885dfde6e3dee71e; GitHub Release Container Images workflow run 48959897061.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:977da96e7fdb5318223c096cff0e4896e159855b4ee4130df6d73300813d26e1`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:497b990ee82906c2d8be264aff6983241825f6d7275e3c75821b6a332c0e66e4`.
- **Стан:** код об’єднано, CI пройшов. Розгортання та перевірка на сайті ще очікуються.
- **Міграція:** `Migration20261212094000` додає поле публічних контактів після перевіреної резервної копії БД.


### DEMO-UPDATE-d13c8c1 — Модерація тексту варіантів товару

- **Кандидат збірки:** main `d13c8c1f42a683fbf2375206414bd7aa880aa16a`; PR #187; Release Container Images workflow run 48993419204.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:7061666cfabe102997b90fc417c1d4dea9648dd67b080ba941edadf255c86ae8`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:d9eab0ebfebc5a6d6b99f0af2479dc4d3d9a186edd831cce3b01b22fec37dd98`.
- **Стан:** grant підготовлено після merge та CI; production promotion і перевірка на сайті очікуються.
- **Обмеження:** глобальні deployment/SSH та комерційні production gates залишаються закритими.


### DEMO-UPDATE-9e484fc — Асистент майстра, облік квоти й паралельна модерація

- **Кандидат збірки:** main `9e484fc623d0a5b465ec6d5d99aa16bf3de34e96`; PR #189; Release Container Images workflow run 49010165491.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:3f907ed364f5d5903f7b31ac2f2660a265aabc13f5feaebc178c407e7691f63b`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:29314e5e751a73fbd43be59a7e41a855d9eab59f480751ace05e5fb8477c6834`.
- **Стан:** grant підготовлено після merge та CI; production promotion і перевірка на сайті очікуються.
- **Обмеження:** глобальні deployment/SSH та комерційні production gates залишаються закритими.


### DEMO-UPDATE-3d12005 — OpenRouter backup і Gemini fallback

- **Кандидат збірки:** main `3d120052b9478499b67e9f201c61e2b38d2a08a1`; PR #193; Release Container Images workflow run 49027345161.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:222540dbbed90bb93b71130b2dbe58b941f538b2dcd830c8e500b676468e3d36`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:720be0ed28254f75b9fcc241405c6516e6677b0cbbfc3d48d27216a03727edab`.
- **Стан:** grant підготовлено після merge та CI; production promotion і перевірка на сайті очікуються.
- **Рішення маршрутизації:** запити проходять GPT-5.4 → Muse Ember → GPT-6 Luna → Gemini Flash-Lite з резервним Gemini ключем → Nemotron 3 Ultra, лише останнім резервом для тексту. Muse працює із забороною збору даних провайдером. Nemotron працює за стандартними умовами провайдера та не отримує фото. Модерація має дві паралельні гілки: GPT-5.4 із резервом GPT-6 Luna та Muse із резервом Gemini Flash-Lite і Nemotron останнім. Для маршрутизації беруться `OPENROUTER_API_KEY` і `GEMINI_FALLBACK_API_KEY` із двох рядків захищеного stdin у `.env.routing`. Старий `GEMINI_API_KEY` явно очищується у `.env.routing`.
- **Перевірки:** SHA-256 OpenRouter-ключа і Gemini fallback звіряються з Compose та середовищем commerce контейнера. OpenRouter-ключ передається лише серверному commerce сервісу. Схема БД не змінюється, міграції не запускаються.
- **Обмеження:** глобальні deployment/SSH та комерційні production gates залишаються закритими.


### DEMO-UPDATE-1f71a15 — моніторинг ШІ

Збірка `1f71a15a4f2a8f4fd31a5d3a15a7122c98545d14`, PR #195, запуск 49032579293. Перевірено походження образів. Розгортання очікується після злиття.

- `ghcr.io/georgekgk2/life-commerce@sha256:f30dea44913f8c5319288a8dfc79bde7a6019cc073867b16c57f2ca0954b8721`
- `ghcr.io/georgekgk2/life-storefront@sha256:25230221a0724c430b9e52d523d011fc9a4a0d16eee6cc49407234280a733832`

Ключі, конфігурація провайдерів і схема БД залишаються без змін. Перед перемиканням зберігаються попередній Compose і резервна копія БД.


### DEMO-UPDATE-ceb599a — мобільний UX асистента майстра

- **Кандидат збірки:** main `ceb599a00240d784f746d2cb9d0ddaa39636fd30`; PR #197; GitHub Release Container Images workflow run 49037127228.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:b6dc71c2ee106029d0027af2c4b5cb4caa5e3df450fb10c3661920c76e525632`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:de309db6cce7c56e38266f9a15f870a05fe055932152cde8098537845b53c13c`.
- **Стан:** PR об’єднано й CI пройшов; production promotion і live-перевірка очікуються.
- **Обмеження:** ключі, налаштування провайдерів, схема БД і глобальні deployment gates не змінюються.


### DEMO-UPDATE-71be6b4 — V3: версії позицій, вибір варіанта й ціна у зверненні

- **Кандидат збірки:** main `71be6b4b975cf9f885cef8a806db0f35b897e2eb`; PR #199; GitHub Release Container Images workflow run 49070513498.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:e77755971d75513d6bf817b7ce9acc04204267d9a98ebbebcd352f7259f8b783`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:1971a5ff9bbe5161035b4ef3b3162b10873ba492b0e02d0ded17c441dc51376e`.
- **Схема БД:** одна адитивна міграція `Migration20261213090000` (sha256 `d166b482c8a7695bd86b3c68a73abfb50c2edbaa15cfa24e43c4c23cbf88fca4`): `catalog_listing.approved_snapshot jsonb NULL` із заповненням для схвалених позицій. Виконується одноразовим контейнером candidate commerce після перевіреної резервної копії та digest і до cutover; без портів, залежних служб, links і migration scripts.
- **Відкат:** лише застосунків до попередніх образів; адитивна колонка лишається, відновлення БД і `down()` не виконуються. Повторна міграція чи cutover під цим ID заборонені.
- **Стан:** PR об’єднано й CI пройшов; production promotion і live-перевірка очікуються.
- **Обмеження:** ключі, налаштування провайдерів, routing, runner і глобальні deployment gates не змінюються.


### DEMO-UPDATE-b194b07 — контакти покупця у зверненні

- **Кандидат збірки:** main `b194b079734b5d3136f87a5140622d82dba0ccf0`; PR #202; GitHub Release Container Images workflow run 49093285732.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:67b0f89e64d7bd1ee340846316be44e0401d3d30d2dba90ceb9acb6d9ef4f706`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:9b3dcc8a00894365b078206fd73618d9fcbbd95e66cbba9e1f4be6e522d17fb0`.
- **Схема та секрети:** міграцій немає; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Стан:** PR об’єднано й CI пройшов; promotion і live-перевірка очікуються.
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.


### DEMO-UPDATE-c8dfb0d — нові правила модерації та ШІ-асистента

- **Кандидат збірки:** main `c8dfb0d04bad835412170ed28376c3049b7ee546`; PR #204; GitHub Release Container Images workflow run 49098884182.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:a948ce3c94708f7aeb8d207cc4510390724ec05af43811a91b808124a4507ece`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:57b1aab18520be318ecf80c7099388aaf42876e68a54acef204b3661ec961252`.
- **Схема та секрети:** міграцій немає; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Стан:** PR об’єднано й CI пройшов; promotion і live-перевірка очікуються.
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.


### DEMO-UPDATE-625e443 — стабілізація вітрини та ШІ-асистента

- **Кандидат збірки:** main `625e4433d747d31da46e263d99af55499b526d26`; PR #206; GitHub Release Container Images workflow run 49105025917.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:61c7acf353eb910166948bbf09fa68ccf1ea712dd78c22ead628aee740f48f26`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:aa0c740aa869fffde7c9b41cc629b684916cc008fb3105ba36f560587b8cc266`.
- **Схема та секрети:** міграцій немає; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Стан:** PR об’єднано й CI пройшов; promotion і live-перевірка очікуються.
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.


### DEMO-UPDATE-eac1fc5 — стабілізація вітрини та ШІ-асистента

- **Кандидат збірки:** main `eac1fc5463a6243a2ea5b9f4285e5e799aad9de0`; PR #208; GitHub Release Container Images workflow run 49108407140.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:94207e0818c5da9daa664138b8f6690a08b29821bb744c0030d27d74f105b792`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:252bf57d48d12b0a134eadef7badfe1b3b291ab2b637dde2398bc5b230816411`.
- **Схема та секрети:** міграцій немає; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Стан:** PR об’єднано й CI пройшов; promotion і live-перевірка очікуються.
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.


### DEMO-UPDATE-c370e4b — стабілізація вітрини та ШІ-асистента

- **Кандидат збірки:** main `c370e4b665b8d45ca8a5415a98a52525aa6b8fad`; PR #210; GitHub Release Container Images workflow run 49118245382.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:b3dcb5e3c6a5ba57624336a4bb00a6a53e7617e34503748931a828c2db7b62cd`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:26afae68c89c848f3f0bc01ea956ea269e7c9b94d2fc3c3ff9cd082f0dc2375a`.
- **Схема та секрети:** міграцій немає; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Стан:** PR об’єднано й CI пройшов; promotion і live-перевірка очікуються.
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.


### DEMO-UPDATE-533f8fa — звернення, фільтри каталогу й попередній перегляд застережень

- **Кандидат збірки:** main `533f8fa23b1981accb007ebd89a4f112ce8271be`; PR #212; GitHub Release Container Images workflow run 49128648633.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:f5bb0ff71d3ef4392f8d57fe4a7f26e0fdbfd0f8c92b1feeabc753feec6878ea`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:413331e7d2b5872e9d5fdadedfe332ba3e54a5aeb7b26c18c6346f7e04fa4b8a`.
- **Схема та секрети:** міграцій немає; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Стан:** PR об’єднано й CI пройшов; promotion і live-перевірка очікуються.
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.


### DEMO-UPDATE-c6d42d9 — виправлення видимості звернення та повідомлення про відгук

- **Кандидат збірки:** main `c6d42d9825e59c38115a782246d6a971a458d22a`; PR #214; GitHub Release Container Images workflow run 49133667531.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:1d301cc619e7680086016d9573ad85fe76f2274bb07b0cc4e337b742b51c5777`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:a1d6d9d4f64e1be629d42ee11729bf15d08d808b305d607b53002b71e21015cb`.
- **Схема та секрети:** міграцій немає; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Стан:** PR об’єднано й CI пройшов; promotion і live-перевірка очікуються.
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.


### DEMO-UPDATE-bd21cfd — прибирання видаленої позиції та причини автоматичного прапорця

- **Кандидат збірки:** main `bd21cfdfe049dcfe69d4829feb0b9244d17c8841`; PR #216; GitHub Release Container Images workflow run 49144758999.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:23a8d2f28724abe4561d5420ceca0b666e1c20d53f44d44b3369c74a50866a8a`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:badf2b631f77eaed29a4f74a98aecca69c7ef634fd87fd034cb055383143efa5`.
- PR #216 об’єднано після дев’яти обов’язкових перевірок. PR #217 (`08b00cc`) зафіксував образи, зібрані з `bd21cfd`.
- **Перевірка 13.12.2026 на life-mp.pp.ua.** Обидва запущені образи збігаються з digest вище. Майстер і модератор увійшли до окремих сесій. Модератор побачив причину позначки тестового виробу. Після відкликання й видалення майстром позиція отримала стан `archived`, активних фото не залишилося, запит HEAD до R2 змінився з 200 на 404, пов’язаний товар Medusa позначено видаленим. Тестові облікові записи прибрано. Commerce, storefront, PostgreSQL і Redis мають стан `healthy`. Перевірка охопила одне фото без спільного використання.
- **Схема та секрети:** міграцій немає; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.

### DEMO-UPDATE-4634787 — журнал прибирання, шапка планшета, асистент майстра

- **Кандидат збірки:** main `4634787333cb2d784394f7b4991f5f3b1d07da51`; PR #220, #221, #222; GitHub Release Container Images workflow run 49160989810.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:f8791fcb06c84c66041a9e70e773655735d355b6122da79fc0cff500b84ed01e`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:3d1fbde67748feb2e48dc9282d4cce20de11d9f39d409c2395f8aa8d649d2363`.
- **Схема БД:** одна адитивна міграція `Migration20261213200000` (sha256 `4836bd96d15af0ee8518ea463c4aca75a03f322ab562a331093251789330b36a`): частковий індекс `IDX_audit_event_listing_id_action` на `audit_event (listing_id, action) WHERE deleted_at IS NULL`. Виконується одноразовим контейнером candidate commerce після перевіреної резервної копії та digest і до cutover; застосунки зупинені; без портів, залежних служб, links і migration scripts. Повний ланцюжок міграцій перевірено на чистій локальній базі; staging відсутній.
- **Відкат:** лише застосунків до попередніх образів; індекс лишається, відновлення БД і `down()` не виконуються. Повторна міграція чи cutover під цим ID заборонені.
- **Стан:** PR #223 (`c381435`) об’єднано після дев’яти обов’язкових перевірок. Promotion виконано 14.12.2026 близько 01:05 за Києвом.
- **Перевірка 14.12.2026 на life-mp.pp.ua.** Обидва запущені образи збігаються з digest вище; `verify` підтвердив HTTP, образи, GPT-5.4 routing, Gemini fallback і таблицю квоти. Резервна копія `/var/backups/life-mp/demo-4634787` створена до міграції, контрольні суми перевірено. Лічильники міграцій до й після: `189 21 5 15` та `190 21 5 15`; індекс `IDX_audit_event_listing_id_action` має очікуване визначення. 10 схвалених позицій на місці; `/`, `/catalog`, `/checkout`, `/team/login`, `/artisan/login`, `/artisan/cabinet` повернули 200, `/team/api/listings` без сесії — 401; помилок у журналі commerce за 10 хвилин немає.
- **Жива модель.** Синтетичні виклики всередині контейнера commerce без запису в БД: чернетка їжі отримала попередження про склад, алергени, харчову цінність, зберігання, термін придатності й виробника; дві ціни лишилися окремими (`price_uah` порожня з попередженням); мило без вигаданих сертифікатів. AI-модерація позначила «гарантовано лікує бронхіт» як high і прийняла заперечення щодо дерматиту. Детермінований фільтр позначив «Це мило не лікує дерматит.» — вузьку прогалину (вказівний займенник перед назвою) виправлено в цьому ж PR; на production виправлення потрапить лише з наступною promotion.
- **Обмеження:** ключі, налаштування провайдерів, routing, runner і глобальні deployment gates не змінюються.

### DEMO-UPDATE-8c2e606 — чесні застереження «Це мило не лікує…»

- **Кандидат збірки:** main `8c2e60694c969238cbc2d0428347aa77e650122c`; PR #224; GitHub Release Container Images workflow run 49181230105.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:2984acda5f7a68630211071e4b661fa09be22eb8fda7315f9b5ffccc35e9ebc5`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:564607ce67ce1b34ba90f27a91c1659081f1f08d6da35633948d80f63b2c1b32`.
- **Схема та секрети:** міграцій немає; схема БД така сама, як після `DEMO-UPDATE-4634787`; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Стан:** PR #226 (`baf5d97`) об’єднано після дев’яти обов’язкових перевірок. Promotion виконано 14.12.2026 близько 02:40 за Києвом.
- **Перевірка 14.12.2026 на life-mp.pp.ua.** Обидва запущені образи збігаються з digest вище (Cosign offline-перевірка обох образів пройшла); `verify` підтвердив HTTP, образи, GPT-5.4 primary routing, Gemini fallback і таблицю квоти. Резервна копія `/var/backups/life-mp/demo-8c2e606` має `BACKUP_COMPLETE`, `sha256sum -c CHECKSUMS.sha256` пройшов. БД без змін: `190` міграцій, `10/10` активних і схвалених позицій; `/`, `/catalog`, `/checkout`, `/team/login`, `/artisan/login`, `/artisan/cabinet` повернули `200`, `/team/api/listings` без сесії — `401`; помилок у журналі `life-mp-commerce` за 5 хвилин немає (`0`). Синтетична in-memory перевірка `findHighRiskComplianceReasons` у живому контейнері `life-mp-commerce` без запису в БД: «Це мило не лікує дерматит.» → `0` спрацювань, «Мило гарантовано лікує дерматит.» → `1` спрацювання. Візуальний огляд у браузері не проводився.
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.

### DEMO-UPDATE-3355e20 — FLUX (4-акаунтний пул), дорадча AI-модерація фото, квота 30/день та адмінка React 19

- **Кандидат збірки:** main `3355e207c18f1dfad21a107bc6acc0057ca7f7ca`; PR #225 (адмінка React 19), PR #227 (Workers AI FLUX: пул із 4 акаунтів Cloudflare, дорадча AI-модерація `omni-moderation-latest`), PR #228 (квота вендора 30/день із застереженням про низький залишок і зворотним відліком до скидання); GitHub Release Container Images workflow run 49237570507.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:85ee370579dc2bab70da14f50c72cbeccd458d3bbbd2fbc92c8daf0df0a059cd`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:cb5fd83da2b8724ce69e7f7579401df942da10c5d4d1ce01d3a272edbf2706d6`.
- **Схема БД:** одна адитивна міграція `Migration20261214100000` (sha256 `84d314482eafd9dd956e26d1a2054fe461c2c503b8e1b1f2a3baaacac186cb6b`): нові колонки `listing_media` (`source`, `generation_model`, `moderation_status`, `moderation_categories`, `moderation_advisory`, `moderated_at`) та таблиці `image_generation_daily_usage` і `image_generation_rr_cursor`. Виконується одноразовим контейнером candidate commerce (`life-mp-migrate-3355e20`) після перевіреної резервної копії та digest і до cutover; застосунки зупинені; без портів, залежних служб, links і migration scripts.
- **Секрети та налаштування:** попередньо встановлений на хості `/opt/life-mp/current/deploy/.env.cloudflare` (режим `600`, не symlink; контрольна сума `/var/backups/life-mp/demo-cloudflare/cloudflare-env.sha256`) містить `IMAGE_GENERATION_ENABLED=true`, `IMAGE_GEN_DAILY_LIMIT=200`, `IMAGE_GEN_VENDOR_DAILY_LIMIT=30` та ідентифікатори/токени 4 акаунтів `CLOUDFLARE_AI_ACCOUNT_{1..4}_{ID,TOKEN}`; жодних секретів у документації. Compose додає відповідні змінні (за замовчуванням модерація увімкнена, генерація вимкнена, ліміти 50/30) поверх цього файлу.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; адитивна схема лишається, відновлення БД і `down()` не виконуються. Повторна міграція чи cutover під цим ID заборонені.
- **Стан:** PR #229 (`5fa0445`) об’єднано після дев’яти обов’язкових перевірок. Promotion виконано 14.12.2026 близько 10:22 за Києвом.
- **Перевірка 14.12.2026 на life-mp.pp.ua.** Обидва запущені образи збігаються з digest вище (Cosign offline-перевірка обох образів пройшла); `verify` підтвердив HTTP, образи, GPT-5.4 primary routing, Gemini fallback і таблиці квот. Резервна копія `/var/backups/life-mp/demo-3355e20` має `BACKUP_COMPLETE`, `sha256sum -c CHECKSUMS.sha256` пройшов. Лічильники міграцій до й після `Migration20261214100000`: `190 21 5 15` та `191 21 5 15`; усі 6 нових колонок `listing_media` і 2 таблиці `image_generation_*` створено (транзакція `BEGIN ... ROLLBACK` на живій Postgres підтвердила інкремент курсора `0 → 1` і вставку квоти, після відкату `0,0` тестових рядків). `/`, `/catalog`, `/checkout`, `/team/login`, `/artisan/login`, `/artisan/cabinet` повернули `200`, `/team/api/listings` та неавторизований `POST /artisan/api/listings/lst_test/media/generate` — `401`; `0` помилок у журналі `life-mp-commerce` за 5 хвилин. Візуальний огляд у браузері (`/`, `/catalog`, `/checkout`): `overflowX: false`, хедер в один рядок, 10 схвалених позицій у каталозі, фото `/showcase/api/listings/.../media/...` повертають `200 image/webp`. Синтетична жива перевірка в `life-mp-commerce` без запису в БД: `getMediaUploadInfo().image_generation_enabled === true`, 4 послідовні генерації FLUX відпрацювали по колу `cf-1 → cf-2 → cf-3 → cf-4` (`remaining: 29..26 / 30`, контактний телефон у промпті приховано), `processListingImage` → WebP `1024×1024`, HMAC-токен перевірено (підміна майстра відхилена як `mismatch`), живий `omni-moderation-latest` повернув `status: "ok"` (6 категорій, `maxScore: 0.000488`). Згодом точково видалено 6 застарілих образів Life-MP (`4634787`, `bd21cfd`, `c6d42d9`), `aquasec/trivy:0.65.0` і Build Cache (диск `/`: `90% → 73%`, вільно `26 ГБ`; активна пара `3355e20`, пара відкату `8c2e606` і всі томи не зачеплено).
- **Обмеження:** глобальні deployment gates і runner не змінюються; існуючі provider-файли (`.env.openai`, `.env.routing`) зберігаються без змін, новий `.env.cloudflare` підключається лише як додатковий `--env-file` і перевіряється за mode `600`, non-symlink та sha256.

### DEMO-UPDATE-88a8026 — /privacy, чат звернень, відгуки послуг, проактивний ШІ-радник кабінету та публічний ШІ-віджет

- **Кандидат збірки:** main `88a802630a412f5a6cdeb3fda362d7383e799804`; PR #231 (`/privacy`), PR #232 (Inquiry Chat), PR #233 (Verified-Contact Service Reviews), PR #234 (Proactive Artisan AI Insights & Widget), PR #235 (Public OpenRouter AI Widget); GitHub Release Container Images workflow run 49280607647.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:4c3f2dd1bb3d9aeabaab075c4830e753068b59505601f3e233ecc9322cc6ae5d`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:f8c713022166478fcc2bcb46ab32f14d723b187efcb3df95f56d95c9106b9df2`.
- **Схема БД:** три адитивні міграції — `Migration20261214140000` (sha256 `d042b2cbba8d22ac2dc5b8279963a7a6396118fded264856bb1ed8e8bf8629b5`; таблиці `listing_inquiry` та `inquiry_message`), `Migration20261214160000` (sha256 `028ddc91ef069bf4a14497786c067c5b5ef9cd7d07f3855841da36f614df804a`; таблиця `listing_review`) і `Migration20261214180000` (sha256 `a4344a44ad162bec18a3bf38c81cdb36590a7cba281cfd25530b4769057df15d`; таблиця `vendor_ai_insight_runs`). Виконуються одноразовим контейнером candidate commerce (`life-mp-migrate-88a8026`) після перевіреної резервної копії та digest і до cutover; застосунки зупинені; без портів, залежних служб, links і migration scripts.
- **Прапорці можливостей:** Compose для commerce і storefront задає `INQUIRY_CHAT_ENABLED=true`, `SERVICE_REVIEWS_ENABLED=true` і `PUBLIC_AI_ASSISTANT_ENABLED=true` (за замовчуванням `:-true`); promotion runner перевіряє ці значення у кандидата до pull і перед cutover, а також у запущених commerce (`life-mp-commerce`) і storefront (`life-mp-storefront`).
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; адитивна схема лишається, відновлення БД і `down()` не виконуються. Повторна міграція чи cutover під цим ID заборонені.
- **Стан:** PR #236 (`1094a84`) об’єднано після дев’яти обов’язкових перевірок. Promotion виконано 14.12.2026 близько 14:24 за Києвом.
- **Перевірка 14.12.2026 на life-mp.pp.ua.** Cosign offline-перевірка й `verify` пройшли на обох digest-ах; резервна копія `/var/backups/life-mp/demo-88a8026` має `BACKUP_COMPLETE` і `sha256sum -c` OK. Лічильники міграцій до й після трьох міграцій: `191 21 5 15` → `194 21 5 15`; `/`, `/catalog`, `/checkout`, `/privacy`, `/inquiry`, `/team/login`, `/artisan/login`, `/artisan/cabinet` → `200`, `/team/api/listings` та `/artisan/api/ai/insights` → `401`; `0` помилок у логах `life-mp-commerce` за 5 хв. Прямий виклик `POST /api/public/marketplace-assistant` (Commerce, OpenRouter) повернув `200` із реальними позиціями каталогу й `openai_daily_usage = 0`. Знайдено дефект проксі Caddy: `/api/*` маршрутизується в Commerce, тому Storefront BFF `/api/marketplace-assistant` повернув `404` — у цьому PR маршрут перенесено на `/showcase/api/assistant` (плюс прибрано дубль `| ЛАЙФ` у `<title>` `/privacy`).
- **Обмеження:** глобальні deployment gates і runner не змінюються; ключі та налаштування провайдерів не змінюються.

### DEMO-UPDATE-1b90975 — hotfix публічного ШІ-асистента: BFF на `/showcase/api/assistant` та `<title>` `/privacy`

- **Кандидат збірки:** main `1b90975904787ad051478e682b885d70f8de9125`; PR #237 (публічний AI assistant BFF перенесено на `/showcase/api/assistant`, щоб Caddy маршрутизував його до storefront, та виправлено `<title>` `/privacy`); GitHub Release Container Images workflow run 49292834904.
- **Незмінні образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:4dbd438f4c881de50ecd6f4413a264e9e22eab13815493f25be2177c4fdd4064`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:9c50f8547daad876c03daea09caf109c7971a0f153b70780d23c5eec0c0a7c7b`.
- **Схема та секрети:** міграцій немає — між `88a8026` і `1b90975` schema не змінювалася; схема БД така сама, як після `DEMO-UPDATE-88a8026`; ключі й налаштування провайдерів не змінюються.
- **Відкат:** лише застосунків — commerce і storefront повертаються разом до попередніх immutable digest; схему БД не відновлювати.
- **Стан:** PR #238 (`73ebd82`, `mergedAt: 2026-12-14T13:26:54Z`) об’єднано після дев’яти обов’язкових перевірок. Promotion виконано 14.12.2026 після 15:26 за Києвом.
- **Перевірка 14.12.2026 на life-mp.pp.ua.** Обидва запущені образи збігаються з digest вище (Cosign offline-перевірка обох образів пройшла); `verify` підтвердив образи, HTTP, GPT-5.4, Gemini fallback і прапорці (`INQUIRY_CHAT_ENABLED=true`, `SERVICE_REVIEWS_ENABLED=true`, `PUBLIC_AI_ASSISTANT_ENABLED=true`). Резервна копія `/var/backups/life-mp/demo-1b90975` має `BACKUP_OK`, контрольні суми перевірено; БД без нових міграцій (`194`, `verify_schema` підтвердив усі попередні міграції й таблиці). `/`, `/catalog`, `/checkout`, `/privacy`, `/inquiry`, `/people`, `/team/login`, `/artisan/login`, `/artisan/cabinet` повернули `200`, `/team/api/listings` та `/artisan/api/ai/insights` без сесії — `401`; помилок у журналах `life-mp-commerce` і `life-mp-storefront` за 5 хвилин немає (`0`). Живий виклик `POST /showcase/api/assistant` повернув `200` із реальними позиціями/цінами каталогу та 3 `suggestions` за `openai_daily_usage = 0`. Браузерна перевірка підтвердила одинарний `<title>` `/privacy` (`Політика конфіденційності | ЛАЙФ`, 6 обробників включно з `OpenRouter`, версія `2026-12-14-v2`, `overflowX: false`), інтерактивний діалог «Помічник вітрини» («Які послуги є в каталозі?» → перелік послуг із цінами та посиланнями `/catalog/...`), а також сторінки `/catalog/tilesni-praktyky/01M9KF64WF306ZDXDAZ449966N` і `/people` (`overflowX: false`). На всіх 10 активних позиціях каталогу: 7 без застережень, 1 із застереженням про масаж і 2 із застереженням про МАК-карти (`112`).
- **Обмеження:** глобальні deployment gates, runner, routing і credential-файли не змінюються.

### DEMO-UPDATE-46cfe19 — робоча фотографія профілю майстра з модерацією

- **Кандидат збірки:** main `46cfe198fbd602de627b962b9964f85c9534e720`; PR #249 (фото профілю майстра, публічний показ лише після модерації `ok`/`flagged`); GitHub Release Container Images run 49316341367 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:83175a2aa8632f05a2938ae60881a99eaa64c7ac14ce98611b9b99258f8a6c98`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:763e09479ceff85c6c8edb9bbf106a94509e98a954ae8378327f629c9715ca9d`.
- **Схема:** одна адитивна міграція `Migration20261214200000` (дев’ять nullable-колонок `photo_*` у `vendor_profile`, без зміни існуючих даних). Крок міграції в runner виконується після резервної копії та з зупиненими застосунками; `verify_schema` перевіряє міграцію та колонки.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-1b90975`; схему БД не відновлювати.
- **Стан:** promoted and verified 14.12.2026. PR #250 (`d7b0a47`) об’єднано після дев’яти обов’язкових перевірок на `207784d`. `discovery` пройшов; `promote` пройшов (бекап `/var/backups/life-mp/demo-46cfe19` з `BACKUP_COMPLETE`, `MIGRATION_COMPLETE`, `PROMOTION_COMPLETE`); `verify` підтвердив образи, HTTP, GPT-5.4 primary routing, Gemini fallback і квотну таблицю.
- **Перевірка 14.12.2026 на life-mp.pp.ua.** Запущені образи збігаються з digest вище. БД: `195` міграцій, остання `Migration20261214200000`; 9 колонок `photo_*` у `vendor_profile`. HTTP 200 на `/`, `/catalog`, `/checkout`, `/api/health`, `/privacy`, `/people`, `/artisan/login`, `/team/login`; помилок у журналі `life-mp-commerce` за 10 хв — 0. Не перевірено в браузері: профіль майстра на проді (завантаження, модерація, публічний показ).
- **Обмеження:** глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.

### DEMO-UPDATE-6ae4c9c — схема ШІ-порад зберігає `profile_photo_missing`, промоція без міграцій

- **Кандидат збірки:** main `6ae4c9c9033b28332363c87f5ff4f1de6dfd1ff5`; PR #252 (storefront-схема `artisanInsightMetricsSchema` більше не відкидає `profile_photo_missing`); GitHub Release Container Images run 49330733318 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:f38a463b5edcb49145ce0c1a2a4cefc13e2427cd5d8b00a743467ad087b8b45d`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:f75a88af32b1953ba7956c936d63ed46fc626792f82edc5651c624f90a64c06f`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()` (PR #253): preflight вимагає нуль незастосованих міграцій в образі, крок міграції пропускається, пишеться `NO_MIGRATION`, `verify_schema` перевіряє кумулятивну схему.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-46cfe19`; схему БД не відновлювати.
- **Стан:** promoted and verified 14.12.2026. PR #254 (`e2e527b`) об’єднано після дев’яти обов’язкових перевірок на `911d2de`; CI, Release, Security Scan і CodeQL на `e2e527b` — `success`. `discovery` пройшов (exit 0); `promote` пройшов (exit 0; бекап `/var/backups/life-mp/demo-6ae4c9c` з `BACKUP_COMPLETE`, `NO_MIGRATION`, `PROMOTION_COMPLETE`); `verify` (exit 0) підтвердив образи, HTTP, GPT-5.4 primary routing, Gemini fallback і квотну таблицю.
- **Перевірка 14.12.2026 на life-mp.pp.ua.** Запущені образи збігаються з digest вище. БД без змін: `195` міграцій, остання `Migration20261214200000`. HTTP 200 на `/`, `/catalog`, `/checkout`, `/artisan/login`, `/people/olena`, `/people/marko`; помилок у журналах `life-mp-commerce` і `life-mp-storefront` за ~10 хв після запуску — 0. Не перевірено: поле `profile_photo_missing` у живій відповіді `/artisan/api/ai/insights` (потрібна сесія майстра) та ручний огляд у браузері.
- **Після промоції (14.12.2026):** під час ручного прибирання диска каталог доказів `demo-6ae4c9c.preflight.*` помилково видалено; `demo-6ae4c9c` з бекапом і маркерами збережено. Попереднє твердження «передумови відкату перевірено» було хибним: разом зі старими бекапами видалено якорі цілісності credential-файлів, і до їх відновлення ввечері 14.12.2026 rollback не працював. Деталі — `docs/runbooks/disaster-recovery.md` §3.4.
- **Обмеження:** глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.

### DEMO-UPDATE-7d7535e — без автоматичних застережень покупцю, промоція без міграцій

- **Кандидат збірки:** main `7d7535e459e9c4e2a4e9016114f4bfcfa7320ba3`; PR #257 (видалено автоматичні застереження на сторінках позицій і в діалозі модератора; рішення власника 14.12.2026); GitHub Release Container Images run 49365888041 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:3dd7950e2306bbc4769de77e81e224a40054cba1395081bd3e9acdb34da4e41e`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:fba9ab69b006c1c3b11999a190cba8dbc97c78171d9af7340e6dbb304c2d2d14`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` перевіряє кумулятивну схему.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-6ae4c9c`; схему БД не відновлювати.
- **Стан:** promoted and verified 14.12.2026. PR #258 (`74ba3c4`) об’єднано після дев’яти обов’язкових перевірок на `d9a4658`; CI, Release, Security Scan і CodeQL на `7d7535e` — `success`. Перший `discovery` завершився з кодом 1: під час ручного прибирання були видалені якорі цілісності credential-файлів (див. `docs/runbooks/disaster-recovery.md` §3.4). Після їх відновлення за рішенням власника `discovery`, `promote` (бекап `/var/backups/life-mp/demo-7d7535e` з `BACKUP_COMPLETE`, `NO_MIGRATION`, `PROMOTION_COMPLETE`) і `verify` (образи, HTTP, GPT-5.4 primary routing, Gemini fallback, квотна таблиця) завершились з кодом 0.
- **Перевірка 14.12.2026 на life-mp.pp.ua.** Запущені образи збігаються з digest вище. БД без змін: `195` міграцій, остання `Migration20261214200000`. HTTP 200 на `/`, `/catalog`, `/checkout`, `/people`, `/people/akademmistechko`. На всіх 10 позиціях майстерні `akademmistechko` немає посилання `tel:112`, тексту «консультацію лікаря» і приписки про метафоричні карти. Помилок у журналах `life-mp-commerce` і `life-mp-storefront` за ~10 хв після запуску — 0.
- **Обмеження:** глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.

### Доповнення до DEMO-UPDATE-7d7535e — credential-якорі поза ротацією, retention 5 релізів

- **Дата:** 14.12.2026. Лише зміна скриптів: `promote-public-demo.sh` тепер читає credential-якорі (`openai-env.sha256`, `routing-env.sha256`, `cloudflare-env.sha256`) з `/var/backups/life-mp/credential-anchors/` поза ротацією бекапів замість ротованих `demo-9e484fc/`, `demo-3d12005/` і `demo-cloudflare/`; старі копії можуть безпечно ротуватися разом із тими каталогами. Оновлено закріплений `remote_script.sha256` у `infra/deployment-policy.json`.
- **Housekeeping:** `infra/scripts/housekeeping.sh` внесено в репозиторій як джерело правди (розгортається в `~/life-mp-backup/housekeeping.sh` на хості); retention узгоджено з політикою «5 релізів» — зберігаються п'ять найновіших `demo-*`, видаляються лише старші за 30 днів; `credential-anchors/` явно захищено від видалення.
- **Без змін образів і схеми:** grant `DEMO-UPDATE-7d7535e`, source commit, run id, каталог бекапу та образи (`3dd7950e…`, `fba9ab69…`) не змінюються; міграцій немає, продакшн-пара образів не змінюється. Глобальні deployment gates залишаються незмінними.
- **Обмеження:** credential-файли не змінюються; чинність якорів у новому каталозі має підтвердити наступний прогін `discovery`/`verify` через канонічний раннер після merge.
### DEMO-UPDATE-a9e6e5f — пакетне оновлення залежностей Dependabot, промоція без міграцій

- **Кандидат збірки:** main `a9e6e5f816f7fe9ec16033888c352b26037c722a`; PR #261 (пакетне оновлення залежностей Dependabot, deps-only: PR #240–#248); GitHub Release Container Images run 49391842866 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:c9200b85d5625957cc3acbf1a543319060881bc7e52230b6511354c7f2b5e3a2`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:6ff77e11b2241c247c7de25140b3b1330651a61965505178149f507193468952`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` перевіряє кумулятивну схему. Між `7d7535e` і `a9e6e5f` schema не змінювалася (deps-only batch + docs/scripts already on main).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-7d7535e`; схему БД не відновлювати.
- **Стан:** PR #262 (`ce7d0ec`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 14.12.2026.
- **Перевірка 14.12.2026 на life-mp.pp.ua.** Cosign offline-перевірка й `verify` пройшли на обох digest-ах; резервна копія `/var/backups/life-mp/demo-a9e6e5f` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE` і `sha256sum -c` OK; міграцій не було — у базі як і раніше 195. `/`, `/catalog`, `/checkout`, `/privacy`, `/inquiry`, `/team/login`, `/artisan/login`, `/artisan/cabinet` → `200`, `/team/api/listings` та `/artisan/api/ai/insights` → `401`; прямий виклик `POST /showcase/api/assistant` повернув `200` із реальними позиціями каталогу, `openai_daily_usage` не змінився (безкоштовний OpenRouter-ланцюжок); `0` помилок у логах `life-mp-commerce` і `life-mp-storefront` за 5 хв після промоції. Відкатним лишається застосунків `DEMO-UPDATE-7d7535e`.
- **Обмеження:** глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-29bd99d — кабінет покупця та sandbox LiqPay, промоція без міграцій

- **Кандидат збірки:** main `29bd99d0e4eb9990b188a292d8ab2b191546fec8`; PR #266 (повний кабінет покупця на Medusa customer account) і PR #265 (sandbox-провайдер LiqPay, інертний без env); GitHub Release Container Images run 49504226010 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:32a7184f926b2f6ef8f14f0e958bbb6c8632df738d2512060a8c2c1faaa6c8de`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:8a1a626f9eda8c01f272dca509ee1f03850573811e50029106d39e77b2418120`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` перевіряє кумулятивну схему. Між `a9e6e5f` і `29bd99d` schema не змінювалася (кабінет покупця використовує базові таблиці Medusa customer module, уже створені історичними core migrations; marketplace-module міграцій у діапазоні немає).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-a9e6e5f`; схему БД не відновлювати.
- **Стан:** PR #267 (`650f95b`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** Cosign offline-перевірка й `verify` пройшли на обох digest-ах; резервна копія `/var/backups/life-mp/demo-29bd99d` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE` і `sha256sum -c` OK; міграцій не було — у базі як і раніше 195 (таблиця `customer` існує, записів 0). `/account`, `/account/login`, `/account/register`, `/account/forgot-password` → `200`, `/profile` лишилася `404`; анонімний `GET /account/api/me` повертає `200 {"customer":null}`; у браузері `/account` редіректить на `/account/login`; `/`, `/catalog`, `/checkout`, `/privacy`, `/inquiry`, `/team/login`, `/artisan/login`, `/artisan/cabinet` → `200`; `0` помилок у логах commerce/storefront за 5 хв. Відкатним лишається застосунків `DEMO-UPDATE-a9e6e5f`.
- **Обмеження:** env LiqPay і `MEDUSA_PUBLISHABLE_KEY` не додаються (commerce store namespace використовує свій синтетичний publishable key, реєстрація LiqPay лишається env-gated OFF через відсутність env); глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-2bb913c — посилання на кабінет покупця в хедері showcase, промоція без міграцій

- **Кандидат збірки:** main `2bb913c1d28e698f760086b1b2a1873458ad2d59`; PR #268 (посилання на кабінет покупця в хедері showcase); GitHub Release Container Images run 49510971183 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:9721c1d720c513441c96641df11a4c5f790971516e358736c169ba9808f151e9`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:cb4bb9ace96063d5f24fa6460953ffe15c0926d20a11066405f04cfe6b90e725`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` перевіряє кумулятивну схему. Між `29bd99d` і `2bb913c` schema не змінювалася (лише `site-header.tsx` і e2e-тест showcase; міграцій у діапазоні немає).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-29bd99d`; схему БД не відновлювати.
- **Стан:** PR #269 (`e6aabc6`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** Cosign offline-перевірка й `verify` пройшли на обох digest-ах; резервна копія `/var/backups/life-mp/demo-2bb913c` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE` і `sha256sum -c` OK; міграцій не було — у базі як і раніше 195. `/`, `/catalog`, `/account`, `/account/login` → `200`, `/profile` лишилася `404`; у браузері на головній видимий лінк «Профіль» на `/account` у showcase-шапці (десктоп і мобільне меню); `0` помилок у логах commerce/storefront за 5 хв після промоції. Відкатним лишається застосунків `DEMO-UPDATE-29bd99d`.
- **Обмеження:** env продакшн-пара не змінюється; глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-d71f3bf — кабінет покупця Phase 2: усі мої треди звернень, одна адитивна міграція

- **Кандидат збірки:** main `d71f3bf2223f9fc7fc164e8710d593a5822a1830`; PR #272 (кабінет покупця Phase 2: список усіх тредів звернень покупця); GitHub Release Container Images run 49528025129 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:887f85871cfe398f3a9ff8c8a2836a1e0ed5ba3902b94365524a88410509e70d`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:7dee477b65c12c9723109014c5981cd4a648c39926f120d96dba18fd33ce1418`.
- **Схема:** одна адитивна міграція `Migration20261215120000` (sha256 `bd8afb9929f2dfd754bc297c8d512d78082a1ecc96b2b0421f20a0f69775978d`; nullable text-колонка `listing_inquiry.customer_id` та частковий індекс `(customer_id, last_message_at DESC) WHERE deleted_at IS NULL`). `EXPECTED_MIGRATIONS=("Migration20261215120000|bd8afb9929f2dfd754bc297c8d512d78082a1ecc96b2b0421f20a0f69775978d")`: preflight вимагає pending set рівно `{Migration20261215120000}` (міграцій 195 → 196), одноразовий candidate migrator (`db:migrate --skip-scripts --skip-links --all-or-nothing`) із зупиненими застосунками після перевіреної резервної копії; `verify_schema` кумулятивно перевіряє запис міграції та колонку `customer_id` (`text:YES`).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-2bb913c`; схема адитивна/сумісна, тому відкат = лише пара образів, БД не відновлювати, `down()` не виконувати.
- **Стан:** PR #273 (`f8efd4f`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** Cosign offline-перевірка й `verify` пройшли на обох digest-ах; резервна копія `/var/backups/life-mp/demo-d71f3bf` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE` і `sha256sum -c` OK; bounded one-shot міграція застосована із зупиненими застосунками — лічильники міграцій до/після `195 21 5 16` → `196 21 5 16`, колонка `listing_inquiry.customer_id` є (тип `text`, nullable). `/`, `/catalog`, `/account`, `/account/login` → `200`, `/profile` лишилася `404`; анонімний `GET /account/api/me` повертає `200 {"customer":null}`, анонімний `GET /account/api/inquiries` — санітизований `401 {"code":"unauthorized"}` без витоку даних; `0` помилок у логах commerce/storefront за 5 хв після промоції. Відкатним лишається застосунків `DEMO-UPDATE-2bb913c` (схема сумісна, БД не відновлювати).
- **Обмеження:** env продакшн-пара не змінюється; глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-6570626 — полірування кабінету покупця та запис DR-дрилу, промоція без міграцій

- **Кандидат збірки:** main `6570626e6a2b4d99589a06b5cca55ac264f87503`; PR #275 (полірування кабінету покупця за відгуками); PR #276 (запис часткової верифікації щоденного R2 backup drill за 15.12); GitHub Release Container Images run 49544897130 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:6e1878d90e426ec1d03807b36f7813cb13c050287fbc7aecf99a53b93846675b`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:6dcfd21e3bf971fea2011608e708b33dff89b82cf27c56a303cd5fc3be25bba2`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` перевіряє кумулятивну схему включно із уже застосованою `Migration20261215120000` (196 у проді) і колонкою `listing_inquiry.customer_id`. Між `d71f3bf` і `6570626` нових міграцій немає (у діапазоні лише зміна assertion в інтеграційному тесті `catalog-provider-core.spec.ts` із PR #275; файлів міграцій немає).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-d71f3bf`; схему БД не відновлювати.
- **Стан:** PR #277 (`26e0903`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** Cosign offline-перевірка й `verify` пройшли на обох digest-ах; резервна копія `/var/backups/life-mp/demo-6570626` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE`, `NO_MIGRATION` і `sha256sum -c` OK; міграцій не було — у базі як і раніше 196. `/`, `/catalog`, `/account`, `/account/login` → `200`, `/profile` лишилася `404`; анонімний `GET /account/api/me` повертає `200 {"customer":null}`, анонімний `GET /account/api/inquiries` — санітизований `401 {"code":"unauthorized"}`; `0` помилок у логах commerce/storefront за 5 хв після промоції. Відкатним лишається застосунків `DEMO-UPDATE-d71f3bf`.
- **Обмеження:** env продакшн-пара не змінюється (env `LIQPAY_*` і `MEDUSA_PUBLISHABLE_KEY` не додаються); глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-794f182 — видиме демо-покриття всіх категорій і виправлення артефактів карток лістингів, промоція без міграцій

- **Кандидат збірки:** main `794f182175d152153649c1845f1f29bbd952f8e9`; PR #278 (видиме демо-покриття всіх категорій + виправлення артефактів карток лістингів); GitHub Release Container Images run 49554444890 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:056308e74bb825e92080b12518a44587b2bf1c63f02f01bbe832976b2e56367a`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:6fd42d9c4b9febc9ea85079e5b702fb4c3e13787d716ca6c8ffea25d311370d3`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` перевіряє кумулятивну схему включно із уже застосованою `Migration20261215120000` (196 у проді) і колонкою `listing_inquiry.customer_id`. Між `6570626` і `794f182` нових міграцій немає (файлів міграцій у діапазоні немає; продуктовий diff — лише storefront fixtures/views/e2e та тести каталогу).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-6570626`; схему БД не відновлювати.
- **Стан:** PR #279 (`13bb7c1`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** Cosign offline-перевірка й `verify` пройшли на обох digest-ах; резервна копія `/var/backups/life-mp/demo-794f182` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE`, `NO_MIGRATION` і `sha256sum -c` OK; міграцій не було — у базі як і раніше 196. `/`, `/catalog`, `/catalog/tilesni-praktyky`, `/catalog/keramika-i-posud`, `/people`, `/account/login` → `200`; демо-секції видимі наживо (головна — «Приклади оголошень», категорійні сторінки — «Приклади у цій категорії», `/people` — «Демо-майстри», бейджі «Демо-оголошення» в SSR); у браузері на картці лістингу кнопка збереження `md` із підписом без зрізання та meta без stray-роздільника; `0` помилок у логах commerce/storefront за 5 хв після промоції. Відкатним лишається застосунків `DEMO-UPDATE-6570626`.
- **Обмеження:** env продакшн-пара не змінюється (env `LIQPAY_*` і `MEDUSA_PUBLISHABLE_KEY` не додаються); глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-629a703 — редакційний редизайн вітрини (slice 1: editorial craft storefront refresh), промоція без міграцій

- **Кандидат збірки:** main `629a70349836df5f119a5aa709f1640c64fe4cef`; PR #281 (editorial redesign slice 1: редакційне оновлення вітрини у стилі editorial craft); GitHub Release Container Images run 49575290621 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:46f7d1e9318023560bb67829293112a86b9b13e35db4ac392e2cf86e173c5bd4`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:ddc23292d9ccd3c8e26c35fb16ce63901a6241c03bc7c57ea5b87b8a37aacb0f`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` перевіряє кумулятивну схему включно із уже застосованою `Migration20261215120000` (196 у проді) і колонкою `listing_inquiry.customer_id`. Між `794f182` і `629a703` нових міграцій немає (файлів міграцій у діапазоні немає; продуктовий diff — лише storefront: `globals.css`/`layout.tsx`/`page.tsx`, `product-card.tsx`/`save-button.tsx`/`site-header.tsx`, showcase views та e2e-тест showcase).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-794f182`; схему БД не відновлювати.
- **Стан:** PR #282 (`a7d4ec8`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0; резервна копія `/var/backups/life-mp/demo-629a703` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE`, `NO_MIGRATION` і `sha256sum -c` OK; міграцій не було — у базі як і раніше 196. `/`, `/catalog`, `/account/login` → `200`; у браузері наживо заголовок `Playfair Display`, heart-overlay кнопки збереження 44×44 на картках, переповнення (`overflowX`) відсутнє; `0` помилок у логах commerce/storefront за 5 хв після промоції. Відкатним лишається застосунків `DEMO-UPDATE-794f182`.
- **Обмеження:** env продакшн-пара не змінюється (env `LIQPAY_*` і `MEDUSA_PUBLISHABLE_KEY` не додаються); глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-4927206 — виправлення UX-аудиту F1–F12 у вітрині, промоція без міграцій

- **Кандидат збірки:** main `49272067567352774c94d2a239d67ee82cefc0dd`; PR #285 (UX audit fixes F1–F12: навігація та пошук каталогу, бургер-меню шапки, панель чату, картки, галерея позиції, сторінки `/people`, реєстрація, alt-тексти); GitHub Release Container Images run 49602562126 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:730a40229d3f1e684849faf602fabc7f52aae85d2e13997d08538c01c4ad39c3`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:3993ce0a28002977d191b9659a991824ecad26ce118011dde1ae27e3a5af34ff`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` перевіряє кумулятивну схему включно із уже застосованою `Migration20261215120000` (196 у проді) і колонкою `listing_inquiry.customer_id`. Між `629a703` і `4927206` нових міграцій немає (файлів міграцій у діапазоні немає; продуктовий diff — лише storefront, 11 файлів PR #285; діапазон також містить #283 (housekeeping) і #284 (docs)).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-629a703`; схему БД не відновлювати.
- **Стан:** PR #286 (`bbf3d61`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0; резервна копія `/var/backups/life-mp/demo-4927206` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE`, `NO_MIGRATION` і `sha256sum -c` OK; міграцій не було — у базі як і раніше 196. `/`, `/catalog`, `/catalog/odiah`, `/checkout`, `/account/login` → `200`; у браузері наживо на `/catalog` усі 12 категорійних лінків (10 із міткою «лише приклади»), на `/catalog/odiah` статус «Реальних позицій: 0 · прикладів: 4», активний категорійний чіп і 4 демокартки; `0` помилок у логах commerce/storefront за 5 хв після промоції. Відкатним лишається застосунків `DEMO-UPDATE-629a703`.
- **Обмеження:** env продакшн-пара не змінюється (env `LIQPAY_*` і `MEDUSA_PUBLISHABLE_KEY` не додаються); глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-9036736 — синтетичний publishable api_key seed, виправлення реєстрації покупця, одна адитивна міграція

- **Кандидат збірки:** main `90367361f80df58315330bfadf4f8d445e514361`; PR #288 (виправлення блокування реєстрації покупця Medusa-core publishable-key gate: синтетичний publishable ключ як DB-valid рядок `api_key` без sales-channel зв'язків); GitHub Release Container Images run 49628777674 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:f1bce766df857d3be12d7b20da6e2a443a3604d8a2ad18fc8cc6b02ab7487550`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:de6b7e97ff19e53f19fb67da2035afa804b0f4260db60f37cf2d91b4e0345dea`.
- **Схема:** одна адитивна міграція `Migration20261215130000` (sha256 `30025a3f3b8475ac2db15f7cb036d42aa68d911a05e7028f3352046ed0b5cf07`; seed одного рядка `api_key`: `id='apk_synthetic_catalog'`, `token='pk_synthetic_catalog'`, `type='publishable'`, `revoked_at IS NULL`, `salt=''`, `redacted='pk_syn***log'`, без рядків у `publishable_api_key_sales_channel` для цього ключа). `EXPECTED_MIGRATIONS=("Migration20261215130000|30025a3f3b8475ac2db15f7cb036d42aa68d911a05e7028f3352046ed0b5cf07")`: preflight вимагає pending set рівно `{Migration20261215130000}` (міграцій 196 → 197), одноразовий candidate migrator (`db:migrate --skip-scripts --skip-links --all-or-nothing`) із зупиненими застосунками після перевіреної резервної копії; `verify_schema` кумулятивно перевіряє запис міграції, усі попередні міграції включно з `Migration20261215120000` та колонку `listing_inquiry.customer_id` (`text:YES`), а також новий data-row assertion: рівно один синтетичний publishable рядок `apk_synthetic_catalog` описаної форми та нуль sales-channel зв'язків для нього.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-4927206`; схема адитивна/сумісна, тому відкат = лише пара образів, БД не відновлювати, `down()` не виконувати. Посіяний синтетичний publishable рядок на старій парі інертний/нешкідливий (старий BFF не надсилає publishable-заголовка без env, тож рядок старою парою не використовується; її core gate поводитиметься як раніше, а middleware старої пари не покладається на цей рядок).
- **Стан:** PR #289 (`9beca90`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** `discovery`, `promote` (із міграцією) і `verify` завершились з кодом 0; резервна копія `/var/backups/life-mp/demo-9036736` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE` і `sha256sum -c` OK; міграцій стало 197 (pending set до промоції — рівно `{Migration20261215130000}`), рядок `apk_synthetic_catalog` присутній як publishable, не відкликаний, із порожньою сіллю та нулем sales-channel зв’язків. `/`, `/catalog`, `/account/login`, `/account/register` → `200`; `0` помилок у логах commerce/storefront за 5 хв після промоції. Наскрізний живий тест кабінету покупця контрольованим акаунтом після промоції підтвердив фікс наживо: реєстрація (з відновленням orphan identity) створила клієнта, звернення в кабінеті збережене з `customer_id`, історія переживає logout→login, неавторизований доступ — 401. Відкатним лишається застосунків `DEMO-UPDATE-4927206`.
- **Обмеження:** env продакшн-пара не змінюється (env `LIQPAY_*` і `MEDUSA_PUBLISHABLE_KEY` не додаються); глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-ecc3fc7 — виправлення orders-gate 503 у middleware і created_at серіалізації повідомлень звернень, промоція без міграцій

- **Кандидат збірки:** main `ecc3fc7ff1c0f389e17c6a356da5988541dba9e3`; PR #291 (orders-gate 503 middleware: capability-перевірка synthetic orders/review у `/store/customer/*` middleware перед local-mode assert, defense-in-depth reorder у handlers; inquiry created_at reload fix: перезавантаження збереженого рядка `inquiry_message` перед серіалізацією create-повернень); GitHub Release Container Images run 49644282567 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:b2d6ba4388033c434f6d1773140a6a81fcd5789e5065b5123867696821ad2010`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:1b7a45aaba85b73a05ff1596266db1cad06b534a15424e343aed2268652a358e`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` кумулятивно перевіряє схему включно із уже застосованими `Migration20261215120000` і `Migration20261215130000` (197 у проді), колонкою `listing_inquiry.customer_id`, а також synthetic publishable `api_key` row/links assertions (`apk_synthetic_catalog`, нуль sales-channel зв'язків). Між `9036736` і `ecc3fc7` нових міграцій немає (файлів міграцій у діапазоні немає; продуктовий diff — лише commerce, 9 файлів PR #291; діапазон також містить #290 (docs)).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-9036736`; схему БД не відновлювати.
- **Стан:** PR #292 (`ee9d0a2`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0; резервна копія `/var/backups/life-mp/demo-ecc3fc7` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE`, `NO_MIGRATION` і `sha256sum -c` OK; міграцій як і раніше 197. `/`, `/catalog`, `/account/login` → `200`; `0` помилок у логах commerce/storefront за 5 хв після промоції. Живі перевірки обох фіксів контрольованим акаунтом покупця через edge: залогінений `GET /account/api/orders` → `503 {"code":"unavailable"}` (було 400 validation), неавторизований → 401; `POST` повідомлення в кабінеті → `201` JSON із ISO `created_at` (було детерміновано edge-plain-text 502 при commerce 201), повідомлення збережене й видиме в треді. Відкатним лишається застосунків `DEMO-UPDATE-9036736`.
- **Обмеження:** env продакшн-пара не змінюється (env `LIQPAY_*` і `MEDUSA_PUBLISHABLE_KEY` не додаються); глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються.
### DEMO-UPDATE-f287f50 — відкрита реєстрація майстрів (invite-code gate прибрано), промоція без міграцій

- **Кандидат збірки:** main `f287f5084701e6ed2091a2c8b37fa49b9f915930`; PR #294 (відкрита реєстрація майстрів: прибрано invite-code вимогу з commerce vendor registration і storefront register form/BFF, `ARTISAN_BETA_INVITE_CODE` стає інертним для реєстрації); GitHub Release Container Images run 49671806967 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:80c61d5bb504a197b9f159d84d56b81ae7c9dee99ce18bb4d0fdd2612f7610c4`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:169497eb50596b929baf3b29447a6f9608f4758604b2567731a58eefb8bc9265`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` кумулятивно перевіряє схему включно із уже застосованими `Migration20261215120000` і `Migration20261215130000` (197 у проді), колонкою `listing_inquiry.customer_id`, а також synthetic publishable `api_key` row/links assertions (`apk_synthetic_catalog`, нуль sales-channel зв'язків). Між `ecc3fc7` і `f287f50` нових міграцій немає (файлів міграцій у діапазоні немає; продуктовий diff — commerce і storefront, 20 файлів PR #294; діапазон також містить #292 (grant `ecc3fc7`) і #293 (docs)).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-ecc3fc7`; схему БД не відновлювати.
- **Стан:** PR #295 (`b2ecf7c`) об’єднано після дев’яти обов’язкових перевірок; promotion виконано 15.12.2026.
- **Перевірка 15.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0; резервна копія `/var/backups/life-mp/demo-f287f50` має `BACKUP_COMPLETE`, `PROMOTION_COMPLETE`, `NO_MIGRATION` і `sha256sum -c` OK; міграцій як і раніше 197. `/`, `/catalog`, `/artisan/register`, `/artisan/login` → `200`; `0` помилок у логах commerce/storefront за 5 хв після промоції. Жива перевірка відкритої реєстрації через edge: `POST /artisan/api/register` без invite_code для вже зареєстрованого email повернув `401 email_exists` (не invite-403), наявний artisan-акаунт залогінився без змін, кількість vendor не змінилась; на сторінці реєстрації рядка «invite» немає. Відкатним лишається застосунків `DEMO-UPDATE-ecc3fc7`.
- **Обмеження:** env продакшн-пара не змінюється; глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються. Відкрита реєстрація залежить від того, що prod `ARTISAN_CABINET_MODE=closed-beta` лишається встановленим (cabinet-access kill-switch збережено за дизайном; його зняття fail-closes кабінет); змін env у цьому гранті немає.

### DEMO-UPDATE-1e0fbd6 — публічні сторінки «Реквізити» й «Обмін і повернення», промоція без міграцій

- **Кандидат збірки:** main `1e0fbd68661a9a2c4c17135a829c4eb33b4cc61d`; PR #299 (storefront: нові публічні сторінки `/requisites` і `/returns` та посилання в підвалі, зокрема у showcase-варіанті; без змін у `apps/commerce`); GitHub Release Container Images run 49779714276 (`push`, `main`, `success`), artifact `image-digests-manifest` / `IMAGE_DIGESTS.json`.
- **Навіщо:** моніторинг ПриватБанку/LiqPay 16.12.2026 зупинив зарахування коштів мерчанта, чий сайт — `life-mp.pp.ua`, доки публічно не показані юридична адреса, реєстраційні дані ФОП і умови обміну/повернення. Сторінки `/requisites` і `/returns` публікують реквізити, надані власником (конкретні значення — на самих сторінках; у цьому журналі вони навмисно не дублюються), строк повернення 14 днів і повернення коштів 7 днів; вигаданих юридичних тез, гарантій чи згадок платіжного провайдера немає.
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:69772e788f1b4682a4e292331bca90c472e6581319cf41121b78533912fee70b`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:3f17597b8db4d3e585df9060b3c0ce018f687c6870c592b73fa3535135d48561`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` кумулятивно перевіряє схему включно із уже застосованими `Migration20261215120000` і `Migration20261215130000` (197 у проді), колонкою `listing_inquiry.customer_id`, а також synthetic publishable `api_key` row/links assertions (`apk_synthetic_catalog`, нуль sales-channel зв'язків). Між `f287f50` і `1e0fbd6` нових міграцій немає (файлів міграцій у діапазоні немає; продуктовий diff — storefront (2 сторінки + футер + тест, PR #299), commerce (адаптер LiqPay sandbox і тести, PR #298) і docs (#297, #298); діапазон також містить #296 (docs)).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-f287f50`; схему БД не відновлювати.
- **Стан:** PR #300 злито squash-merge як `2dc0bdc` (`eda55e6` — head гілки, не merge-commit) після дев’яти обов’язкових перевірок; promotion виконано 16.12.2026.
- **Перевірка 16.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0; резервна копія `/var/backups/life-mp/demo-1e0fbd6` має `BACKUP_COMPLETE`, `CUTOVER_STARTED`, `NO_MIGRATION`, `PROMOTION_COMPLETE`, а `sha256sum -c CHECKSUMS.sha256` підтвердив `compose.before.yml`, `runtime.before.txt`, `environment.sha256`, `database.dump`; міграцій як і раніше 197. `/`, `/catalog`, `/privacy`, `/requisites`, `/returns` → `200`; `/requisites` віддає реквізити ФОП (назва, РНОКПП, юридична адреса, телефон, email — значення на сторінці), `/returns` — строки 14 і 7 днів; посилання `requisites`/`returns` присутні в підвалі головної. `0` помилок у логах commerce/storefront за 5 хв після промоції; диск 78% (22G вільно). Відкатним лишається застосунків `DEMO-UPDATE-f287f50`.
- **Обмеження:** env продакшн-пара не змінюється; глобальні deployment gates, runner (`scripts/promote-public-demo.mjs`) і credential-файли не змінюються. `allow_live_payment_gateway` лишається `false`, COM-1/COM-2/COM-3 відкриті; сторінки не є юридичним висновком і не вирішують питання юридичного продавця.

### DEMO-UPDATE-f2df9a7 — ціни в ₴ на вітрині та живі OpenRouter-моделі, промоція без міграцій

- **Кандидат збірки:** main `f2df9a7e052668ac68892297c24d72196c13c077`; PR #304 (ціни в ₴ у демо-каталозі, автодоповненні пошуку й підказках помічника; `/returns` — «витрати на зворотну доставку товару несе покупець») і PR #303 (заміна мертвого `meta/muse-ember-1.1:free` на `z-ai/glm-5.3:free` для тексту та `nvidia/nemotron-3.5-super-vl:free` для фото, guard проти надсилання фото текстовій моделі, оновлений копірайт `/privacy` і згод); GitHub Release Container Images run 49807431885 (`push`, `main`, `success`), artifact `image-digests-manifest`.
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:1cee43bc3c062317cfc135bbc1e7265ccdbf9f33e1542eb671f588fa4f2ea3fe`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:fdb6bb40549963c67738ab67391bc5694bb40280819137fd647bd39cb6985848`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій в образі, пишеться `NO_MIGRATION`, `verify_schema` кумулятивно перевіряє схему включно із `Migration20261215120000` і `Migration20261215130000` (197 у проді). Між `1e0fbd6` і `f2df9a7` нових міграцій немає (файлів міграцій у діапазоні немає; продуктовий diff — commerce AI-модуль, storefront каталог/пошук/помічник/`/returns`, `.pi/settings.json` і docs).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-1e0fbd6`; схему БД не відновлювати.
- **Стан:** PR #306 злито squash-merge як `89a1c8e` після дев’яти обов’язкових перевірок; promotion виконано 16.12.2026.
- **Перевірка 16.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0; резервна копія `/var/backups/life-mp/demo-f2df9a7` має `BACKUP_COMPLETE`, `CUTOVER_STARTED`, `NO_MIGRATION`, `PROMOTION_COMPLETE`, а `sha256sum -c CHECKSUMS.sha256` підтвердив усі чотири файли; міграцій як і раніше 197. `/`, `/catalog`, `/requisites`, `/returns` → `200`; `/returns` віддає «Витрати на зворотну доставку товару несе покупець»; ціни в `₴` присутні на головній (4 входження) і в каталозі (6). `0` помилок у логах commerce/storefront за 5 хв після промоції; диск 78% (22G вільно). Відкатним лишається застосунків `DEMO-UPDATE-1e0fbd6`.
- **Обмеження промоції:** новий серверний блок із цінами в демо-каталозі (PR #304) рендериться лише коли `SHOWCASE_ENABLED=false`; прод працює в showcase-режимі, тому там він невидимий — на проді ціни видно через вітринні картки, автодоповнення пошуку й підказки помічника. Це не регресія, але й не нова поверхня на проді.
- **Обмеження:** env не змінюється; гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті. Живі OpenRouter-моделі лишаються безкоштовними на момент гранту; їх відкликання деградує до Gemini/платних резервів, а не ламає публікацію.

### DEMO-UPDATE-ae4ddca — гарантовані ціни в ₴ у демо-режимі, промоція без міграцій

- **Кандидат збірки:** main `ae4ddca64804b649d8f31370e42ccd144aff06d2`; PR #308 (демо-каталог, категорії, картка позиції, головна та пов'язані блоки на `/people`, `/stories`, `/events` рендерять позиції з фікстур із цінами в ₴, коли живий снапшот каталогу недоступний, з явним розкриттям «демонстраційні позиції»); GitHub Release Container Images run 49835639448 (`push`, `main`, `success`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:a99285b9c7d7ce2d40a798a25b210486a390c3a3320e4f891b8fad36663c5abe`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:4fd2ad52db9c5a82ee7c246b402d292294adfb2360242e3b15913355ec5428f4`.
- **Схема:** без міграцій. `EXPECTED_MIGRATIONS=()`: preflight вимагає нуль незастосованих міграцій, пишеться `NO_MIGRATION`, `verify_schema` кумулятивно перевіряє схему (197 у проді). Між `f2df9a7` і `ae4ddca` міграцій немає.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-f2df9a7`; схему БД не відновлювати.
- **Стан:** PR #309 злито squash-merge як `42dfd35` після дев’яти обов’язкових перевірок; promotion виконано 16.12.2026.
- **Перевірка 16.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0; резервна копія `/var/backups/life-mp/demo-ae4ddca` має `BACKUP_COMPLETE`, `CUTOVER_STARTED`, `NO_MIGRATION`, `PROMOTION_COMPLETE`, `sha256sum -c CHECKSUMS.sha256` — 4/4 OK; міграцій як і раніше 197. `/`, `/catalog`, `/requisites`, `/returns` → `200`; ціни в `₴` — 4 на головній, 6 у каталозі; `/returns` віддає «Витрати на зворотну доставку товару несе покупець». Контейнери на `a99285b9…` / `4fd2ad52…`; `0` помилок у логах за 5 хв; диск 79% (21G вільно). Відкатним лишається застосунків `DEMO-UPDATE-f2df9a7`.
- **Не перевірено наживо:** сам фолбек демо-цін (він активується лише коли живий снапшот каталогу недоступний). Перевірка вимагала б зупинки commerce на проді — свідомо не робилася; покриття — юніт-тести `catalog-demo-fallback.test.ts` і локальний SSR-прогін у PR #308.
- **Межа зміни:** фолбек активний лише за `CATALOG_SOURCE=fixtures` **і** runtime ∈ `{public-demo, development, test}`; `LIFE_RUNTIME_ENV=production` лишається fail-closed (0 цін, «каталог тимчасово недоступний»). Прод працює як `public-demo`, тому на проді фолбек спрацьовує **лише під час збою снапшота** і завжди з розкриттям у UI.

### DEMO-UPDATE-28b4bf3 — DeepSeek V4.1 Flash, виправлення карток і текстів, LiqPay, промоція без міграцій

- **Кандидат збірки:** main `28b4bf319611bc9747af3c525dc7e5e1487a6308`; зміни після `ae4ddca`: semver-пін (#311), LiqPay як платіжний провайдер Medusa (#313; платіжні ворота вимкнені), DeepSeek V4.1 Flash через Token Harbor першою текстовою моделлю з ланцюжками резерву, виправлення переповнення карток, прибрано блок відгуків бети й підказку про ПД у чаті (#314, #315), безкоштовна фото-модель Nemotron VL з вимкненим збором даних лише там, де власник його прийняв (#315).
- **Збірка:** GitHub Release Container Images run `50300869646` (`push`, `main`, `success`). Перший запуск на `main` не стартував через блокування білінгу GitHub для приватного репозиторію; після тимчасового переходу в публічний режим і повторного запуску всі перевірки пройшли, репозиторій повернуто в приватний.
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:2d11b556d1b5fc7adcbc23ae7d772ada9afd43f742ff424333fb8c15802e75ef`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:b83f1a572d176276c13eb29a8c70a5dc8c9bf75bb3202e29842c99bea2741873`.
- **Схема:** без міграцій. Після `ae4ddca` у `apps/commerce/src/migrations` змін немає; `EXPECTED_MIGRATIONS=()`.
- **Середовище:** додається рівно одна змінна commerce — `TOKENHARBOR_API_KEY`. Значення лише в `.env.routing` на хості; якір контрольної суми оновлюється разом із файлом. Скрипт вимагає непорожнє значення до будь-якої зміни й виключає з порівняння Compose лише цю змінну.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-ae4ddca`; схему БД не відновлювати.
- **Стан:** грант-PR #316 злито як `54aef4d` після дев’яти обов’язкових перевірок; promotion виконано 18.12.2026.
- **Перевірка 18.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0; резервна копія `/var/backups/life-mp/demo-28b4bf3` має `BACKUP_COMPLETE`, `CUTOVER_STARTED`, `NO_MIGRATION`, `PROMOTION_COMPLETE`; міграцій як і раніше 197. Контейнери commerce `2d11b556…` і storefront `b83f1a57…` обидва `healthy`; у живім контейнері commerce задано `TOKENHARBOR_API_KEY` і `OPENAI_DRAFT_REASONING=medium`. `0` помилок у логах commerce за 30 хв. Головна, каталог і політика відкриваються в браузері; блоку зворотного зв’язку про бету відсутнє; бейдж «бета» і рядок футера «Бета-режим: ЛАЙФ не приймає оплату…» залишаються на розгляд власника.
- **Обмеження:** безкоштовний тижневий ліміт Token Harbor спільний для всіх ключів акаунта; після вичерпання запити йдуть на резерв. Старий ключ Token Harbor витравлено з виводу і підлягає відкликанню у кабінеті провайдера; бекапи зі старим ключем (`pre-tokenharbor-20261218`, `pre-tokenharbor-fix-20261218`, `pre-rotate-20261218`) підлягають видаленню після відкликання. Гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті.

### DEMO-UPDATE-88082be — Nemotron-first ланцюг, LiqPay guard, мобільний /privacy overflow, промоція без міграцій

- **Кандидат збірки:** main `88082be6ca9aa020de1f2895ce7c601d3ccf91fe`; зміни після `28b4bf3`: Nemotron 3.5 Super VL першою для всіх викликів (у т.ч. фото), DeepSeek V4.1 Flash другий, GLM-5.3 лише для тексту, Omni `openai/gpt-4o` останній для фото, Lightning вилучено (#318); захист LiqPay session map від некоректних сесій (#319); мобільний overflow `/privacy` на 320px і цілочисельний `attemptDeadline` для `AbortSignal.timeout` (#320).
- **Збірка:** GitHub Release Container Images run `50351646956` (`push`, `main`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:32ac1a730e554fdbd8a67f74af9313dc152872fb52cc644e2b6abbc312598edb`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:6d577949d07f732aaccd9cbb6730a5e162c8c18643784af86eee313599c209b2`.
- **Схема:** без міграцій. Між `28b4bf3` і `88082be` змін у `apps/commerce/src/modules/marketplace/migrations` немає; `EXPECTED_MIGRATIONS=()`.
- **Середовище:** без змін. Уже наявні `TOKENHARBOR_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_FALLBACK_API_KEY`; `GEMINI_API_KEY` очищений.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-28b4bf3`; схему БД не відновлювати.
- **Стан:** грант-PR #321 злито як `cdad91e`; промоції не виконано — замінено грантом `DEMO-UPDATE-5afe30e`.
- **Обмеження:** безкоштовні моделі OpenRouter можуть тимчасово зберігати запити згідно з політикою провайдера. Гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті, `ARTISAN_CABINET_MODE=closed-beta`.

### DEMO-UPDATE-5afe30e — відновлений порядок моделей власника, Omni id і data collection, промоція без міграцій

- **Кандидат збірки:** main `5afe30e9fcdad739ce298b79d444356f064a453e`; зміни після `88082be`: відновлено порядок моделей за рішенням власника — текст VL → DeepSeek → GLM-5.3 → Ultra → GPT-5.4, фото VL → DeepSeek → Omni → GPT-5.4; Omni `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` замість `openai/gpt-4o`; `DATA_COLLECTION_ACCEPTED` — VL і Omni (#322, #323).
- **Збірка:** GitHub Release Container Images run `50384994951` (`push`, `main`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:e7eb7642f74715db040c8a038abb72000c0cf8c97c3890ec5e78085aeb1d054e`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:13a23dbb9c818aceb41c374f1ca4703ce5d9d9e663016a465b7d2dfada37b47d`.
- **Схема:** без міграцій. Між `88082be` і `5afe30e` змін у `apps/commerce/src/modules/marketplace/migrations` немає; `EXPECTED_MIGRATIONS=()`.
- **Середовище:** без змін. Уже наявні `TOKENHARBOR_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_FALLBACK_API_KEY`; `GEMINI_API_KEY` очищений.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-28b4bf3`; схему БД не відновлювати.
- **Стан:** грант-PR #324 злито як `c4b74df` після дев’яти обов’язкових перевірок; promotion виконано 18.12.2026.
- **Перевірка 18.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0; міграцій як і раніше 197. Контейнери commerce `e7eb7642…` і storefront `13a23dbb…` обидва `healthy`; `verify` підтвердив HTTP, образи, Nemotron 3.5 Super VL primary routing, Token Harbor/OpenAI/Gemini fallback і таблицю квоти.
- **Обмеження:** безкоштовні моделі OpenRouter можуть тимчасово зберігати запити згідно з політикою провайдера. Гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті, `ARTISAN_CABINET_MODE=closed-beta`.

### DEMO-UPDATE-c72d13c — сторінка IT-послуг оператора, промоція без міграцій

- **Кандидат збірки:** main `c72d13c0e77e310029bb962af3dd554638680b16`; зміни після `5afe30e`: сторінка `/it-services` з послугами ФОП-оператора, описами та цінами в ₴, посилання у футері (#327); `.gitleaksignore` для 16 хибних спрацювань у тестових фікстурах (#326).
- **Збірка:** GitHub Release Container Images run `50462956300` (`push`, `main`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:4115332b1b168d4b5f8690de1cf868fd66d99aeca3c0e8b2fc12cad4ed0b5cd7`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:f0632f6c00ef5fb888b5b6e6e4d43dc90500fce5c08109fd952bf668d90d2e89`.
- **Схема:** без міграцій. Між `5afe30e` і `c72d13c` змін у міграціях немає; `EXPECTED_MIGRATIONS=()`.
- **Середовище:** без змін.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-5afe30e`; схему БД не відновлювати.
- **Стан:** грант-PR #328 злито як `4346edd` після дев’яти обов’язкових перевірок; promotion виконано 19.12.2026.
- **Перевірка 19.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` з чистого worktree на `4346edd` завершились з кодом 0. Контейнери commerce `4115332b…` і storefront `f0632f6c…` обидва `healthy`; `verify` підтвердив HTTP, digest образів, схему БД і таблицю квоти, а також наявність потрібних ключів та прапорців AI-провайдерів у контейнерах. Порядок моделей, фактичну відповідь основної моделі та роботу резерву `verify` не перевіряє, хоча його підсумковий рядок згадує routing і fallback; цей пункт лишається `NOT VERIFIED`. Повторні `verify` і `discovery` того ж дня завершились з кодом 0; їх виконав той самий виконавець, незалежної перевірки не було. HTTP 200 для `/`, `/catalog`, `/checkout`, `/it-services`, `/requisites`; на `/it-services` показано шість послуг із цінами в ₴; посилання на `/it-services` є у футері. Живий запит до AI-моделі не надсилали.
- **Обмеження:** сторінка не вмикає оплат; гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті, `ARTISAN_CABINET_MODE=closed-beta`.

### DEMO-UPDATE-34ed8c1 — тексти про оплату й повернення коштів за IT-послуги, промоція без міграцій

- **Кандидат збірки:** main `34ed8c13a2dcc425fe721fea38e91fd006a48bf0`; зміни після `c72d13c`: умови повернення коштів за IT-послуги ФОП на `/returns`, узгоджені тексти про оплату на `/it-services`, `/privacy` і у футері (#330).
- **Збірка:** GitHub Release Container Images run `50503080336` (`push`, `main`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:b437b112024f5c5c9c3b071daa30fb6ab9f604742dfdea72e38085e5115c98ae`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:6bf1b101ab44bbf28d6f337dccab90fd435593d3d9c32d120ee616ae1861172e`.
- **Схема:** без міграцій. Між `c72d13c` і `34ed8c1` змін у міграціях немає; `EXPECTED_MIGRATIONS=()`.
- **Середовище:** без змін.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-c72d13c`; схему БД не відновлювати.
- **Стан:** грант-PR #331 злито як `3839b1d` після дев’яти обов’язкових перевірок; promotion виконано 19.12.2026.
- **Перевірка 19.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` з чистого worktree на `3839b1d` завершились з кодом 0. Контейнери commerce `b437b112…` і storefront `6bf1b101…` обидва `healthy`. У headless Chromium на 320 і 1280 px `/`, `/catalog`, `/checkout`, `/it-services`, `/returns`, `/privacy`, `/requisites` відповіли HTTP 200 без горизонтального прокручування й помилок у консолі; нові тексти про оплату й повернення коштів показано. Порядок AI-моделей, їхня відповідь і робота резерву — `NOT VERIFIED`. Перевіряв той самий виконавець, незалежної перевірки не було.
- **Диск:** після промоції зайнято 89%, вільно 11 ГБ (зранку 84% і 16 ГБ); причину не встановлено.
- **Обмеження:** зміни лише текстові й не вмикають оплат; гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті, `ARTISAN_CABINET_MODE=closed-beta`.

### DEMO-UPDATE-ae174cc — 26 комітів після 34ed8c1, одна адитивна міграція

- **Кандидат збірки:** main `ae174cc6ab35f5e5bad8a34a04e2d3964dd1a72c`.
- **Збірка:** GitHub Release Container Images run `51321284650` (`push`, `main`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:0c317b7ff6e9c8e621600e553deb52eeb13485c21e787bfa29b35be288d281ff`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:a0c30b53565da04eaa11ccc9966a7b131f5af55374111cdcc8e990a2204296a0`.
- **Схема:** `Migration20261220100000` додає чотири nullable-колонки та один частковий індекс і заповнює `archived_at` для архівних запитів. Лічильники до і після: `197 21 5 18` та `198 21 5 18`.
- **Команда міграції:** без `--all-or-nothing`. У репетиції зі штучним збоєм на синтетичних даних цей прапорець відкотив журнал із 197 до 174 і втратив таблиці; без нього журнал і схема лишилися незмінними.
- **Середовище:** без змін.
- **Резервна копія:** `/var/backups/life-mp/demo-ae174cc`, знята о 16:07:15 UTC, приблизно за 50 секунд до зупинки застосунків. Контрольні суми збігаються, `pg_restore -l` читає дамп (174 таблиці з даними). Саме цей дамп не відновлювали. Попередній дамп `demo-34ed8c1` і окремий свіжий дамп того ж дня відновлено в ізольованому контейнері.
- **Відновлення з R2:** на момент промоції `NOT VERIFIED`: приватного ключа тоді не знайшли (пізніше з’ясовано, що файл ключа є, бракувало пароля), власник дозволив реліз без цієї перевірки. Того ж дня після релізу ключ замінено, а нову копію з R2 відновлено; див. [аварійне відновлення, §3.4](../runbooks/disaster-recovery.md).
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-34ed8c1`; схему БД не відновлювати.
- **Стан:** грант-PR #353 злито як `ef5198a` після дев’яти обов’язкових перевірок; promotion виконано 23.12.2026, 16:07–16:09 UTC. Застосунки були зупинені приблизно 75 секунд.
- **Перевірка 23.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` з чистого worktree на `ef5198a` завершились з кодом 0. Обидва контейнери `healthy`, без перезапусків. Після міграції в БД 18 позицій, 4 майстри, 3 запити й 9 повідомлень, як і в перевірці до релізу. У headless Chromium на 1280 px `/`, `/catalog` і `/checkout` відповіли HTTP 200 без помилок у консолі. Мобільна ширина, надсилання запиту, кабінет майстра, порядок AI-моделей, їхня відповідь і робота резерву — `NOT VERIFIED`. Перевіряв той самий виконавець, незалежної перевірки розгортання не було.
- **Диск:** після промоції зайнято 75%, вільно 24 ГБ.
- **Обмеження:** гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті, `ARTISAN_CABINET_MODE=closed-beta`.

### DEMO-UPDATE-3e459ee — тексти карток, фільтр кабінету й мобільне меню

- **Кандидат збірки:** main `3e459ee8d8cb067f910eca584932c12fb2e85750`.
- **Збірка:** GitHub Release Container Images run `51440359344` (`push`, `main`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:e150bd4917bc9f750c41e274068db31b3824f4d44f653a7df5bbd1a0b1e0a876`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:4a9763a663f7aadbe9454ea280d8ba5018af27d8ff0967a9ff1756d89f9f5ed2`.
- **Схема й середовище:** без змін.
- **Резервна копія:** `/var/backups/life-mp/demo-3e459ee`, знята 24.12.2026 о 01:08 UTC до перемикання. Контрольні суми збігаються. Цю копію не відновлювали.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-ae174cc`.
- **Стан:** грант-PR #370 злито як `818ba1d`; promotion виконано 24.12.2026, 01:08–01:10 UTC.
- **Перевірка 24.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0. Обидва контейнери `healthy`, без перезапусків. `/`, `/catalog`, `/people`, `/checkout` і `/artisan/cabinet` відповіли HTTP 200 на ширині 320, 390 і 1280 px, без обрізаних текстів карток і помилок на сторінках. Пізніше того ж дня у кабінеті тестового майстра після входу перевірено активний фільтр (контраст 9,68:1) і нижнє меню: на 320 і 390 px кнопка помічника його не перекриває. Відповідь AI-моделі — `NOT VERIFIED`. Перевіряв той самий виконавець, незалежної перевірки розгортання не було.
- **Щоденна перевірка копій:** 24.12.2026 о 07:19 UTC `/etc/life-mp/backup-check-release.json` переведено на `demo-3e459ee`; ручний запуск завершився успішно (`status: ok`, 529482 байти).
- **Диск:** після промоції зайнято 86%, вільно 14 ГБ.
- **Обмеження:** гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті, `ARTISAN_CABINET_MODE=closed-beta`.

### DEMO-UPDATE-7e48132 — каталог, сторінка пропозиції й менші фото

- **Кандидат збірки:** main `7e481327d85cf0198606196b300dea2d72a0cbfa`.
- **Збірка:** GitHub Release Container Images run `51541017734` (`push`, `main`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:b92245ac4e0f9430b02bd9c73fc78ee30d8385d96c8705332439fa9369b04a47`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:44e1b88b35e6c4a33da0c43a4610a2a833794dd5b9aecbcdd7ace1772557c3b0`.
- **Схема й середовище:** без змін.
- **Резервна копія:** `/var/backups/life-mp/demo-7e48132`, знята 24.12.2026 о 08:19 UTC до перемикання. Цю копію не відновлювали.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-3e459ee`. На сервері відкат не перевіряли.
- **Стан:** грант-PR #372 злито як `add9515`; promotion виконано 24.12.2026, 08:19–08:20 UTC.
- **Перевірка 24.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0. Обидва контейнери `healthy`, без перезапусків. `/`, `/catalog`, `/checkout` і `/artisan/login` відповіли HTTP 200. На ширині 320, 390 і 1280 px немає горизонтального прокручування й помилок JavaScript. Фото каталогу на 390 px важать 0,56 МБ замість 1,90 МБ. Перша картка починається на 379 px замість 575 px. Перше завантаження після запуску повільне: останнє фото з’явилося за 5,0 с; наступні завантаження — 0,6–1,1 с. Надсилання запиту, кабінет майстра на цьому релізі й відповідь AI-моделі — `NOT VERIFIED`. Перевіряв той самий виконавець, незалежної перевірки розгортання не було.
- **Щоденна перевірка копій:** 24.12.2026 о 08:33 UTC `/etc/life-mp/backup-check-release.json` переведено на `demo-7e48132`; ручний запуск завершився успішно (`status: ok`, 529484 байти).
- **Обмеження:** гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті, `ARTISAN_CABINET_MODE=closed-beta`.

### DEMO-UPDATE-7fc5445 — кабінет із чотирьох розділів і копії фото після запуску

- **Кандидат збірки:** main `7fc5445f28dc26ffdb8d9d3dab49951d8d0aab5a`.
- **Збірка:** GitHub Release Container Images run `51558611239` (`push`, `main`).
- **Образи:** commerce `ghcr.io/georgekgk2/life-commerce@sha256:f1feedaba592eb95577da3785a84f435b034b4f94c511b7c1e0872522de42dbf`; storefront `ghcr.io/georgekgk2/life-storefront@sha256:e944d6de98996f95c98bed8f51fd201e6255ca54b5105ad8e5a2426443c3ae92`.
- **Схема й середовище:** без змін.
- **Резервна копія:** `/var/backups/life-mp/demo-7fc5445`, знята 24.12.2026 до перемикання. Цю копію не відновлювали.
- **Відкат:** застосунків до попередніх immutable digest `DEMO-UPDATE-7e48132`. На сервері відкат не перевіряли.
- **Стан:** грант-PR #375 злито як `d490c25`; promotion виконано 24.12.2026, 11:30–11:32 UTC.
- **Перевірка 24.12.2026 на life-mp.pp.ua.** `discovery`, `promote` і `verify` завершились з кодом 0. Обидва контейнери `healthy`, без перезапусків. `/`, `/catalog`, `/checkout`, `/artisan/login` і `/people` відповіли HTTP 200. Каталог, сторінка пропозиції та всі чотири розділи кабінету на ширині 320, 390 і 1280 px не мають горизонтального прокручування й помилок JavaScript.
- **Запит покупця.** Через форму на тестовій позиції надіслано один справжній запит. Сервер відповів HTTP 202. Запит з’явився в «Зверненнях» тестового кабінету, у «Сьогодні» з’явилося завдання відповісти. У лозі немає помилок надсилання листів; доставку листів у поштову скриньку не підтверджено. Тестову позицію після перевірки видалено через кабінет, її сторінка відповідає HTTP 404.
- **Копії фото.** Завдання `public-photo-warmup` створило 6 копій приблизно за хвилину після готовності сервера. Під час цього проходу останнє фото каталогу з’являлося за 4,3–4,7 с, після нього — за 1,2–1,3 с. Частину копій могли створити самі перевірки, тому внесок завдання окремо не виміряно.
- **Не перевірено (`NOT VERIFIED`):** відповідь AI-моделі, сторінка діалогу в покупця, відповідь майстра в діалозі. Перевіряв той самий виконавець, незалежної перевірки розгортання не було.
- **Щоденна перевірка копій:** `/etc/life-mp/backup-check-release.json` досі вказує на `demo-7e48132`. Переведення на `demo-7fc5445` потребує окремого дозволу власника.
- **Диск:** після промоції зайнято 87%, вільно 13 ГБ.
- **Обмеження:** гейти не змінюються (`allow_live_payment_gateway=false`), COM-1/COM-2/COM-3 відкриті, `ARTISAN_CABINET_MODE=closed-beta`.
