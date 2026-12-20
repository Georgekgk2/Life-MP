# Закрита бета: реліз `8d516aa`

**Стан:** підготовлено для review; shared staging середовища немає. Цей документ не пропонує створювати постійний staging і не дає дозволу на розгортання, зміну робочої БД або знеособлення даних.

## Незмінний кандидат

- Source commit: `8d516aabf74f28e3d663854c000f524638ced691`.
- CI run `50605144713`: завершився успішно для цього commit.
- Release Container Images run `50605144771`: завершився успішно для цього commit.
- Commerce: `ghcr.io/georgekgk2/life-commerce@sha256:a3029f2c7a0db114952a8d63db5782a3a98f5d4df8ede87916eff87f362ca39d`.
- Storefront: `ghcr.io/georgekgk2/life-storefront@sha256:db778887d26b6041c82fca111096969934aa3215900f7a651739a49a143167b9`.
- Збережені attestations підтверджують обидва digest, issuer GitHub Actions і workflow `release-images.yml` для source commit `8d516aa`. Перед будь-яким просуванням повторно перевірити поточний стан run-ів та attestations. Не перебудовувати й не підміняти ці образи.

## Міграція й межі перевірки

Є рівно одна міграція релізу: `Migration20261220100000`, SHA-256 `956220c4143fc81b2a1686416818d07d5c03722d8ffbe8be426cc91c6081253b`. Вона додає чотири nullable `timestamptz`, переносить `updated_at` у `archived_at` лише для архівованих звернень без наявної дати та додає частковий індекс `IDX_listing_inquiry_archived_retention`.

Ізольований запуск штатної Medusa-міграції на свіжій синтетичній PostgreSQL 16 перевірив перехід журналу `197 → 198 → 198`, один запис міграції, колонки, індекс, початкові значення та повторний запуск. Збережено чотири тестові звернення й дві тестові заявки. Окремі локальні тести на source `8d516aa` пройшли: privacy-retention 2/2, moderation 6/6 та artisan applications 11/11. Останні дві suite перевіряють HTTP; `privacy-retention.spec.ts` викликає сервіс напряму через `getContainer()`, це не HTTP-тест. `privacy-retention-routes.test.ts` перевіряє handler-и з mock service та mock authorization; він не доводить реальну HTTP-авторизацію. Три синтетичні audit дії перевірено окремо: `inquiry_retention_anonymized` один раз після retry, `artisan_application.privacy_deletion_requested` та `artisan_application.privacy_anonymized`. Це локальні докази, не перевірка спільного staging або робочих даних.

Скрипт `infra/scripts/prepare-demo-release.py` навмисно відхиляє діапазон із міграцією. Не обходити цей gate і не застосовувати згенерований грант для релізу. Для кандидата потрібен окремий migration-specific review із точним backup scope.

## Приватність, режим бети й аудит

- Залишити `ARTISAN_CABINET_MODE=closed-beta` у цільовому середовищі.
- `INQUIRY_RETENTION_ANONYMIZE_ENABLED` має залишатися вимкненим. Планова задача тоді лише рахує до 500 записів за запуск. Не вмикати її та не надсилати `execute: true` у робочому середовищі.
- Handler unit tests перевіряють, що retention endpoint за замовчуванням передає dry-run і що валідний confirmation передається разом із `execute: true`. Перевірка ролі замокана; ці тести не перевіряють неправильну фразу, реальний HTTP або authorization flow. Окремий in-app service test перевіряє транзакційне знеособлення й audit events. У ньому спершу фіксується запит, потім виконується знеособлення, і лише після цього спроба розгляду заявки відхиляється. Тест не доводить блокування між запитом і знеособленням. Production audit rows не перевіряли.
- Якщо власник визначить наявний staging target, перед будь-яким просуванням перевірити там dry-run-підрахунок і потрібні HTTP/audit сценарії на синтетичних даних. Не створювати постійне середовище як частину цього PR і не використовувати реальні персональні дані у тестах.

## Backup, daily check і rollback

Для будь-якого окремо схваленого майбутнього target зафіксувати його адресу, очікувані 197 міграцій, digest образів, вільне місце та повний backup. Після backup перевірити його маніфест, `pg_restore` і контрольні лічильники. Зупинити просування за будь-якої розбіжності, помилки або недостатнього місця.

Після схваленого промоуту та створення нового backup оператор має прив'язати daily backup checker до саме активного релізу: перевірити й встановити захищений `/etc/life-mp/backup-check-release.json` зі значенням `{"release_path":"/var/backups/life-mp/demo-8d516aa"}`, а потім виконати штатну перевірку релізного та добового backup і зберегти результат. До завершення backup descriptor не змінювати. Це окремий серверний крок; цей PR його не виконує і не активує таймер.

При збої зупинити просування. Повернення до попередньої пари immutable images можливе тільки після перевірки сумісності старого застосунку з новою схемою. Не запускати `down()` як стандартний rollback: він видаляє нові колонки та їхні значення. Відновлення БД — окреме рішення.

## Поточний статус

Зміни deployment policy, Compose images, серверних backup-файлів, timer-ів і environment не входять до цього review-документа. `allow_remote_deployment` лишається `false`; чинний scoped grant лишається прив'язаним до попереднього source та образів. Підготовка реального promotion grant потребує окремого review із target і backup evidence.
