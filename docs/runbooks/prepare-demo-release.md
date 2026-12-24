# Підготовка гранту public-demo релізу

Скрипт збирає перевірені release докази й створює **лише review артефакти**. Він не змінює checkout, не запускає SSH/runner і не розгортає реліз. Підготовлений грант усе одно потребує PR із перевірками та точного дозволу власника перед розгортанням.

## Вхідні дані та перевірки

Візьміть `IMAGE_DIGESTS.json` з artifact успішного `Release Container Images (GHCR)` workflow. Скрипт напряму читає його поля `sourceCommit`, `provenance` і `images.*.{repository,digest}`; файл не треба редагувати чи переформатовувати.

Підготовка вимагає чистий checkout, де `HEAD` дорівнює повному `sourceCommit`. Скрипт знаходить успішні `CI` і `Release Container Images (GHCR)` run-и для цього SHA на `main` після `push`, перевіряє Cosign SLSA attestation для обох digest через точний GitHub Actions issuer/workflow identity та перевіряє, що в діапазоні від попереднього гранту немає змін migration-файлів. Він також перевіряє чинний SHA-256 pin canonical runner.

Потрібні `git`, `gh` з read-only доступом до run metadata, `cosign` і Python 3. Команди не читають credentials напряму. Cosign і GitHub CLI можуть використати власні чинні сесії.

## Запуск

```sh
python3 -I -B infra/scripts/prepare-demo-release.py /path/to/IMAGE_DIGESTS.json --output-dir /path/to/new/review-artifacts
```

Каталог виводу має ще не існувати. Скрипт створює там три файли з mode `0600`:

- `proposed-grant.json` — машинний грант і run ID перевірок;
- `proposed-changes.patch` — зміни policy, TS grant constants/tests, Compose, hash-bound remote payload і похідні backup-client pins;
- `backup-check-release.json` — один ключ `release_path` із новим каталогом гранту. Це лише підготовлений runtime descriptor. Не встановлюйте його на сервері до завершення та перевірки нового backup; він не активує systemd timer і не є дозволом.

Патч оновлює `remote_script.sha256`, а також ланцюг `deployment_policy_sha256` і `client_sha256` backup checker. Runner SHA перевіряється, але сам runner не змінюється. Глобальні deployment та payment gates лишаються закритими.

## Ручний review перед окремим дозволом

Перегляньте обидва JSON та весь patch. Перевірте CI checks у PR і підтвердіть, що запропоновані Compose images збігаються з digest у manifest і SLSA attestations. Зміни міграцій тут fail-closed: цей інструмент не вигадує migration checks або backup scope. Якщо вихідний скрипт завершується помилкою, не застосовуйте частковий або вручну послаблений патч.

Застосування патчу до репозиторію є окремим review кроком. Deployment не виконуйте, доки точний scoped grant не буде схвалено власником і PR не пройде обов’язкові checks. Після майбутнього схваленого deployment встановлюйте `backup-check-release.json` лише після повного створення та перевірки нового backup. Окремо дозволяйте та активуйте будь-який systemd timer.

## Після дозволу на розгортання

Runner приймає manifest лише для `promote`. Команди `discovery` і `verify` з аргументом завершуються помилкою використання (код 1):

```sh
node scripts/promote-public-demo.mjs discovery
node scripts/promote-public-demo.mjs promote /path/to/IMAGE_DIGESTS.json
node scripts/promote-public-demo.mjs verify
```

Перевіряйте код завершення кожної команди окремо.

Зменшені копії фото зберігаються лише в пам’яті commerce й зникають після перезапуску. Завдання `public-photo-warmup` створює їх заново приблизно за хвилину після запуску та пише в лог `[public-photo-warmup] made=<кількість>`. Рядок з’являється лише тоді, коли створено хоча б одну копію. Вимірюйте швидкість каталогу після нього. Рядки `failed=` або `pass failed` не зупиняють сайт: копія створюється під час першого запиту до фото.
