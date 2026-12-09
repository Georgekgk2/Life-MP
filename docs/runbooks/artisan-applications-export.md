# Посібник: Read-only перегляд і CSV-експорт заявок майстрів

> **Статус:** `Лише read-only після дозволу`
> **Власник:** Технічний власник + операційний власник модерації
> **Дата огляду:** 2026-12-09
> **Середовище:** `local` | `production` (`public-demo`)

## Призначення

Надати оператору безпечну процедуру перегляду та локального CSV-експорту заявок майстрів, поданих через `/join-as-artisan` (`POST /api/public/artisan-applications`), без додавання зовнішніх токенів сповіщень, без зміни `deploy/docker-compose.prod.yml` і без модифікації бази даних.

## Передумови та дозвіл

- Авторизований операторський SSH-доступ до хоста, на якому працює контейнер `life-mp-postgres` (або локальний Postgres у `local`).
- Чинний запис у `deploy/.env.production` для `POSTGRES_USER` та `POSTGRES_DB` (секрети ніколи не виводяться й не комітяться в Git).
- Заявки містять персональні дані (ім’я, email, телефон), тому експортований CSV-файл має зберігатися виключно локально поза репозиторієм і видалятися після опрацювання.

## Заборонені дії

- Не виконувати `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` або `DROP` у рамках цієї процедури — усі запити виконуються виключно в режимі `SELECT` / `COPY (...) TO STDOUT`.
- Не зберігати CSV-файли або вивід із персональними даними у репозиторії Git, PR, логах CI чи публічних чатах.
- Не вимикати перевірку згоди на обробку ПД (`audit_event.action = 'artisan_application.privacy_consent_accepted'`).

## Процедура

### 1. Підрахунок заявок за статусом (без виведення ПД)

```bash
ssh <demo-host> 'bash -lc "
  set -euo pipefail
  source /opt/life-mp/current/deploy/.env.production
  docker exec life-mp-postgres psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"
    SELECT status, COUNT(*) AS total, MAX(created_at) AS latest_at
    FROM artisan_application
    WHERE deleted_at IS NULL
    GROUP BY status
    ORDER BY status;
  \"
"'
```

Очікуваний результат: таблиця зі статусами (`pending`, `approved`, `rejected`) та кількістю заявок.

### 2. Перегляд останніх заявок у таблиці (термінал оператора)

```bash
ssh <demo-host> 'bash -lc "
  set -euo pipefail
  source /opt/life-mp/current/deploy/.env.production
  docker exec life-mp-postgres psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"
    SELECT
      a.id,
      a.created_at,
      a.status,
      a.name,
      a.workshop_name,
      a.category,
      a.email,
      a.phone,
      a.portfolio_url,
      e.payload->>'\''privacy_policy_version'\'' AS consent_version,
      e.payload->>'\''accepted_at'\'' AS consent_accepted_at
    FROM artisan_application a
    LEFT JOIN audit_event e
      ON e.correlation_id = a.id
      AND e.action = '\''artisan_application.privacy_consent_accepted'\''
    WHERE a.deleted_at IS NULL
    ORDER BY a.created_at DESC
    LIMIT 50;
  \"
"'
```

### 3. Локальний CSV-експорт (поза репозиторієм)

Виконуйте в захищеній локальній теці (наприклад, `~/Downloads`), **ніколи** всередині робочого дерева Git:

```bash
OUT_FILE="$HOME/Downloads/life-mp-artisan-applications-$(date +%Y-%m-%d).csv"
ssh <demo-host> 'bash -lc "
  set -euo pipefail
  source /opt/life-mp/current/deploy/.env.production
  docker exec life-mp-postgres psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"
    COPY (
      SELECT
        a.id,
        a.created_at,
        a.status,
        a.name,
        a.workshop_name,
        a.category,
        a.description,
        a.email,
        a.phone,
        COALESCE(a.portfolio_url, '\'''\'') AS portfolio_url,
        COALESCE(e.payload->>'\''privacy_policy_version'\'', '\'''\'') AS consent_version,
        COALESCE(e.payload->>'\''accepted_at'\'', '\'''\'') AS consent_accepted_at
      FROM artisan_application a
      LEFT JOIN audit_event e
        ON e.correlation_id = a.id
        AND e.action = '\''artisan_application.privacy_consent_accepted'\''
      WHERE a.deleted_at IS NULL
      ORDER BY a.created_at DESC
    ) TO STDOUT WITH CSV HEADER
  \"
"' > "$OUT_FILE"
chmod 600 "$OUT_FILE"
```

### 4. Альтернатива через Medusa Admin API (для авторизованого модератора)

Якщо в середовищі активовано staff-автентифікацію з роллю `compliance_reviewer`, список заявок також доступний через endpoint `GET /admin/marketplace/artisan-applications` (див. `apps/commerce/src/api/admin/marketplace/artisan-applications/route.ts`).

## Перевірка результату

- `head -n 1 "$OUT_FILE"` показує заголовок колонок без помилок SQL або SSH.
- `wc -l "$OUT_FILE"` дорівнює `кількість_заявок + 1`.
- Кожен рядок, поданий через форму `/join-as-artisan` після `DEMO-UPDATE-a1b3096`, має заповнені `consent_version` і `consent_accepted_at`.

## Помилка, відкат і очищення

- Процедура є повністю read-only і не потребує відкату БД.
- У разі обриву SSH або порожнього результату видаліть частковий файл (`rm -f "$OUT_FILE"`) і перевірте стан контейнера `life-mp-postgres`.
- Після перенесення заявок у робочий трекер видаліть тимчасовий CSV-файл із локального диска.

## Межа тверджень

Успішний експорт підтверджує лише наявність записів у таблиці `artisan_application` та пов’язаного `audit_event` на момент запиту. Він **не** означає схвалення майстрів, автоматичну публікацію товарів або готовність комерційного production-контуру.
