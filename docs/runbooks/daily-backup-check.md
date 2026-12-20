# Щоденна автоматична перевірка резервних копій Life-MP

Цей механізм раз на день локально перевіряє цілісність зашифрованої щоденної копії та релізної копії. Після одноразового погодженого встановлення й увімкнення systemd timer не потрібні SSH, FIFO-дозвіл або нове схвалення власника на кожен запуск. Код лише читає локальні резервні копії та один визначений об'єкт R2.

## Обсяг перевірки

- Timer призначає запуск на **03:30 UTC щодня**, після планового створення бекапу о 02:30 UTC. `Persistent=true` дозволяє systemd виконати пропущений запуск після повернення вузла.
- Перевіряльник читає поточний шлях релізу з root-керованого `/etc/life-mp/backup-check-release.json`, а потім звіряє маркери завершення, маніфест SHA-256 і читабельність каталогу дампу через `pg_restore -l`. Дескриптор змінюється разом із майбутнім релізом; скрипт не закріплює застарілий шлях.
- Потім він звіряє локальний зашифрований щоденний файл із рівно одним об'єктом `db-backups/life-mp-YYYY-MM-DD.dump.gpg` у бакеті `life-mp-media`. Дата визначається за правилом UTC 02:30.
- R2 читається наявним профілем `life-mp-backup-readonly`, через закріплений endpoint із `/etc/life-mp/backup-check-endpoint.json`. Запит використовує тільки `aws s3api get-object`; перелік, запис і видалення об'єктів не виконуються.
- Перед запуском окремий root-only oneshot helper читає лише поточні чотири файли релізу та due daily ciphertext, перевіряє режими `0700/0600`, власника, тип файлів і відсутність hard link-ів, а потім копіює їх у `/run` tmpfs. Межі копіювання — 1 GiB на файл і 2 GiB загалом. Systemd утримує root-каталог стадії `0700`; checker бачить лише внутрішній каталог через read-only bind на `/var/backups/life-mp`. Початкові резервні копії не відкриваються checker-ом напряму й не змінюються.
- Локальний скрипт звіряє SHA-256 helper-а та перевіряльника перед перевіркою. AWS credentials профілю читання R2 передаються сервісу через `LoadCredential` і read-only bind до наявного фіксованого шляху helper-а. Checker не отримує Docker/sudo-доступ або прикладні credentials. Він не розшифровує копію, не відновлює базу, не читає секрети в лог і не друкує вміст backup-файлів.
- Якщо staging або перевірка завершується помилкою, systemd запускає окремий alert oneshot. Він читає через systemd credential JSON-файл `/etc/life-mp/backup-check-resend.json` з ключами `api_key`, `from` і `to`, а потім надсилає фіксований український лист напряму на `https://api.resend.com/emails`. Перенаправлення не приймаються; відповідь має мати статус 2xx. Заголовки, тіло відповіді, адреси та API key не пишуться в журнал. Якщо конфігурація чи доставка недоступна, alert unit завершується помилкою з узагальненим повідомленням; доставку не гарантує.

Це перевірка цілісності, не тест відновлення і не підтвердження працездатності production. Вона не використовує одноразовий SSH-клієнт чи брокер; їхні файли, FIFO, дозволи й закріплені хеші не змінюються.

## Передумови для встановлення

Встановлення на хості та початкове увімкнення timer є окремими змінами хоста. Виконуйте їх лише в межах погодженої роботи. Саме погодження на встановлення/увімкнення покриває подальший розклад; окремий дозвіл на кожен автоматичний запуск не потрібен.

Перед встановленням перевірте без мережі:

1. У `infra/scripts/backup-check-remote.py` та `infra/scripts/verify-backups.py` є очікувані для цього checker-а SHA-256; не переписуйте піни під фактичні байти.
2. Вузол має systemd, `/usr/bin/python3`, `aws`, `pg_restore`, існуючий системний обліковий запис `life-mp-backup-check` і групу з такою самою назвою.
3. Існує системний `life-mp-backup-check` без Docker/sudo та прикладних credentials. Root staging helper, checker і alert працюють лише з потрібними фіксованими шляхами. `/etc/life-mp/aws-config`, `/etc/life-mp/aws-credentials` і endpoint-конфігурація налаштовані; роль `life-mp-backup-readonly` має право тільки читати потрібний об'єкт. `aws-credentials` має бути root-керованим файлом `0600`.
4. Перевірте `/var/backups/life-mp` (`0755`) і його release/daily каталоги (`0700`), та файли (`0600`, single-link). Каталоги релізу й daily мають бути під тим самим власником. Не змінюйте ownership, режими чи IAM для обходу помилки. Переконайтеся, що `/run` має понад 2 GiB вільної tmpfs місткості.
5. Для приймання alert-механізму provisionуйте `/etc/life-mp/backup-check-resend.json` як root-керований файл `0600`, доступний лише alert service через `LoadCredential`. JSON містить рівно ключі `api_key`, `from` і `to`; не додавайте його до репозиторію чи журналів. Без нього перевірка backup може виконуватися, але сповіщення не налаштоване. Команду `notify-backup-check-failure.py --test` запускайте лише у погодженому вікні: вона надсилає окремий тестовий лист через Resend і друкує лише санітизований ID провайдера для підтвердження прийняття. Локальні тести працюють offline і не надсилають запитів.
6. Перевірте, що локальна копія дійсно формується до 03:30 UTC. Якщо розклад backup зміниться, узгодьте час timer так, щоб він не читав файл до завершення його запису.

Дескриптор має бути звичайним файлом `root:root` з режимом `0644` у захищеному ланцюжку каталогів, без запису для групи чи інших, до 4096 байтів. JSON має містити рівно один ключ `release_path`, наприклад `{"release_path":"/var/backups/life-mp/demo-34ed8c1"}`. Значення приймається лише за шаблоном `/var/backups/life-mp/demo-` та сімома малими hex-символами. Під час кожної майбутньої промоції оновлюйте дескриптор атомарно після повного створення нової релізної копії; не змінюйте його, доки нова копія не готова. Оператор системи готує файл, а не додає його в репозиторій.

Якщо будь-яка передумова відсутня, не запускайте timer і не послаблюйте права. Спершу погодьте окрему зміну конфігурації/доступу.

## Встановлення та первинна перевірка

У контрольованому вікні встановіть ці файли з перевіреної ревізії репозиторію:

| Файл репозиторію | Ціль на Linux-хості | Власник/режим |
| --- | --- | --- |
| `infra/scripts/check-backups-daily.py` | `/usr/local/lib/life-mp/check-backups-daily.py` | `root:root`, `0755` |
| `infra/scripts/stage-backups-for-check.py` | `/usr/local/lib/life-mp/stage-backups-for-check.py` | `root:root`, `0755` |
| `infra/scripts/notify-backup-check-failure.py` | `/usr/local/lib/life-mp/notify-backup-check-failure.py` | `root:root`, `0755` |
| `infra/scripts/backup-check-remote.py` | `/usr/local/lib/life-mp/backup-check-remote.py` | `root:root`, `0644` |
| `infra/scripts/verify-backups.py` | `/usr/local/lib/life-mp/verify-backups.py` | `root:root`, `0644` |
| root-керований дескриптор поточного релізу | `/etc/life-mp/backup-check-release.json` | `root:root`, `0644` |
| `infra/systemd/life-mp-backup-check.service` | `/etc/systemd/system/life-mp-backup-check.service` | `root:root`, `0644` |
| `infra/systemd/life-mp-backup-stage.service` | `/etc/systemd/system/life-mp-backup-stage.service` | `root:root`, `0644` |
| `infra/systemd/life-mp-backup-check-alert.service` | `/etc/systemd/system/life-mp-backup-check-alert.service` | `root:root`, `0644` |
| `infra/systemd/life-mp-backup-check.timer` | `/etc/systemd/system/life-mp-backup-check.timer` | `root:root`, `0644` |

До увімкнення timer перевірте встановлені SHA-256 трьох pinned Python-файлів (`check-backups-daily.py`, `backup-check-remote.py`, `verify-backups.py`) і конфігурацію всіх чотирьох unit-ів. Переконайтеся, що `systemd-analyze verify` завершується без помилок. Після узгодженого встановлення виконайте `systemctl daemon-reload`, а тоді ручний `systemctl start life-mp-backup-check.service` у межах погодженого вікна. Ручний запуск має ті самі read-only межі для початкових копій. Перегляньте безпечний JSON-результат і код завершення; не передавайте логи або середовище з секретами.

Перед прийманням Resend-повідомлення виконайте окремий ручний test-виклик зі systemd credential. Скрипт приймає ACL-доступний файл із режимом `0440` лише з read-only credential mount-а systemd, якщо каталог є root:root `0550`, обидва об'єкти мають POSIX ACL, а шлях і `CREDENTIALS_DIRECTORY` точно відповідають `/run/credentials/life-mp-backup-check-alert.service` або `/run/credentials/life-mp-mailtest.service`. Інші шляхи й режими залишаються суворими.

```sh
sudo systemd-run --unit=life-mp-mailtest.service --collect --wait --pipe --uid=life-mp-backup-check --gid=life-mp-backup-check --property=LoadCredential=resend.json:/etc/life-mp/backup-check-resend.json --property=UMask=0077 --property=NoNewPrivileges=yes --property=PrivateTmp=yes --property=PrivateDevices=yes --property=ProtectSystem=strict --property=ProtectHome=yes --property=ProtectKernelTunables=yes --property=ProtectKernelModules=yes --property=ProtectControlGroups=yes --property=RestrictSUIDSGID=yes --property=LockPersonality=yes --property=MemoryDenyWriteExecute=yes --property='RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6' --property=TimeoutStartSec=20s /usr/bin/python3 -I -B /usr/local/lib/life-mp/notify-backup-check-failure.py --test
```

Успішний test-виклик друкує лише фіксований префікс і перевірений UUID-подібний ID Resend; звичайний alert друкує лише загальний статус. Не додавайте тестовий режим до backup timer. Після успішної ручної перевірки увімкніть таймер у межах погодженої активації:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now life-mp-backup-check.timer
systemctl list-timers life-mp-backup-check.timer
```

Це крок активації хоста, а не частина встановлення файлів у репозиторії. Не вмикайте timer як побічний ефект CI чи синтетичних тестів.

## Поточний стан і результати

Перевіряйте стан таймера та останнього запуску:

```sh
systemctl status life-mp-backup-check.timer
systemctl status life-mp-backup-check.service
journalctl -u life-mp-backup-check.service --since '2 days ago' --no-pager
```

Успішний запуск друкує компактний JSON зі статусом, UTC-датою і розмірами перевірених об'єктів. Помилка повертає ненульовий код і лише узагальнений рядок `backup check failed`; stderr AWS і дочірніх перевірок відкидається. Systemd після помилки запускає alert unit, який надсилає тільки фіксований український текст через HTTPS на Resend; response body, URL, адреси й API key не пишуться в журнал. Зберігайте журнал за чинною політикою, не додавайте в нього дампи, ciphertext чи секрети. Тести staging та alert є синтетичними: вони перевіряють виклики через mock і не доводять реальну доставку.

Перевірка працює за схемою fail-fast: якщо перевірка релізу не проходить, R2-запит не запускається. Якщо timer запустив перевірку до готовності файлу, змінився UTC-день, не збігся хеш, дескриптор недійсний, недоступний `pg_restore`/R2 або відсутня копія, запуск завершується помилкою. Визначте причину через дозволені журнали й стани сервісу. Не запускайте повтори як обхід, не змінюйте пін/endpoint/профіль наосліп і не змінюйте резервні копії. Після виправлення погодженого операційного дефекту наступний розкладений запуск повторить перевірку.

## Зупинення

Якщо потрібне зупинення автоматичних запусків, вимкніть timer через затверджену процедуру хоста. Не видаляйте backup-файли, стан одноразового маршруту, R2-об'єкти чи журнали. Відкат файлів unit-ів/скрипта також є зміною хоста; збережіть і звірте попередню конфігурацію до відновлення.
