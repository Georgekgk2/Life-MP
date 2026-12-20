# Монітор використання диска Life-MP

Systemd timer перевіряє заповнення root filesystem кожні 5 хвилин із випадковою затримкою до 30 секунд. Перевірка читає лише відсоток `df` для `/`. Вона надсилає один лист при кожній зміні рівня: 85%, 90% або 95%. Наприклад, перший запуск при 89% надсилає alert рівня 85%; наступний лист буде при 90% або вище. Після зниження нижче 85% надходить один лист про відновлення. Якщо використання знижується, але лишається вище порога, приходить лист зі зниженим рівнем.

Стан останнього рівня, який Resend прийняв, зберігається в `/var/lib/life-mp-disk-monitor/state.json` (`0600` у каталозі `0700`). Стан також зберігає pending-перехід та `Idempotency-Key` перед HTTP-запитом. Якщо лист прийнято, але запис фінального стану не вдався (наприклад, через ENOSPC), наступний запуск повторно використовує той самий ключ і payload. Якщо поточний usage перейшов в іншу смугу, pending-alert замінюється свіжим актуальним переходом; якщо usage повернувся до попереднього рівня, pending скасовується. Прийняття Resend не підтверджує доставку в поштову скриньку. Якщо Resend не прийняв повідомлення або мережа недоступна, процес робить до трьох спроб із затримками та не просуває рівень стану.

## Файли та передумови

Розгорніть ці файли на Linux хості лише після окремого погодженого встановлення:

| Репозиторій | Хост | Режим |
| --- | --- | --- |
| `infra/scripts/monitor-disk-usage.py` | `/usr/local/lib/life-mp/monitor-disk-usage.py` | `root:root`, `0755` |
| `infra/systemd/life-mp-disk-monitor.service` | `/etc/systemd/system/life-mp-disk-monitor.service` | `root:root`, `0644` |
| `infra/systemd/life-mp-disk-monitor.timer` | `/etc/systemd/system/life-mp-disk-monitor.timer` | `root:root`, `0644` |

Сервіс працює як наявний `life-mp-backup-check` без root, Docker або application credentials. `StateDirectory` створює окремий приватний каталог стану. Відправлення використовує той самий захищений `/etc/life-mp/backup-check-resend.json`, що й перевірка резервних копій: root systemd формує credential mount через `LoadCredential`. Скрипт приймає ACL-доступний `0440` файл лише за точного service credential path, root:root власника, `0550` каталогу, read-only mount, ACL xattr на обох об'єктах та доступності файлу для самого сервісу. Перелік ACL principal-ів покладається на системний контракт `LoadCredential`, а не читається вручну скриптом. Формат JSON — рівно `api_key`, `from`, `to`; адреси мають бути рядками з `@`. Не додавайте файл секретів до Git, команд, CI output або журналів.

## Перевірка та ввімкнення

Локальні тести працюють offline: Resend викликається тільки через mock. До ввімкнення на хості перевірте встановлені файли й unit-и:

```sh
sudo systemd-analyze verify /etc/systemd/system/life-mp-disk-monitor.service /etc/systemd/system/life-mp-disk-monitor.timer
sudo systemctl daemon-reload
sudo systemctl start life-mp-disk-monitor.service
sudo systemctl enable --now life-mp-disk-monitor.timer
systemctl list-timers life-mp-disk-monitor.timer
```

Увімкнення timer і перший запуск є змінами хоста, окремими від підготовки коду. Перший запуск при 89% має надіслати рівень 85%. Журнал містить лише usage/level/status або узагальнену помилку, не адресу, credential, HTTP body чи ключ.

## Контрольований перехід від housekeeping alert

`infra/scripts/housekeeping.sh` наразі має свій щотижневий email alert понад 85%. Його збережено, щоб не втратити чинне покриття до встановлення й перевірки timer на хості. Після того, як новий timer успішно відпрацює та власник погодить cutover, окремо оновіть/розгорніть housekeeping без старого email-шляху. До цього переходу можливий один дубль на тиждень.

## Діагностика

```sh
systemctl status life-mp-disk-monitor.timer
systemctl status life-mp-disk-monitor.service
journalctl -u life-mp-disk-monitor.service --since '1 day ago' --no-pager
```

Якщо Resend не прийняв лист, стан не просувається; дивіться наступний 5-хвилинний запуск. Якщо сервіс має failed state або timer довго не запускається, відповідальний інфраструктурний власник перевіряє `systemctl status`, `systemctl list-timers` і journal; окремий канал сповіщення для цього сервісу не налаштований. Не запускайте тестовий лист у звичайному сервісі та не додавайте `--test` до timer. Зниження нижче 85% генерує recovery-лист лише при переході з активного рівня.
