# Інструкція аварійного відновлення та резервного копіювання бази даних (Disaster Recovery Runbook)

- **Дата розробки:** 2026-09-11
- **Власник інструкції:** технічний власник Life-MP + інфраструктурний власник
- **Статус:** `РОБОЧИЙ ПОСІБНИК / СИНТЕТИЧНО ВЕРИФІКОВАНО`
- **Нормативна база:** [ADR 0003](../adr/0003-release-and-recovery.md) (Релізи та відновлення), [ADR 0004](../adr/0004-production-isolation.md) (Ізоляція від Jorvis), [ADR 0013](../adr/0013-immutable-container-pipeline-and-promotion.md) (Незмінний конвеєр).

---

## 1. Межі та базові інваріанти (Scope & Invariants)

1. **Розмежування релізу та аварії (ADR 0003):**
   - **Штатний релізний відкат (Release Rollback):** це повторне розгортання попереднього відомо справного контейнера за незмінним sha256-дайджестом (`docker compose up -d --no-build`). Він **не відновлює** базу даних і не перезаписує дані покупців.
   - **Аварійне відновлення бази (Disaster Recovery):** це надзвичайна процедура, яка застосовується **виключно у разі доведеного фізичного пошкодження або втрати даних** PostgreSQL.
   - Заборонено автоматичне відновлення бази даних у CI/CD або як частина рутинного релізу.
2. **Конфіденційність та ізоляція (ADR 0004):**
   - Заборонено копіювати бойові дампи бази даних на локальні робочі станції розробників, у репозиторій Git або передавати їх у чати AI-асистентів.
   - Усі локальні тести та навчання (drills) проводяться виключно на синтетичних фікстурах (`ALLOW_SYNTHETIC_ORDERS="true"`).
3. **Права доступу на сервері (Security Baseline):**
   - Каталоги резервних копій: режим `0700` (`drwx------`), власник `medgemma-user`.
   - Файли дампів та контрольних сум: режим `0600` (`-rw-------`), читання та запис лише для власника.

---

## 2. Цільові показники надійності (RPO та RTO)

> **Статус показників:** Зазначені нижче RPO та RTO є **цільовими проєктними орієнтирами (Provisional Target Objectives)**, а не емпірично доведеними або сертифікованими характеристиками SLA. Вони підлягають регулярному вимірюванню під час навчальних відновлень.

| Показник                           | Цільовий орієнтир                                                                      | Визначення та контекст                                                                                                                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **RPO (Recovery Point Objective)** | **<= 24 годин** (плановий щоденний бекап) / **до точки знімка** (pre-release snapshot) | Максимально допустима втрата даних: у разі аварії дані повертаються до точки останнього валідного знімка. Перед релізом створюється snapshot, але це не гарантує нульової втрати транзакцій між релізом і моментом збою. |
| **RTO (Recovery Time Objective)**  | **<= 15 хвилин**                                                                       | Цільовий час від моменту оголошення інциденту до відновлення працездатності сервісу.                                                                                                                                     |

---

## 3. Регламент створення та ротації резервних копій

### 3.1. Створення знімка бази (Backup Procedure)

Перед будь-яким втручанням або щоденно за розкладом cron виконується процедура:

```bash
bash -Eeuo pipefail <<'BASH'
umask 077

# mkdir without -p fails on an existing backup ID instead of overwriting it.
BACKUP_ID="rel-$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_DIR="/var/backups/life-mp/${BACKUP_ID}"
mkdir -m 700 -- "${BACKUP_DIR}"

DUMP_TMP="$(mktemp "${BACKUP_DIR}/.database.dump.XXXXXX")"
CHECKSUM_TMP="$(mktemp "${BACKUP_DIR}/.CHECKSUMS.XXXXXX")"
trap 'rm -f -- "${DUMP_TMP}" "${CHECKSUM_TMP}"' EXIT

# A failed dump or archive-list check aborts before publishing completion markers.
docker exec life-mp-postgres pg_dump -U life_prod -Fc life_production > "${DUMP_TMP}"
test -s "${DUMP_TMP}"
docker exec -i life-mp-postgres pg_restore -l < "${DUMP_TMP}" > /dev/null
mv -- "${DUMP_TMP}" "${BACKUP_DIR}/database.dump"
(cd "${BACKUP_DIR}" && sha256sum database.dump) > "${CHECKSUM_TMP}"
mv -- "${CHECKSUM_TMP}" "${BACKUP_DIR}/CHECKSUMS.sha256"

# Markers are published only after dump and checksum creation succeeded.
touch "${BACKUP_DIR}/BACKUP_COMPLETE" "${BACKUP_DIR}/BACKUP_COMPLETE_WITH_DB"
BASH
```

### 3.2. Критерії придатності резервної копії (Acceptance Criteria)

Резервна копія вважається валідною лише за одночасного виконання таких умов:

1. Файл `database.dump` існує, має розмір > 0 байт і успішно проходить перевірку заголовка `pg_restore -l`;
2. Контрольна сума `sha256sum -c CHECKSUMS.sha256` повертає статус `OK`;
3. Наявні файли-маркери `BACKUP_COMPLETE` та `BACKUP_COMPLETE_WITH_DB`;
4. Права доступу суворо відповідають `0700` (каталог) та `0600` (файли).

### 3.3. Політика ротації локальних копій (Retention Policy)

На хості зберігаються:

- Усі пре-релізні знімки (`demo-*`, `pre-*`). Автоматично їх не видаляє жоден скрипт. Зайві знімки прибирають вручну за рішенням власника й залишають щонайменше **5 останніх релізів**;
- Щоденні автоматичні бекапи за останні **7 днів**. `backup.sh` видаляє старіші лише після того, як нову копію завантажено в R2 і звірено її контрольну суму.

### 3.4. Фактичний щоденний бекап (з 2026-12-11)

- **Запуск:** cron користувача `medgemma-user`, щодня о `02:30 UTC`, скрипт `~/life-mp-backup/backup.sh` (поза репозиторієм).
- **Що робить:** `pg_dump` → шифрування відкритим ключем GPG → R2 `life-mp-media/db-backups/life-mp-YYYY-MM-DD.dump.gpg` зі звіркою контрольної суми. Останні 7 днів також лежать у `/var/backups/life-mp/daily`; у R2 скрипт видаляє копії, старші за 35 днів (перегляд усього списку об'єктів, тож пропущені дні cron не лишають копій назавжди).
- **Щотижневе прибирання.** `infra/scripts/housekeeping.sh` записує заповнення диска та перелік старих образів у журнал. Він зберігає поточний реліз, попередній реліз і два найновіші каталоги. Шлях до попереднього релізу задає `PREVIOUS_RELEASE`. За замовчуванням скрипт читає назву каталогу з `/opt/life-mp/PREVIOUS_RELEASE`. Якщо шлях не вдалося перевірити, скрипт зупиняється. Інші каталоги релізів віком понад 30 днів можна перемістити до Кошика на тій самій файловій системі. Після переміщення скрипт звіряє inode та вихідний шлях у файлі `.trashinfo`. Якщо перевірка не пройшла, зупиніть наступні запуски й перевірте обидва шляхи вручну.
- **Архівування образів.** На Mac запустіть `python3 -IB infra/scripts/archive-life-images.py --volume-uuid <UUID>`. Скрипт зберігає архіви в `/Volumes/Crucial X9 Pro/Backups/life-mp`. Він пропускає образи всіх контейнерів і два найновіші невикористані образи кожного репозиторію. Прапорець `--rotate` дозволяє видалити з сервера тільки перевірені архівовані образи. Якщо диск недоступний або перевірка не пройшла, ротація зупиняється. Автоматичний запуск через LaunchAgent підготовлено, але станом на 2026-12-24 не встановлено: рішення власника. Для відновлення звірте SHA-256 архіву з метаданими, передайте архів на сервер, виконайте `docker image load -i <архів>` і звірте digest образу. Дампи бази даних залишаються поза цим процесом.
- **Ротація:** `housekeeping.sh` не видаляє каталоги `demo-*`, `*.preflight.*`, `pre-*`, credential anchors або дампи. Їх збереження не залежить від віку чи рангу.
- **Каталоги `demo-<sha>.preflight.*`** не є тимчасовими: `promote-public-demo.sh` навмисно зберігає в них candidate YAML і санітизовані докази порівняння (`SHA256SUMS`). Видаляйте їх лише разом із відповідним `demo-<sha>`. Для відкату вони не потрібні: rollback використовує `$STATE/compose.before.yml`, `runtime.before.txt`, `CHECKSUMS.sha256`, `environment.sha256` і локальні образи попереднього релізу.
- **`demo-3d12005.lock`** — активний глобальний lock раннера (усі версії серіалізуються через цей шлях). Не видаляти.
- **Якорі цілісності credential-файлів:** перенесено з ротованих каталогів до `/var/backups/life-mp/credential-anchors/` (`openai-env.sha256`, `routing-env.sha256`, `cloudflare-env.sha256`), який поза ротацією `housekeeping.sh` і ніколи не має видалятися — ні вручну, ні скриптом; `promote-public-demo.sh` читає якорі саме звідти. Каталоги `demo-9e484fc/`, `demo-3d12005/` і `demo-cloudflare/` виключено з ротації безстроково: `housekeeping.sh` ніколи їх не видаляє незалежно від віку. Вони не належать до двох найновіших кандидатів на відкат.
- **Ручне прибирання 2026-12-14** (після промоції `DEMO-UPDATE-6ae4c9c`):
  - видалено 8 невикористовуваних образів Life-MP; лишено активні `6ae4c9c` (`f38a463b…`, `f75a88af…`) і відкатні `46cfe19` (`83175a2a…`, `763e0947…`);
  - видалено пре-релізні каталоги та їхні lock-файли старші за 5 останніх релізів; лишено `demo-6ae4c9c`, `demo-46cfe19`, `demo-1b90975`, `demo-88a8026`, `demo-3355e20`, а також `daily`, `demo-cloudflare`, `rotation-20261213-2135`;
  - видалено найстаріший реліз `/opt/life-mp/releases/rel-20260909T131027Z-386690e` (лишено поточний `57d00ac` і `PREVIOUS_RELEASE` `a918a05`);
  - помилково видалено також `*.preflight.*` п'яти збережених релізів, тобто їхні архівні докази порівняння втрачено безповоротно. Результати цих промоцій лишаються зафіксовані в `production-readiness-gate.md`. Після прибирання перевірено `CHECKSUMS_OK`, `ENV_OK` і наявність обох образів `runtime.before.txt`, але **не** `verify_credentials`. Висновок «передумови відкату цілі» був хибним — див. наступний пункт;
  - **помилково видалено також `demo-9e484fc` і `demo-3d12005`.** Це не звичайні пре-релізні копії: `promote-public-demo.sh` (рядки 11–12, `PREVIOUS_STATE`, `ROUTING_STATE`) зберігає в них якорі цілісності `openai-env.sha256` і `routing-env.sha256`, а `verify_credentials` перевіряє їх у `discovery`, `promote`, `verify` і `rollback`. До відновлення всі чотири операції, включно з відкатом, не працювали; застосунки при цьому працювали без змін. `discovery` для `DEMO-UPDATE-7d7535e` завершився з кодом 1 саме через це;
  - **відновлення (рішення власника 14.12.2026):** незалежних копій хешів немає ні на хості, ні в репозиторії. Якорі відтворено в тих самих шляхах (каталоги `700`, файли `600`) з поточних хешів `.env.openai` (`69f63c74…`) і `.env.routing` (`e12ca908…`). Підстава: обидва файли востаннє змінено 12.12.2026 (18:59 і 21:37 UTC), а `verify` для `DEMO-UPDATE-6ae4c9c` 14.12.2026 о ~17:24 UTC з оригінальними якорями пройшов. Це сильний, але не абсолютний доказ: mtime можна підробити. Після відновлення `discovery`, `promote` і `verify` для `DEMO-UPDATE-7d7535e` завершились з кодом 0;
  - диск: 74 → 68 ГБ використано (вільно 22 → 27 ГБ). Образи, volumes і build cache Jorvis не змінювались.
- **Збій:** лист на `STAFF_NOTIFY_EMAIL`.
- **Ключ розшифрування:** лише у власника, на сервері його немає. Чинний із 2026-12-23: primary `5F305083A2BFA4EBFCF42297C4C83E78CF37402E`, підключ шифрування `9BB15C8B22F766524C332A528BE06B0B40373D9C`. `backup.sh` шифрує саме для цього підключа за повним fingerprint.
- **Заміна ключа 2026-12-23:** приватний підключ `E4A0D117C18990FC` не знайдено ні на сервері, ні в стандартному сховищі GPG робочої машини. Створено нову пару, а 12 старих копій у R2 (11–22.12.2026) видалено після перевірки нової. **Виправлення 2026-12-24:** файл старого ключа не втрачено, він у власника. Бракувало лише пароля до нього. Рішення про видалення власник ухвалив без цієї інформації. Старі щоденні копії на сервері за дати до 22.12 включно можна відкрити лише старим ключем; `backup.sh` видаляє їх через 7 днів. Новий ключ їх не відкриває. Попередній скрипт: `~/life-mp-backup/backup.sh.pre-20261223`.
- **Відновлення з R2 2026-12-23 новим ключем:** `life-mp-2026-12-23.dump.gpg` (sha256 `a2c558da…870dc`, 111417 байт) завантажено з R2 і відновлено в контейнері `--network none`. Кількість рядків збіглася з бойовою базою в усіх 174 таблицях; вміст рядків не порівнювали.
- **Як перевіряти без передачі дампа чи приватного ключа:** із сервера взяти лише перший пакет файлу (96 байтів, зашифрований сеансовий ключ), розшифрувати його там, де є приватний ключ (`gpg --show-session-key`), і передати сеансовий ключ на сервер через stdin для `gpg --override-session-key-fd`. Він відкриває лише цю одну копію. `gpg` друкує його в stderr, тож stderr треба приховати.
- **Перевірка:** 2026-12-11 копію з R2 повністю відновлено в ізольованому контейнері (167 таблиць, `catalog_listing` збігається з бойовою).
- **DR-прогон 2026-12-15:** шлях R2 перевірено незалежно — об’єкт `db-backups/life-mp-2026-12-15.dump.gpg` завантажено з R2, його sha256 (`8ebced57…4388e`, 103824 байт) збігся і з локальною копією в `/var/backups/life-mp/daily`, і з записом `OK` у `backup.log`; пакет адресовано підключу шифрування `E4A0D117C18990FC` публічного ключа `backup@life-mp.invalid`. Повторне розшифрування+відновлення в цьому прогоні **не** виконувалося: секретного ключа немає ні на хості (лише публічний ключ у `~/life-mp-backup/gnupg`, каталог `private-keys-v1.d` порожній), ні в дефолтному кейрінгу робочої машини власника — це свідомий дизайн («ключ лише у власника»). Повне decrypt+restore востаннє доведено 2026-12-11 (вище). Щоб повторити прогін: власник розшифровує копію там, де живе приватний ключ, кладе дамп на хост у `/tmp/drill-restore.dump` (600), далі — ізольований контейнер `--network none`, `pg_restore --exit-on-error`, звірка лічильників, `shred` дампу й видалення контейнера. Копії в R2 після цього прогону не змінювалися.
- **Ізольоване відновлення pre-release дампа 2026-12-15 (репетиція DR + перевірка готовності відкату):** дамп `demo-629a703/database.dump` (521489 байт, sha256 `f222a3a7…ae572`, `pg_restore -l` OK, 1160 TOC) відновлено в одноразовому контейнері `--network none` (образ `postgres:16-alpine`, той самий digest, що в проді). **Важливо:** перша спроба `pg_restore --exit-on-error` у свіжу базу впала на `role "life_prod" does not exist` (дамп містить `ALTER … OWNER TO life_prod`); повторне відновлення після `CREATE ROLE life_prod LOGIN;` усередині drill-бази завершилося exit 0. У головному шляху відновлення (крок 3–4 нижче, усередині наявного `life-mp-postgres`) роль уже існує; для ізольованого drill-контейнера створення ролі — обов'язковий попередній крок (або `--no-owner`). Звірка drill проти бойової бази (лише SELECT): міграції 196=196, `Migration20261215120000` є в обох, `catalog_listing` approved=10/archived=6 в обох, `customer`/`listing_inquiry`/`listing_review` = 0/0/0, колонка `listing_inquiry.customer_id` є, публічних таблиць 174=174 — розбіжностей немає. Drill-контейнер видалено (`docker ps -a` порожньо), прод не змінювався. Готовність відкату до пари `794f182` перевірено паперово: обидва образи присутні локально на хості, `compose.before.yml` посилається саме на них, `sha256sum -c CHECKSUMS.sha256` та `environment.sha256` — OK, якорі в `credential-anchors/` і `demo-3d12005.lock` на місці; сам `promote-public-demo.sh rollback` не запускався (повна перевірка `validate_host`/контеншну lock не виконувалася).
- **Відоме обмеження:** використано спільний бакет і ключ застосунку, тож вимоги пп. 2–3 розділу 4 ще не виконано. Фото та `.env.production` у цей бекап не входять.

### 3.5. Окрема перевірка наявних копій (тільки читання)

Скрипт `infra/scripts/verify-backups.py` запускається окремо від процедури відновлення. Він нічого не змінює: не завантажує об'єкти, не розшифровує щоденну копію та не виконує restore.

Для локального pre-release знімка передайте точний каталог `demo-<sha>` (7 малих hex-символів) у режим `release`:

```bash
python3 -B infra/scripts/verify-backups.py release '/var/backups/life-mp/demo-<sha>'
```

Скрипт перевіряє каталог і потрібні файли без symlink, права `0700` для каталогу та `0600` для файлів, маркери `BACKUP_COMPLETE` і `PROMOTION_COMPLETE`, непорожній `database.dump`, а також єдиний запис SHA-256 для `database.dump` у `CHECKSUMS.sha256`. Дозволені додаткові імена в manifest відповідають метаданим промоції; їхній вміст скрипт не читає. Для структурної перевірки архіву він запускає локальний `pg_restore -l`, передаючи dump через stdin. На операторському хості має бути встановлений сумісний `pg_restore` (для production — PostgreSQL 16).

Цей результат підтверджує наявність і цілісність зазначених артефактів та маркер успішної промоції за правилами `promote-public-demo.sh`. Він **не** є повною перевіркою критеріїв §3.2: зокрема, промоційний сценарій використовує `BACKUP_COMPLETE` і `PROMOTION_COMPLETE`, тоді як §3.2 окремо називає `BACKUP_COMPLETE_WITH_DB`. `pg_restore -l` лише читає список архіву: це не доводить, що всі дані наявні або повні, і не є доказом restore чи готовності бойового сервісу.

Для щоденного шифрованого бекапу передайте локальний каталог `/var/backups/life-mp/daily` у режим `daily`. Перевіряється файл за UTC-розкладом: сьогоднішній `life-mp-YYYY-MM-DD.dump.gpg`, якщо час уже `02:30 UTC` або пізніше; інакше — файл за попередню UTC-дату. Передайте байти **того самого об'єкта** з незалежного, дозволеного read-only каналу R2 у stdin команди; потік має йти через `pipefail`, щоб помилка отримання об'єкта не маскувалася успішним завершенням перевірки. Сам verifier мережу не відкриває і нових доступів не потребує.

```bash
set -o pipefail
cat -- "$R2_CIPHERTEXT_FILE" | python3 -B infra/scripts/verify-backups.py daily /var/backups/life-mp/daily --r2-stdin
```

`R2_CIPHERTEXT_FILE` має вказувати на байти об'єкта, отримані оператором через наявний авторизований read-only канал; не використовуйте цю змінну для секретів. `pipefail` потрібен у Bash-сеансі, щоб помилка `cat` також дала ненульовий код завершення.

Локальна перевірка звіряє права каталогу й файла (`0700`/`0600`), тип файла, непорожність, SHA-256 і розмір із незалежним потоком stdin. Вона **не** встановлює, що завантажено очікувану дату чи що cron/R2 статус успішний: окремо звірте UTC-дату, очікувану назву об'єкта й статус у наявному журналі/моніторингу оператора. Не вводьте ключі й не передавайте їх verifier-у.

Короткий JSON-звіт містить `mode`, `status`, перелік `checks` і фіксовану санітизовану `reason` при помилці. Успішний звіт також містить `size_bytes`, а для щоденної копії — `backup_date_utc`. Код завершення: `0` — перевірки пройшли, `1` — копія не пройшла перевірку (зокрема, `pg_restore` відхилив архів або вичерпав час), `2` — помилка аргументів чи операційна помилка (наприклад, `pg_restore` відсутній). Локальні тести verifier-а запускаються так:

```bash
python3 -B infra/scripts/tests/verify-backups.test.py
```

Тести охоплюють синтетичні дані; вони не доводять відновлення будь-якої бойової копії.

### 3.6. Віддалена перевірка резервних копій

`infra/scripts/backup-check-client.py` перевіряє одну релізну копію та щоденний об'єкт R2 у режимі читання. Політика має стан `inactive_pending_route`: коміт не активує доступ і не створює вузол, SSH-акаунт чи облікові дані. Для запуску потрібні окреме схвалення власника та попередньо підготовлені операторські файли. Детальний план підготовки, активації та зупинення наведено в [runbook одноразового SSH-маршруту](backup-session-broker.md).

Перед запуском звірте `client_sha256`, `remote_script.sha256`, `verifier.sha256`, `scope_sha256` і `deployment_policy_sha256` з `infra/backup-check-policy.json` та вбудованими значеннями клієнта. `scope_sha256` має відповідати окремо схваленому обсягу перевірки. Перевірка політики без мережі: `python3 -I -B infra/scripts/backup-check-client.py --check-policy`. Після окремого схвалення власника дозволена лише команда клієнта `python3 -I -B infra/scripts/backup-check-client.py`.

На Linux клієнтські файли розміщують у `/etc/life-mp/` та `/var/lib/life-mp/`. На macOS оператор має використовувати фізичні Darwin-шляхи `/private/etc/life-mp/` та `/private/var/lib/life-mp/`; це локальні шляхи клієнта й вони не змінюють серверні Linux-шляхи. Поле `schema` має значення `life-mp.backup-check-operator-approval/v1`. Схвалення клієнта має рівно поля `schema`, `grant_id`, `client_sha256`, `remote_sha256`, `verifier_sha256`, `scope_sha256`, `activated_at_unix`; воно та `known_hosts` належать root і не мають бітів запису. Приватний SSH-ключ належить оператору, не root, має режим `0600`; каталог квитанцій належить оператору й має режим `0700`.

На віддаленому Linux-вузлі SSH акаунт має лише `ForceCommand /usr/bin/python3 -I -B /usr/local/lib/life-mp/backup-check-broker.py`, без інтерактивної оболонки, довільних команд чи переадресації. `life-mp-backup-check-v1` — точне значення `SSH_ORIGINAL_COMMAND`, яке broker приймає. Broker звіряє окремий root-керований файл `/etc/life-mp/backup-check-session.json` із рівно п'ятьма полями `grant_id`, `activated_at_unix`, `remote_sha256`, `broker_sha256`, `scope_sha256`, після чого споживає стан у `/var/lib/life-mp/backup-check/`. Наявний helper і verifier мають бути в `/usr/local/lib/life-mp/`; запуск Python ізольований через `/usr/bin/python3 -I -B`.

Окремий FIFO `/run/life-mp/backup-check-remote.grant` належить root і має режим `0640`. Інфраструктурний оператор пише один рядок `LIFE-MP-BACKUP-RO-20261220-01 <activated_at_unix> <remote_sha256>\n`, поки єдиний клієнтський запуск уже йде: helper відкриває FIFO для читання лише після проходження broker-а й чекає кілька секунд. Не записуйте дозвіл заздалегідь і не повторюйте спробу після помилки.

Ізольований наявний доступ лише для читання надає ті самі резервні копії їхньому власнику; збережіть каталог копій і файли з режимами `0700`/`0600`. AWS CLI використовує профіль `life-mp-backup-readonly` і читає лише `s3://life-mp-media/db-backups/life-mp-YYYY-MM-DD.dump.gpg`. `/etc/life-mp/backup-check-endpoint.json` містить лише `{"endpoint_url":"https://<32-символьний-id>.r2.cloudflarestorage.com"}`. На віддаленому вузлі потрібен сумісний `pg_restore`. Перевірка `pg_restore -l` не розшифровує та не відновлює копію і не доводить повноту даних. Коміт не доводить встановлення чи активацію на вузлі.

---

## 4. Вимоги до віддаленого сховища (Offsite Storage Requirements)

Для захисту від повної втрати сервера (катастрофа ЦОД або видалення VM):

1. **Шифрування до відправки (Client-Side Encryption):**
   Дамп бази шифрується на хості асиметричним ключем (наприклад, за допомогою `age` або `gpg --encrypt`) перед завантаженням у мережу. Відкритий ключ для шифрування зберігається на хості, приватний ключ для розшифрування — суворо офлайн у сховищі ключів власника.
2. **Ізольований бакет (Dedicated Object Storage):**
   Використовується виділений бакет (GCS / Cloudflare R2 / AWS S3) з увімкненим версіонуванням та політикою захисту від перезапису (Object Lock / WORM).
3. **Принцип мінімальних привілеїв (Least Privilege):**
   Сервісний обліковий запис на хості має виключно права `ObjectCreator` (запис). Він фізично не має прав на читання списку інших копій, їх видалення чи зміну налаштувань бакета.

---

## 5. Покроковий протокол аварійного відновлення (Recovery Protocol)

У разі підтвердженого пошкодження бази даних оператор виконує такі кроки:

### Крок 1: Ізоляція трафіку (Введення режиму обслуговування)

Зупиніть storefront, commerce та будь-які інші відомі клієнти PostgreSQL. Якщо воркери або jobs не керуються цим Compose-проєктом, зупиніть їх окремо й зафіксуйте команду безпечного повторного запуску. PostgreSQL залиште запущеним для backup і restore.

```bash
cd /opt/life-mp/current/deploy
docker compose -p life-mp -f docker-compose.prod.yml --env-file .env.production stop storefront commerce
```

### Крок 2: Вибір і перевірка цілісності резервної копії

У тому самому Bash-сеансі задайте точний каталог backup та унікальний ідентифікатор відновлення. Збережіть `RUN_ID`; після розриву сеансу задайте той самий ідентифікатор вручну з журналу інциденту, не генеруйте новий для rollback.

```bash
TARGET_BACKUP="/var/backups/life-mp/<BACKUP_ID>"
RUN_ID="$(date -u +%Y%m%d_%H%M%S)_$$"
RESTORE_DB="life_restore_candidate_${RUN_ID}"
PREV_NAME="life_production_pre_restore_${RUN_ID}"
FAILED_RESTORE_NAME="life_failed_restore_${RUN_ID}"
export TARGET_BACKUP RUN_ID RESTORE_DB PREV_NAME FAILED_RESTORE_NAME
```

```bash
bash -Eeuo pipefail <<'BASH'
: "${TARGET_BACKUP:?Set TARGET_BACKUP to the exact backup directory}"
test -s "${TARGET_BACKUP}/database.dump"
test -f "${TARGET_BACKUP}/BACKUP_COMPLETE"
test -f "${TARGET_BACKUP}/BACKUP_COMPLETE_WITH_DB"
(cd "${TARGET_BACKUP}" && sha256sum -c CHECKSUMS.sha256)
docker exec -i life-mp-postgres pg_restore -l < "${TARGET_BACKUP}/database.dump" > /dev/null
BASH
```

Якщо будь-яка команда завершується помилкою, не продовжуйте з цього backup. Виберіть інший валідний знімок і зафіксуйте причину відхилення.

### Крок 3: Страхувальний знімок поточного стану (Pre-Restore Snapshot)

Навіть пошкоджений стан бази бекапиться для можливого криміналістичного аудиту:

```bash
bash -Eeuo pipefail <<'BASH'
: "${RUN_ID:?Run the recovery setup in Step 2 first}"
EMERGENCY_DIR="/var/backups/life-mp/emergency-pre-restore-${RUN_ID}"
mkdir -m 700 -- "${EMERGENCY_DIR}"
DUMP_TMP="$(mktemp "${EMERGENCY_DIR}/.corrupted_state.dump.XXXXXX")"
trap 'rm -f -- "${DUMP_TMP}"' EXIT

docker exec life-mp-postgres pg_dump -U life_prod -Fc life_production > "${DUMP_TMP}"
test -s "${DUMP_TMP}"
docker exec -i life-mp-postgres pg_restore -l < "${DUMP_TMP}" > /dev/null
mv -- "${DUMP_TMP}" "${EMERGENCY_DIR}/corrupted_state.dump"
echo "Pre-restore snapshot verified at ${EMERGENCY_DIR}/corrupted_state.dump"
BASH
```

### Крок 4: Відновлення в ізольовану тимчасову базу (Safe Staging Database)

Використовуйте унікальну назву `RESTORE_DB`, задану в Кроці 2. Не видаляйте попередню базу-кандидат автоматично: невідомий або зайнятий кандидат потрібно дослідити окремо; не застосовуйте `DROP DATABASE ... WITH (FORCE)` як стандартний крок відновлення.

```bash
bash -Eeuo pipefail <<'BASH'
: "${RESTORE_DB:?Run the recovery setup in Step 2 first}"
[[ "${RESTORE_DB}" =~ ^life_restore_candidate_[a-z0-9_]+$ ]]

# A collision fails safely; no existing database is dropped.
docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres \
  -c "CREATE DATABASE ${RESTORE_DB} WITH OWNER life_prod;"
docker exec -i life-mp-postgres pg_restore -U life_prod -d "${RESTORE_DB}" --exit-on-error < "${TARGET_BACKUP}/database.dump"
BASH
```

Для plain SQL (`database.sql`) замініть `pg_restore` на:

```bash
bash -Eeuo pipefail <<'BASH'
: "${TARGET_BACKUP:?Run the recovery setup in Step 2 first}"
: "${RESTORE_DB:?Run the recovery setup in Step 2 first}"
docker exec -i life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d "${RESTORE_DB}" < "${TARGET_BACKUP}/database.sql"
BASH
```

### Крок 5: Перевірка відновленої схеми

Після успішного `pg_restore --exit-on-error` переконайтеся, що очікувана Medusa-таблиця `public.product` присутня. Кількість рядків може бути нульовою для порожнього каталогу, тому її не використовуємо як критерій відмови. Загальна кількість таблиць і товарів тут інформаційна, а не доказ повноти backup.

```bash
bash -Eeuo pipefail <<'BASH'
: "${RESTORE_DB:?Run the recovery setup in Step 2 first}"
[[ "${RESTORE_DB}" =~ ^life_restore_candidate_[a-z0-9_]+$ ]]

HAS_PRODUCT_TABLE="$(docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d "${RESTORE_DB}" -t -A -c \
  "SELECT to_regclass('public.product') IS NOT NULL;")"
if [ "${HAS_PRODUCT_TABLE}" != "t" ]; then
  echo "STOP: public.product is absent from the restored database; do not switch traffic." >&2
  exit 1
fi

TABLE_COUNT="$(docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d "${RESTORE_DB}" -t -A -c \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';")"
PRODUCT_COUNT="$(docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d "${RESTORE_DB}" -t -A -c \
  "SELECT count(*) FROM public.product;")"
printf 'Schema check passed; public tables=%s, products=%s\n' "${TABLE_COUNT}" "${PRODUCT_COUNT}"
BASH
```

### Крок 6: Ізоляція з'єднань і ротація назв баз

Перед виконанням переконайтеся, що storefront, commerce та всі інші відомі застосунки, воркери й jobs, які підключаються до цієї БД, зупинені та не можуть повторно стартувати. Запишіть `RUN_ID`, `RESTORE_DB` і `PREV_NAME` у журнал інциденту. Ідентифікатори з Кроку 2 містять лише літери, цифри та `_`.

Спершу окремими командами зафіксуйте `ALLOW_CONNECTIONS=false`. Кожна команда завершується власним commit; лише після цього завершіть наявні сесії. Не об'єднуйте цей крок із перейменуванням в один `psql -c`: інші сесії не побачать незакомічену заборону на підключення.
PostgreSQL виконує кілька SQL-операторів, переданих одним simple-query request, в одній неявній транзакції; помилка відкочує весь request. Cutover нижче спирається на цю властивість ([PostgreSQL 16: Protocol Flow](https://www.postgresql.org/docs/16/protocol-flow.html)).

```bash
bash -Eeuo pipefail <<'BASH'
: "${RESTORE_DB:?Run the recovery setup in Step 2 first}"
: "${PREV_NAME:?Run the recovery setup in Step 2 first}"
[[ "${RESTORE_DB}" =~ ^life_restore_candidate_[a-z0-9_]+$ ]]
[[ "${PREV_NAME}" =~ ^life_production_pre_restore_[a-z0-9_]+$ ]]

PREVIOUS_EXISTS="$(docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres -t -A -c \
  "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${PREV_NAME}');")"
if [ "${PREVIOUS_EXISTS}" = "t" ]; then
  echo "STOP: ${PREV_NAME} already exists; inspect it, do not overwrite it." >&2
  exit 1
fi

docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres \
  -c "ALTER DATABASE life_production ALLOW_CONNECTIONS = false;"
docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres \
  -c "ALTER DATABASE ${RESTORE_DB} ALLOW_CONNECTIONS = false;"
docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('life_production', '${RESTORE_DB}') AND pid <> pg_backend_pid();"

# Both renames commit or roll back together. Keep the old database closed to clients.
docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres -c "
  ALTER DATABASE life_production RENAME TO ${PREV_NAME};
  ALTER DATABASE ${RESTORE_DB} RENAME TO life_production;
  ALTER DATABASE life_production ALLOW_CONNECTIONS = true;
"
BASH
```

Якщо будь-яка команда ротації завершується помилкою, не запускайте сервіси й не повторюйте rename навмання. Раніше окремо закомічене блокування може залишити `life_production` недоступною. Перевірте фактичні назви та `pg_database.datallowconn` з БД `postgres`; якщо перейменування відкотилося і `life_production` усе ще є старою базою, знімайте блокування лише після підтвердження стану інцидент-лідом і збереження кандидата.

#### Якщо fencing закомічено, а rename transaction не відбувся

Виконуйте лише коли службова перевірка підтверджує, що `life_production` іще є старою базою та має `ALLOW_CONNECTIONS=false`, `PREV_NAME` відсутня, candidate існує з `ALLOW_CONNECTIONS=false`, а активних сесій до старої та candidate баз немає. Якщо фактичний стан відрізняється, зупиніться й передайте відновлення incident lead.

```bash
bash -Eeuo pipefail <<'BASH'
: "${RESTORE_DB:?Use the exact RESTORE_DB recorded for this recovery}"
: "${PREV_NAME:?Use the exact PREV_NAME recorded for this recovery}"
[[ "${RESTORE_DB}" =~ ^life_restore_candidate_[a-z0-9_]+$ ]]
[[ "${PREV_NAME}" =~ ^life_production_pre_restore_[a-z0-9_]+$ ]]

STATE="$(docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres -t -A -F '|' -c \
  "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'life_production'), COALESCE((SELECT datallowconn FROM pg_database WHERE datname = 'life_production'), false), EXISTS (SELECT 1 FROM pg_database WHERE datname = '${PREV_NAME}'), EXISTS (SELECT 1 FROM pg_database WHERE datname = '${RESTORE_DB}'), COALESCE((SELECT datallowconn FROM pg_database WHERE datname = '${RESTORE_DB}'), false), (SELECT count(*) FROM pg_stat_activity WHERE datname IN ('life_production', '${RESTORE_DB}'));")"
if [ "${STATE}" != "t|f|f|t|f|0" ]; then
  echo "STOP: unexpected database state (${STATE}); do not reopen or rename any database." >&2
  exit 1
fi

docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres \
  -c "ALTER DATABASE life_production ALLOW_CONNECTIONS = true;"
BASH
```

Це відкриває лише стару `life_production`; candidate лишається ізольованим.

---

### Крок 7: Запуск і перевірка сервісів

Запускайте сервіси лише після успішної ротації з Кроку 6. Переконайтеся, що кожен сервіс healthy за визначеним у Compose healthcheck, і окремо перевірте прикладний health endpoint. Зовнішні воркери або jobs, зупинені окремо на Кроці 1, запускайте лише після перевірки цих health checks за раніше зафіксованою командою.

```bash
bash -Eeuo pipefail <<'BASH'
cd /opt/life-mp/current/deploy
docker compose -p life-mp -f docker-compose.prod.yml --env-file .env.production start commerce storefront
docker compose -p life-mp -f docker-compose.prod.yml --env-file .env.production ps
BASH
```

### Крок 7.1: Відкат після невдалого запуску

Якщо перевірка після Кроку 7 не пройшла, зупиніть усі застосунки, воркери й jobs, які можуть записувати до БД. Будь-які записи, зроблені у відновлену БД після її відкриття, залишаться в перейменованій базі `FAILED_RESTORE_NAME`; перед відкатом збережіть її для аналізу та окремо погодьте обробку цих записів.

```bash
bash -Eeuo pipefail <<'BASH'
: "${PREV_NAME:?Use the exact PREV_NAME recorded for this recovery}"
: "${FAILED_RESTORE_NAME:?Use the exact FAILED_RESTORE_NAME recorded for this recovery}"
[[ "${PREV_NAME}" =~ ^life_production_pre_restore_[a-z0-9_]+$ ]]
[[ "${FAILED_RESTORE_NAME}" =~ ^life_failed_restore_[a-z0-9_]+$ ]]

cd /opt/life-mp/current/deploy
docker compose -p life-mp -f docker-compose.prod.yml --env-file .env.production stop storefront commerce

# Commit the connection fence before terminating sessions.
docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres \
  -c "ALTER DATABASE life_production ALLOW_CONNECTIONS = false;"
docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres \
  -c "ALTER DATABASE ${PREV_NAME} ALLOW_CONNECTIONS = false;"
docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('life_production', '${PREV_NAME}') AND pid <> pg_backend_pid();"

# Restore the pre-incident database; leave the failed restore database inaccessible.
docker exec life-mp-postgres psql -v ON_ERROR_STOP=1 -U life_prod -d postgres -c "
  ALTER DATABASE life_production RENAME TO ${FAILED_RESTORE_NAME};
  ALTER DATABASE ${FAILED_RESTORE_NAME} ALLOW_CONNECTIONS = false;
  ALTER DATABASE ${PREV_NAME} RENAME TO life_production;
  ALTER DATABASE life_production ALLOW_CONNECTIONS = true;
"
docker compose -p life-mp -f docker-compose.prod.yml --env-file .env.production start commerce storefront
docker compose -p life-mp -f docker-compose.prod.yml --env-file .env.production ps
BASH
```

### Крок 8: Утримання страхувальної копії

Не видаляйте стару або невдалу базу автоматично після 24 годин. Зберігайте її недоступною для застосунків і дійте за затвердженою політикою retention. Видалення потребує окремого підтвердження точного імені БД, перевірки резервних копій та явного дозволу відповідального власника.

---

## 6. Локальна перевірка відновлення на синтетичних даних (Synthetic Drill)

Розробники перевіряють процедуру відновлення локально на синтетичних фікстурах без доступу до продакшн-даних:

```bash
bash -Eeuo pipefail <<'BASH'
umask 077
CONTAINER="life-synthetic-dr-test-$$"
DRILL_DIR="$(mktemp -d "${TMPDIR:-/tmp}/life-dr-drill.XXXXXX")"
DUMP="${DRILL_DIR}/synthetic.dump"
CORRUPT_DUMP="${DRILL_DIR}/corrupted.dump"

cleanup() {
  docker rm -f "${CONTAINER}" >/dev/null 2>&1 || true
  rm -rf -- "${DRILL_DIR}"
}
trap cleanup EXIT

docker run --rm -d --network none --name "${CONTAINER}" \
  -e POSTGRES_DB=life_dr_source \
  -e POSTGRES_USER=dr_user \
  -e POSTGRES_PASSWORD=synthetic_only \
  postgres:16-alpine > /dev/null

READY=false
for _ in $(seq 1 60); do
  if docker exec "${CONTAINER}" psql -X -v ON_ERROR_STOP=1 -U dr_user -d life_dr_source -c "SELECT 1;" >/dev/null 2>&1; then
    READY=true
    break
  fi
  sleep 1
done
test "${READY}" = true
RUN_ID="$(date -u +%Y%m%d_%H%M%S)_$$"
RESTORE_DB="life_restore_candidate_${RUN_ID}"
PREV_NAME="life_production_pre_restore_${RUN_ID}"
FAILED_RESTORE_NAME="life_failed_restore_${RUN_ID}"
[[ "${RESTORE_DB}" =~ ^life_restore_candidate_[a-z0-9_]+$ ]]


psql() {
  local arg
  for arg in "$@"; do
    if [[ "${arg}" == "-c" || "${arg}" == "--command" ]]; then
      docker exec "${CONTAINER}" psql -X -v ON_ERROR_STOP=1 -U dr_user "$@"
      return
    fi
  done
  docker exec -i "${CONTAINER}" psql -X -v ON_ERROR_STOP=1 -U dr_user "$@"
}

# Synthetic source: categories, artisans, and products with foreign keys.
psql -d life_dr_source <<'SQL'
CREATE TABLE categories (id SERIAL PRIMARY KEY, handle VARCHAR(64) UNIQUE, name VARCHAR(128));
CREATE TABLE artisans (id SERIAL PRIMARY KEY, handle VARCHAR(64) UNIQUE, name VARCHAR(128));
CREATE TABLE products (
  id SERIAL PRIMARY KEY,
  category_id INT REFERENCES categories(id),
  artisan_id INT REFERENCES artisans(id),
  title VARCHAR(128)
);
INSERT INTO categories (handle, name) VALUES ('ceramics', 'Кераміка');
INSERT INTO artisans (handle, name) VALUES ('kosiv-clay', 'Майстерня Косів');
INSERT INTO products (category_id, artisan_id, title) VALUES (1, 1, 'Глечик керамічний');
SQL

# Backup is created with restrictive permissions and checksum-verified.
docker exec "${CONTAINER}" pg_dump -U dr_user -Fc life_dr_source > "${DUMP}"
test -s "${DUMP}"
(cd "${DRILL_DIR}" && sha256sum synthetic.dump > CHECKSUMS.sha256 && sha256sum -c CHECKSUMS.sha256)
docker exec -i "${CONTAINER}" pg_restore -l < "${DUMP}" > /dev/null

# Existing production state is intentionally distinct from the restored fixture.
psql -d postgres -c "CREATE DATABASE life_dr_prod;"
psql -d life_dr_prod <<'SQL'
CREATE TABLE products (id SERIAL PRIMARY KEY, title VARCHAR(128));
INSERT INTO products (title) VALUES ('Пошкоджений запис до відновлення');
SQL

# Restore into a new candidate; never drop or force-delete an earlier database.
psql -d postgres -c "CREATE DATABASE ${RESTORE_DB};"
docker exec -i "${CONTAINER}" pg_restore -U dr_user -d "${RESTORE_DB}" --exit-on-error < "${DUMP}"

# Exact expected fixture rows prove the restored relational data, not mere query success.
COUNTS="$(psql -d "${RESTORE_DB}" -At -F '|' -c \
  "SELECT (SELECT count(*) FROM categories), (SELECT count(*) FROM artisans), (SELECT count(*) FROM products);")"
if [ "${COUNTS}" != "1|1|1" ]; then
  echo "FAIL: candidate fixture counts were ${COUNTS}, expected 1|1|1" >&2
  exit 1
fi

# Negative validation: an empty database must be rejected before any cutover.
psql -d postgres -c "CREATE DATABASE life_dr_empty_candidate;"
EMPTY_PRODUCT_TABLE="$(psql -d life_dr_empty_candidate -At -c "SELECT to_regclass('public.products') IS NOT NULL;")"
if [ "${EMPTY_PRODUCT_TABLE}" != "f" ]; then
  echo "FAIL: empty candidate unexpectedly passed the schema guard" >&2
  exit 1
fi
echo "PASS: empty candidate rejected before cutover"

# Commit each connection fence before terminating sessions; verify fresh connects fail.
psql -d postgres -c "ALTER DATABASE life_dr_prod ALLOW_CONNECTIONS = false;"
if psql -d life_dr_prod -c "SELECT 1;" >/dev/null 2>&1; then
  echo "FAIL: a new session connected after the committed connection fence" >&2
  exit 1
fi
psql -d postgres -c "ALTER DATABASE ${RESTORE_DB} ALLOW_CONNECTIONS = false;"
psql -d postgres -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('life_dr_prod', '${RESTORE_DB}') AND pid <> pg_backend_pid();"
# Exercise the documented recovery guard with the real generated identifiers.
FENCED_STATE="$(psql -d postgres -At -F '|' -c \
  "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'life_dr_prod'), COALESCE((SELECT datallowconn FROM pg_database WHERE datname = 'life_dr_prod'), false), EXISTS (SELECT 1 FROM pg_database WHERE datname = '${PREV_NAME}'), EXISTS (SELECT 1 FROM pg_database WHERE datname = '${RESTORE_DB}'), COALESCE((SELECT datallowconn FROM pg_database WHERE datname = '${RESTORE_DB}'), false), (SELECT count(*) FROM pg_stat_activity WHERE datname IN ('life_dr_prod', '${RESTORE_DB}'));")"
if [ "${FENCED_STATE}" != "t|f|f|t|f|0" ]; then
  echo "FAIL: fenced recovery state was ${FENCED_STATE}, expected t|f|f|t|f|0" >&2
  exit 1
fi

# A second-statement error must roll back the first rename in this one query request.
if psql -d postgres -c "
  ALTER DATABASE life_dr_prod RENAME TO ${PREV_NAME};
  ALTER DATABASE ${RESTORE_DB}_missing RENAME TO life_dr_prod;
" >/dev/null 2>&1; then
  echo "FAIL: invalid second rename unexpectedly succeeded" >&2
  exit 1
fi
FAILED_RENAME_STATE="$(psql -d postgres -At -F '|' -c \
  "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'life_dr_prod'), COALESCE((SELECT datallowconn FROM pg_database WHERE datname = 'life_dr_prod'), false), EXISTS (SELECT 1 FROM pg_database WHERE datname = '${PREV_NAME}'), EXISTS (SELECT 1 FROM pg_database WHERE datname = '${RESTORE_DB}'), COALESCE((SELECT datallowconn FROM pg_database WHERE datname = '${RESTORE_DB}'), false), (SELECT count(*) FROM pg_stat_activity WHERE datname IN ('life_dr_prod', '${RESTORE_DB}'));")"
if [ "${FAILED_RENAME_STATE}" != "t|f|f|t|f|0" ]; then
  echo "FAIL: first rename was not rolled back after second-statement error: ${FAILED_RENAME_STATE}" >&2
  exit 1
fi
echo "PASS: failed second rename rolled back the first statement"

MISSING_CANDIDATE_STATE="$(psql -d postgres -At -F '|' -c \
  "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'life_dr_prod'), COALESCE((SELECT datallowconn FROM pg_database WHERE datname = 'life_dr_prod'), false), EXISTS (SELECT 1 FROM pg_database WHERE datname = '${PREV_NAME}'), EXISTS (SELECT 1 FROM pg_database WHERE datname = '${RESTORE_DB}_missing'), COALESCE((SELECT datallowconn FROM pg_database WHERE datname = '${RESTORE_DB}_missing'), false), (SELECT count(*) FROM pg_stat_activity WHERE datname IN ('life_dr_prod', '${RESTORE_DB}_missing'));")"
if [ "${MISSING_CANDIDATE_STATE}" != "t|f|f|f|f|0" ]; then
  echo "FAIL: missing candidate did not have a distinct fail-closed state: ${MISSING_CANDIDATE_STATE}" >&2
  exit 1
fi
echo "PASS: missing candidate is rejected by the fallback state guard"

# Simulate the documented fallback: reopen old production only; keep candidate fenced.
psql -d postgres -c "ALTER DATABASE life_dr_prod ALLOW_CONNECTIONS = true;"
FALLBACK_STATE="$(psql -d postgres -At -F '|' -c \
  "SELECT (SELECT datallowconn FROM pg_database WHERE datname = 'life_dr_prod'), (SELECT datallowconn FROM pg_database WHERE datname = '${RESTORE_DB}');")"
if [ "${FALLBACK_STATE}" != "t|f" ] || psql -d "${RESTORE_DB}" -c "SELECT 1;" >/dev/null 2>&1; then
  echo "FAIL: recovery fallback did not reopen only the old database" >&2
  exit 1
fi
psql -d postgres -c "ALTER DATABASE life_dr_prod ALLOW_CONNECTIONS = false;"
psql -d postgres -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('life_dr_prod', '${RESTORE_DB}') AND pid <> pg_backend_pid();"


# The rename pair is one transaction. The old database stays closed to application clients.
psql -d postgres -c "
  ALTER DATABASE life_dr_prod RENAME TO ${PREV_NAME};
  ALTER DATABASE ${RESTORE_DB} RENAME TO life_dr_prod;
  ALTER DATABASE life_dr_prod ALLOW_CONNECTIONS = true;
"
BACKUP_ALLOW_CONNECTIONS="$(psql -d postgres -At -c \
  "SELECT datallowconn FROM pg_database WHERE datname = '${PREV_NAME}';")"
if [ "${BACKUP_ALLOW_CONNECTIONS}" != "f" ]; then
  echo "FAIL: pre-restore database was reopened to clients" >&2
  exit 1
fi
RESTORED_ROW="$(psql -d life_dr_prod -At -F '|' -c \
  "SELECT p.title, c.name, a.name FROM products p JOIN categories c ON p.category_id=c.id JOIN artisans a ON p.artisan_id=a.id;")"
if [ "${RESTORED_ROW}" != "Глечик керамічний|Кераміка|Майстерня Косів" ]; then
  echo "FAIL: restored relational row differed: ${RESTORED_ROW}" >&2
  exit 1
fi

# Rollback drill: preserve the failed restore as inaccessible; reopen only the old database.
psql -d postgres -c "ALTER DATABASE life_dr_prod ALLOW_CONNECTIONS = false;"
psql -d postgres -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'life_dr_prod' AND pid <> pg_backend_pid();"
psql -d postgres -c "
  ALTER DATABASE life_dr_prod RENAME TO ${FAILED_RESTORE_NAME};
  ALTER DATABASE ${FAILED_RESTORE_NAME} ALLOW_CONNECTIONS = false;
  ALTER DATABASE ${PREV_NAME} RENAME TO life_dr_prod;
  ALTER DATABASE life_dr_prod ALLOW_CONNECTIONS = true;
"
ROLLED_BACK_ROW="$(psql -d life_dr_prod -At -c "SELECT title FROM products;")"
FAILED_DB_ALLOW_CONNECTIONS="$(psql -d postgres -At -c \
  "SELECT datallowconn FROM pg_database WHERE datname = '${FAILED_RESTORE_NAME}';")"
if [ "${ROLLED_BACK_ROW}" != "Пошкоджений запис до відновлення" ] || [ "${FAILED_DB_ALLOW_CONNECTIONS}" != "f" ]; then
  echo "FAIL: rollback result or failed-database isolation was incorrect" >&2
  exit 1
fi

# A truncated archive must return nonzero; it must not change the rolled-back production database.
head -c 100 "${DUMP}" > "${CORRUPT_DUMP}"
psql -d postgres -c "CREATE DATABASE life_dr_broken_test;"
if docker exec -i "${CONTAINER}" pg_restore -U dr_user -d life_dr_broken_test --exit-on-error < "${CORRUPT_DUMP}"; then
  echo "FAIL: pg_restore unexpectedly accepted the truncated archive" >&2
  exit 1
fi
FINAL_PROD_ROW="$(psql -d life_dr_prod -At -c "SELECT title FROM products;")"
if [ "${FINAL_PROD_ROW}" != "Пошкоджений запис до відновлення" ]; then
  echo "FAIL: negative restore changed the production fixture" >&2
  exit 1
fi

echo "PASS: verified backup, candidate restore, fail-closed schema/data checks, committed connection fence, rename, rollback, and corrupted-archive rejection"
BASH
```

---

## 7. Відповідальність та дії після відновлення

1. **Оголошення завершення інциденту:** Після перевірки HTTP 200 на вітрині та API health оператор фіксує точний час відновлення та розраховує фактичні RPO та RTO.
2. **Post-Mortem аналіз:** Протягом 48 годин після аварії готується звіт із встановленням першопричини (Root Cause Analysis) та заходами для запобігання рецидиву.

## 8. Закрита бета V3: відкат застосунків після міграції знімків

13 грудня 2026 `public-demo` перейшов на коміт `e3a9a35b3159dddf3d3eb362554ff7a982500a7b` і digest, зафіксовані в [production readiness evidence](../decisions/production-readiness-gate.md). Резервна копія перед зміною збережена в `/var/backups/life-mp/demo-71be6b4`; контрольні суми дампа, Compose, попередніх образів і середовища перевірено.

`Migration20261213090000` додала `catalog_listing.approved_snapshot` та заповнила схвалені версії. Відкат після цього переходу повертає **commerce і storefront разом** до попередніх образів. Додану колонку та знімки не видаляють, БД автоматично не відновлюють. Дані майстрів і редагування після міграції лишаються в базі; старіший застосунок може показати позиції, що редагуються, інакше або приховати їх.

Перед повторним переходом на код, який читає знімки, перевірте стан позицій і синхронізуйте знімки відповідно до рішень модерації, зроблених під час роботи попередньої версії. Архівовані або відхилені записи не повинні стати видимими через старий знімок. Якщо виявлена помилка даних, спочатку зафіксуйте поточний стан і відновлюйте базу лише з окремим планом; автоматичний rollback застосунків не повертає базу в часі.

Операційний крок виконують лише через scoped runner і точні image digest у схваленому release change. Цей розділ пояснює наслідки відкату й не є дозволом на комерційний production.
