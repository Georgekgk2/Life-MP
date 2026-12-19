/**
 * IT services the site operator (ФОП) sells and accepts payment for through
 * its acquiring merchant. These are the operator's own services (MCC 7372,
 * КВЕД 63.11), not marketplace listings of third-party artisans.
 *
 * The bank checks this list against the merchant application, so every
 * entry must be a real, currently offered service with its real price.
 */
export type OperatorService = Readonly<{
  /** Stable slug, used as the HTML anchor id. Lowercase latin and dashes. */
  id: string;
  /** Short service name, in Ukrainian. */
  name: string;
  /** One or two sentences: what the client gets. */
  description: string;
  /** Price in whole hryvnias (UAH): the amount the client pays. */
  priceUah: number;
  /** What the price covers, e.g. "за проєкт", "за місяць", "за годину". */
  unit: string;
  /** True when priceUah is a starting price ("від"), set by project scope. */
  priceFrom?: boolean;
}>;

const uahFormatter = new Intl.NumberFormat("uk-UA", {
  maximumFractionDigits: 0,
});

/** Formats whole hryvnias as "12 000 ₴". */
export function formatUah(amount: number): string {
  return `${uahFormatter.format(amount)} ₴`;
}

/**
 * Prices are approximate (owner-approved, 2026-12-19), based on the
 * operator's existing contracts and Ukrainian market rates. Client names,
 * contract amounts and project details stay out of this repository and page:
 * the contracts make them confidential.
 */
export const operatorServices: readonly OperatorService[] = [
  {
    id: "ai-system-implementation",
    name: "Впровадження локальної AI-системи аналітики під ключ",
    description:
      "Адаптація, інтеграція та запуск AI-системи в інфраструктурі клієнта: обстеження, підготовка даних, налаштування модулів, тестування, навчання користувачів і введення в експлуатацію. Моделі працюють локально, без передачі даних у хмару.",
    priceUah: 250000,
    unit: "за проєкт",
    priceFrom: true,
  },
  {
    id: "analytics-module",
    name: "Розробка модуля аналітики або прогнозування",
    description:
      "Окремий модуль для наявної системи: відповіді на запити з графіками й таблицями, прогноз продажів, аналіз складу, моделювання бізнес-сценаріїв або база знань.",
    priceUah: 45000,
    unit: "за модуль",
    priceFrom: true,
  },
  {
    id: "discovery",
    name: "Обстеження та технічне завдання",
    description:
      "Аналіз процесів і джерел даних, погодження вимог, критеріїв приймання та календарного плану робіт.",
    priceUah: 20000,
    unit: "за обстеження",
  },
  {
    id: "support",
    name: "Технічна підтримка та супровід системи",
    description:
      "Моніторинг, оновлення компонентів і моделей, адміністрування та консультації після приймання робіт.",
    priceUah: 15000,
    unit: "за місяць",
  },
  {
    id: "development-hour",
    name: "Розробка та доопрацювання програмного забезпечення",
    description:
      "Доопрацювання функцій, інтеграції з джерелами даних і виправлення поза гарантійним обсягом.",
    priceUah: 1200,
    unit: "за годину",
  },
  {
    id: "training",
    name: "Навчання користувачів і адміністраторів",
    description:
      "Практичне заняття з роботи із системою для користувачів або адміністраторів клієнта.",
    priceUah: 8000,
    unit: "за день навчання",
  },
];
