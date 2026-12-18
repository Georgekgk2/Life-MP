# Посібник: step-zero spike LiqPay sandbox

- **Статус:** виконано 2026-12-16 із sandbox-ключами (результати в §9); не бойові ключі, без змін у проді
- **Дата:** 2026-12-16
- **Власник:** технічний власник Life-MP + власник платформи (ключі LiqPay)
- **Пов'язані рішення:** [ADR 0015](../adr/0015-liqpay-payment-sandbox-adapter.md) §2.3 (step-zero spike), [COM-7](../decisions/open-questions.md)

## 1. Мета

Закрити три неперевірені факти перед будь-яким розглядом бойового ввімкнення LiqPay:

1. **Підпис:** чи приймає sandbox сервер підписання SHA1 (як офіційні SDK), і яким алгоритмом підписуються callback-и від сервера — SHA1 чи SHA3-256 (документація в прозі каже SHA3-256, код SDK і приклади — SHA1).
2. **Реєстрація hold:** чи приймає LiqPay `action:"hold"` серверно через `/api/request`, чи hold створюється лише браузерним POST на `/api/3/checkout` (наш `createPayment` зараз реєструє hold серверним запитом — це припущення, не факт).
3. **Callback:** повний набір полів реального sandbox-callback проти нашої `LiqpayCallbackSchema` (невідомі поля зараз відсікаються strip'ом — треба знати, чи не втрачаємо потрібні).

Окремо, у фазі B (розділ 8), — мапінг Medusa `session_id` ↔ merchant `order_id` у вебхуку.

Sandbox-ключі не рухають реальні гроші; режим визначається виключно префіксом ключів `sandbox_`.

## 2. Що потрібно від власника

1. У кабінеті мерчанта LiqPay (liqpay.ua) отримати **sandbox-пару ключів**: `public_key` і `private_key`, обидва з префіксом `sandbox_`.
2. Ключі існують **тільки** в локальних env змінних вашого середовища (розділ 3). Не вставляйте їх у git, чати, документи чи логи. Якщо ключ потрапив у лог — перегенеруйте пару в кабінеті.
3. Настановити `cloudflared` локально (або `ngrok`) для публічного HTTPS-тунелю на локальний слухач — LiqPay надсилає callback на `server_url`, який має бути публічно доступним.

## 3. Середовище

У корені чекауту репозиторію (після `pnpm install --frozen-lockfile && pnpm run build:packages`):

```bash
export LIQPAY_SANDBOX_PUBLIC_KEY="sandbox_..."
export LIQPAY_SANDBOX_PRIVATE_KEY="..."
```

Адаптер (`apps/commerce/src/services/liqpay-payment-adapter.ts`) жорстко відхиляє ключі без префікса `sandbox_` — це навмисний запобіжник, не баг.

## 4. Слухач callback (локально)

Збережіть як `spike-listener.py` (поза репозиторієм) і запустіть на порту 9999. Він пише метод, шлях, заголовки та тіло кожного POST у `spike-callback.log` і відповідає `200 ok`:

```python
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from datetime import datetime, timezone

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8", "replace")
        with open("spike-callback.log", "a", encoding="utf-8") as f:
            f.write(json.dumps({
                "at": datetime.now(timezone.utc).isoformat(),
                "path": self.path,
                "headers": dict(self.headers),
                "body": body,
            }, ensure_ascii=False) + "\n")
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, *args):
        pass

HTTPServer(("127.0.0.1", 9999), Handler).serve_forever()
```

```bash
python3 spike-listener.py &
cloudflared tunnel --url http://localhost:9999
# Запишіть виданий https://….trycloudflare.com — це SERVER_URL для кроків нижче.
export SPIKE_SERVER_URL="https://<tunnel-host>/callback"
```

Тунельні URL змінюються при кожному запуску — використовуйте лише для цього спайку.

## 5. Крок 1 — перевірка підписувача (`status` без платежу)

Збережіть як `spike-request.ts` у корені чекауту (не комітити) і запустіть: `pnpm exec tsx spike-request.ts`. Імпорти свідомо беруть офіційні хелпери нашого адаптера:

```ts
import {
  encodeLiqpayData,
  signLiqpayData,
  signLiqpayDataSha3,
} from "./apps/commerce/src/services/liqpay-payment-adapter";

const publicKey = process.env.LIQPAY_SANDBOX_PUBLIC_KEY!;
const privateKey = process.env.LIQPAY_SANDBOX_PRIVATE_KEY!;

async function liqpayAction(action: string, extra: Record<string, unknown>) {
  const data = encodeLiqpayData({
    version: 7,
    public_key: publicKey,
    action,
    ...extra,
  });
  const signature = signLiqpayData(data, privateKey); // SHA1, як офіційний SDK
  const res = await fetch("https://www.liqpay.ua/api/request", {
    method: "POST",
    body: new URLSearchParams({ data, signature }),
  });
  console.log(action, res.status, await res.text());
}

await liqpayAction("status", { order_id: "spike_probe_1" });
```

**Очікування:** JSON без `err_code: invalid_signature` / `err_signature` (відповідь `payment_not_found` для неіснуючого `order_id` — нормальна і підтверджує, що підпис прийнято).

> **Результат (2026-12-16):** SHA1 **відхилено** (`status=error, err_code=invalid_signature`); той самий запит із **SHA3-256** прийнято (`payment_not_found` для неіснуючого `order_id`). Отже, і транспортні запити (`/api/request`), і checkout-форма **вимагають SHA3-256**; SHA1 не використовувати для вихідних викликів.

**Якщо `invalid_signature`:** повторіть із `signLiqpayDataSha3` замість `signLiqpayData` і зафіксуйте, який алгоритм прийнято. Це і є відповідь на питання 1 щодо нашого підписання.

## 6. Крок 2 — hold через checkout (браузер)

Згенеруйте HTML-форму (той самий підписувач, `action: "hold"`, сума 1.00 UAH, `server_url` = ваш тунель):

```ts
import { writeFileSync } from "node:fs";
import {
  encodeLiqpayData,
  signLiqpayData,
} from "./apps/commerce/src/services/liqpay-payment-adapter";

const data = encodeLiqpayData({
  version: 7,
  public_key: process.env.LIQPAY_SANDBOX_PUBLIC_KEY!,
  action: "hold",
  amount: 1.0,
  currency: "UAH",
  description: "Life-MP spike hold test",
  order_id: "spike_hold_1",
  server_url: process.env.SPIKE_SERVER_URL!,
  result_url: process.env.SPIKE_SERVER_URL!,
});
const signature = signLiqpayData(data, process.env.LIQPAY_SANDBOX_PRIVATE_KEY!);
writeFileSync(
  "spike-checkout.html",
  `<form method="POST" action="https://www.liqpay.ua/api/3/checkout">
     <input type="hidden" name="data" value="${data}" />
     <input type="hidden" name="signature" value="${signature}" />
     <button type="submit">Pay with LiqPay (sandbox)</button>
   </form>`,
);
```

> **Результат і вимога (2026-12-16):** checkout-POST із підписом **SHA1** редіректить на `throw_error/?err_code=invalid_signature`; той самий POST із **SHA3-256** веде на реальну сторінку checkout (`/uk/checkout/checkout_...`, HTTP 200). Отже, checkout-форма **вимагає SHA3-256** (як і транспортні запити). Використовуйте `signLiqpayDataSha3` для формування `signature`.

Відкрийте `spike-checkout.html` у браузері, надішліть форму й оплатіть тестовою карткою sandbox:

- успіх: `4242 4242 4242 4242`
- успіх + 3DS: `4000 0000 0000 3063`
- відмова: `4000 0000 0000 0002`

Термін дії — будь-який майбутній, CVV — будь-які 3 цифри.

**Зафіксувати:** callback у `spike-callback.log` (очікується `status: "hold_wait"`); потім звірити підпис отриманого callback обома алгоритмами:

```ts
import {
  signLiqpayData,
  signLiqpayDataSha3,
} from "./apps/commerce/src/services/liqpay-payment-adapter";

const matches = (data: string, signature: string, priv: string) => ({
  sha1: signLiqpayData(data, priv) === signature,
  sha3_256: signLiqpayDataSha3(data, priv) === signature,
});
// Викличте з даними data/signature саме з перехопленого callback.
```

Це відповідає на питання 1 щодо серверного підпису та дає повний набір полів для питання 3: звірте ключі callback із `LiqpayCallbackSchema` — усі невживані адптером поля або потраплять у strip (зафіксуйте список), або schema треба розширити до спайку ввімкнення.

## 7. Кроки 3–4 — `hold_completion`, `refund`, серверний hold

Тим самим скриптом із кроку 5 (`liqpayAction`), після `hold_wait`:

```ts
await liqpayAction("hold_completion", {
  order_id: "spike_hold_1",
  amount: 1.0,
});
await liqpayAction("refund", { order_id: "spike_hold_1", amount: 0.5 });
```

Зафіксувати: статус-відповіді, `err_code` за наявності, семантику `wait_amount` у відповіді refund саме в sandbox.

Окремо (питання 2): серверний hold без браузера — той самий `hold` через `/api/request` із тими самими параметрами, що в кроці 6. Якщо сервер відхиляє (помилка/невідома дія), висновок: hold створюється лише браузерним checkout POST, і `createPayment` в адаптері має реєструвати платіж інакше (return checkout payload без серверної реєстрації).

## 8. Фаза B — зіставлення Medusa session id

Фазу B перевірено локально 16.12.2026. Стандартні Store API маршрути `/store/carts*` і `/store/payment-collections*` вимкнені за дизайном у `apps/commerce/src/api/middlewares.ts`, тому перевірка використовувала локальний Medusa payment-session flow; тестовий мережевий callback через тунель не проводився.

Для `initiatePayment` джерелом LiqPay `order_id` є **лише** внутрішній `data.session_id`, який Medusa додає після spread caller data. `context.idempotency_key` необов'язковий і caller-overridable, тому його не можна використовувати як session id. Якщо `data.session_id` відсутній або некоректний, провайдер повинен відхилити виклик до створення invoice; випадковий fallback заборонений, бо webhook не зміг би зіставити його із сесією.

Поточний локальний регресійний тест перевіряє три властивості: session id передається в `order_id`; навіть підроблений caller `idempotency_key` не змінює його; пропущений/порожній session id не створює invoice і не викликає transport. Webhook повертає той самий `order_id` як `session_id`.

Для повторного end-to-end sandbox-прогону можна підняти commerce із sandbox env:

```bash
LIQPAY_SANDBOX_PUBLIC_KEY=... LIQPAY_SANDBOX_PRIVATE_KEY=... \
LIQPAY_SERVER_URL="https://<tunnel-host>/hooks/payment/liqpay_sandbox" \
DATABASE_URL=... pnpm --filter @life/commerce dev   # порт 9000
```

Тунель у цьому режимі: `cloudflared tunnel --url http://localhost:9000`.

**Інші результати локального прогону 16.12.2026:**

- `cloudflared` тунель не використовувався: callback подавався локально з LiqPay-подібним payload і SHA3-підписом. Реальну доставку callback від LiqPay через тунель ще не перевірено.
- Webhook шлях — `/hooks/payment/liqpay_sandbox`; `/hooks/payment/pp_liqpay_sandbox` подвоює префікс провайдера і не знаходить його.
- `sender_card_country` у callback має бути рядком: числове `804` відхиляється схемою (400), рядкове проходить.
- Не додавайте тимчасовий `console.log` з payment input: сесійні дані не слід записувати в логи.

## 9. Таблиця фіксації результатів

Заповнити за підсумками (у власний робочий нотатник; у репозиторій — лише редаговані підсумки без PII та ключів):

**Спайк виконано 2026-12-16 із реальними `sandbox_`-ключами** (лише статуси/`err_code`; без ключів, PII та даних карток):

| #   | Питання                                | Очікування               | Факт (статус / err_code)                                                                                                                                                                                                                                                                                                                                                       | Висновок для коду                                                                                                                                                 |
| --- | -------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1a  | Підписувач SHA1 прийнято сервером      | Без `invalid_signature`  | **Відхилено**: `status=error, err_code=invalid_signature`. Той самий запит SHA3-256 — прийнято (`payment_not_found`)                                                                                                                                                                                                                                                           | Підписувати всі вихідні запити SHA3-256                                                                                                                           |
| 1b  | Callback підписано SHA1 чи SHA3-256    | Один із двох збігається  | **SHA3-256** (44-символьний base64); SHA1 не збігається                                                                                                                                                                                                                                                                                                                        | Верифікація спершу SHA3-256; SHA1 лишається tolerant dual-accept                                                                                                  |
| 2   | Серверний hold через `/api/request`    | `hold_wait` або відмова  | **Відмова**: `status=failure, err_code=err_missing, key=card`                                                                                                                                                                                                                                                                                                                  | Прибрати серверну hold-реєстрацію; hold лише браузерним checkout POST                                                                                             |
| 3   | Повний набір полів callback            | Список полів поза schema | **37 полів**; відсутні `err_code`, `wait_amount`, `sender_phone`, `card_token`, `sender_email`                                                                                                                                                                                                                                                                                 | Додати типізовані поля (`language`, `mpi_eci`, `agent_commission` тощо) до схеми                                                                                  |
| 4   | `hold_completion` + частковий `refund` | Статуси та `wait_amount` | `hold_completion` -> `200 {action:"hold", status:"success"}`; `refund` 0.5 -> `200 {status:"reversed", wait_amount:true, result:"ok"}` (`wait_amount` — boolean)                                                                                                                                                                                                               | Розширити `LiqpayActionResponseSchema` (`wait_amount` boolean/number, `result`)                                                                                   |
| 5   | (Фаза B) session ↔ order_id            | Збіг або reconciliation  | **Фаза B виконано 16.12.2026 локально.** Medusa `payment_session.id` іде в `data.session_id`; провайдер передає його як LiqPay `order_id`, а `getWebhookActionAndData` повертає той самий `session_id`. Регресійний тест перевіряє, що caller-overridden `context.idempotency_key` не впливає на mapping, а відсутній session id завершується fail-closed до transport/ledger. | Mapping 1:1 закодовано за внутрішнім Medusa session id; реальну доставку callback через tunnel не перевіряли. `authorizePayment` додатково звіряє LiqPay `status` |

## 10. Після спайку

1. Оновити ADR 0015 §2.3: фактичний алгоритм(и) підпису сервера, прийнятий підписувачем алгоритм, шлях реєстрації hold, перелік полів callback.
2. За потреби: виправити signer/verifier, доповнити `LiqpayCallbackSchema`, змінити `createPayment` (реєстрація hold).
3. Прогнати commerce-тести адаптера; сирі логи callback у репозиторій не класти (містять `sender_*` PII) — лише редаговані підсумки з таблиці вище.
4. COM-7 лишається «кандидат обрано»: бойове ввімкнення і далі заблоковано COM-1/COM-2/COM-3 та окремим GO власника; `allow_live_payment_gateway` не змінювати в межах спайку.

## 11. Безпека

- Ключі — тільки в env локальних процесів; жодних ключів у git, комітах, логах, скриншотах.
- Sandbox-пара не рухає реальні гроші, але її витік у логи спайку = перегенерація пари в кабінеті LiqPay після завершення.
- Callback-логи містять PII (`sender_phone`, маска картки, IP) — не публікувати сирими; у підсумки переносити лише назви полів і статуси.
