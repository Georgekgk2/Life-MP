import type {
  Category,
  CharityProject,
  Event as StorefrontEvent,
  Partner,
  Person,
  Story,
} from "@life/types";

import type {
  ArtisanServiceFormat,
  ArtisanServiceParticipation,
  ArtisanServicePriceUnit,
} from "@/schema/artisan-cabinet";
import { vendorCategoryOptions } from "@/schema/vendor-product";

/** All 12 canonical vendor categories (see schema/vendor-product.ts). */
export type DemoCategorySlug = (typeof vendorCategoryOptions)[number]["value"];

/**
 * Demo fixture listing shape. Mirrors the real listing fields the demo
 * card/detail components read (`listing_type`, `duration`,
 * `service_formats`, `service_participation`, participant bounds,
 * `price_unit`) so demo services render through the same display helpers
 * as real listings. Kept storefront-local: `@life/types` is not extended.
 */
export type DemoFixtureProduct = Readonly<{
  id: string;
  slug: string;
  categorySlug: DemoCategorySlug;
  name: string;
  description: string;
  priceUah: number;
  imageSrc?: string | undefined;
  availability: "demo-only";
  listing_type: "product" | "service";
  duration?: string | undefined;
  service_formats?: readonly ArtisanServiceFormat[] | undefined;
  service_participation?: readonly ArtisanServiceParticipation[] | undefined;
  min_participants?: number | null | undefined;
  max_participants?: number | null | undefined;
  price_unit?: ArtisanServicePriceUnit | undefined;
}>;

export const categories = [
  {
    id: "category-odiah",
    slug: "odiah",
    name: "Одяг і аксесуари",
    description: "Речі для повсякденних моментів і демонстрації каталогу.",
    imageSrc: "/images/categories/category-odiah.webp",
  },
  {
    id: "category-dim",
    slug: "dim",
    name: "Дім і затишок",
    description: "Невеликі предмети для теплих домашніх ритуалів.",
    imageSrc: "/images/categories/category-dim.webp",
  },
  {
    id: "category-knyhy",
    slug: "knyhy",
    name: "Книги й читання",
    description: "Видання та нотатки для спокійного читання.",
    imageSrc: "/images/categories/category-knyhy.webp",
  },
  {
    id: "category-kanzeliariia",
    slug: "kanzeliariia",
    name: "Канцелярія",
    description: "Прості інструменти для записів і творчих задумів.",
    imageSrc: "/images/categories/category-kanzeliariia.webp",
  },
  {
    id: "category-podarunky",
    slug: "podarunky",
    name: "Подарунки",
    description: "Знаки уваги для близьких у межах демо-вітрини.",
    imageSrc: "/images/categories/category-podarunky.webp",
  },
  {
    id: "category-maisteria",
    slug: "maisteria",
    name: "Майстерня",
    description: "Матеріали для спільних творчих занять.",
    imageSrc: "/images/categories/category-maisteria.webp",
  },
] as const satisfies readonly Category[];

export const products = [
  {
    id: "product-futbolka-svitlo",
    slug: "futbolka-svitlo",
    imageSrc: "/images/products/futbolka-svitlo.webp",
    categorySlug: "odiah",
    name: "Футболка «Світло»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 680,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-shoper-razom",
    slug: "shoper-razom",
    imageSrc: "/images/products/shoper-razom.webp",
    categorySlug: "odiah",
    name: "Шопер «Разом»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 390,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-chashka-ranok",
    slug: "chashka-ranok",
    imageSrc: "/images/products/chashka-ranok.webp",
    categorySlug: "dim",
    name: "Чашка «Ранок»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 320,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-svichka-vechir",
    slug: "svichka-vechir",
    imageSrc: "/images/products/svichka-vechir.webp",
    categorySlug: "dim",
    name: "Свічка «Вечір»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 260,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-notatnyk-istorii",
    slug: "notatnyk-istorii",
    imageSrc: "/images/products/notatnyk-istorii.webp",
    categorySlug: "knyhy",
    name: "Нотатник «Історії»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 240,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-zbirka-opovidan",
    slug: "zbirka-opovidan",
    imageSrc: "/images/products/zbirka-opovidan.webp",
    categorySlug: "knyhy",
    name: "Збірка оповідань «Поруч»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 310,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-olivtsi-kolir",
    slug: "olivtsi-kolir",
    imageSrc: "/images/products/nabir-oliva.webp",
    categorySlug: "kanzeliariia",
    name: "Набір олівців «Колір»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 180,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-zakladka-hvylya",
    slug: "zakladka-hvylya",
    imageSrc: "/images/products/zakladka-hvylya.webp",
    categorySlug: "kanzeliariia",
    name: "Закладка «Хвиля»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 120,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-lystivka-teplo",
    slug: "lystivka-teplo",
    imageSrc: "/images/products/lystivka-teplo.webp",
    categorySlug: "podarunky",
    name: "Листівка «Тепло»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 90,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-nabor-podarunok",
    slug: "nabor-podarunok",
    imageSrc: "/images/products/plate-berehynia.webp",
    categorySlug: "podarunky",
    name: "Подарунковий набір «Добрий знак»",
    description:
      "Демонстраційний зразок крафтового набору для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 450,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-nabor-tvorchist",
    slug: "nabor-tvorchist",
    imageSrc: "/images/products/nabor-tvorchist.webp",
    categorySlug: "maisteria",
    name: "Набір для творчості «Разом»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 520,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-plakat-spilnota",
    slug: "plakat-spilnota",
    imageSrc: "/images/products/plakat-spilnota.webp",
    categorySlug: "maisteria",
    name: "Плакат «Спільнота»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 210,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-balzam-lipa",
    slug: "balzam-lipa",
    imageSrc: "/images/products/traviany-chai.webp",
    categorySlug: "krasa-i-dohliad",
    name: "Бальзам для рук «Липа»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне. Склад: олії та рослинний віск.",
    priceUah: 140,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-mylo-travy",
    slug: "mylo-travy",
    imageSrc: "/images/products/nabir-oliva.webp",
    categorySlug: "krasa-i-dohliad",
    name: "Мило «Трави»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне. Склад: рослинні олії, трави; алергени: слідові кількості ефірних олій.",
    priceUah: 120,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-strichka-roztiazhky",
    slug: "strichka-roztiazhky",
    imageSrc: "/images/products/shoper-razom.webp",
    categorySlug: "tilesni-praktyky",
    name: "Стрічка для розтяжки «Ранок»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 190,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-kilimok-korok",
    slug: "kilimok-korok",
    imageSrc: "/images/products/plakat-spilnota.webp",
    categorySlug: "tilesni-praktyky",
    name: "Килимок для занять «Корок»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 620,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-med-lypa",
    slug: "med-lypa",
    imageSrc: "/images/products/med-lypa.webp",
    categorySlug: "yizha-i-smakolyky",
    name: "Мед липовий",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне. Склад: мед липовий. Алергени: продукти бджільництва; не вживати за індивідуальної непереносимості.",
    priceUah: 220,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-zbir-traviany",
    slug: "zbir-traviany",
    imageSrc: "/images/products/traviany-chai.webp",
    categorySlug: "yizha-i-smakolyky",
    name: "Трав’яний збір «Карпати»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне. Склад: чебрець, м’ята, квіти липи. Алергени: може містити сліди пилку.",
    priceUah: 160,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-svichka-sosnova",
    slug: "svichka-sosnova",
    imageSrc: "/images/products/svichka-vechir.webp",
    categorySlug: "svichky-i-aromaty",
    name: "Свічка «Соснова»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 240,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-dyfuzor-luh",
    slug: "dyfuzor-luh",
    imageSrc: "/images/products/traviany-chai.webp",
    categorySlug: "svichky-i-aromaty",
    name: "Дифузор «Луг»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне. Пахощі трав лугу у скляному флаконі.",
    priceUah: 340,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-vaza-glina",
    slug: "vaza-glina",
    imageSrc: "/images/products/keramichna-vaza.webp",
    categorySlug: "keramika-i-posud",
    name: "Ваза «Глина»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 480,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-myska-rankova",
    slug: "myska-rankova",
    imageSrc: "/images/products/dereviana-taril.webp",
    categorySlug: "keramika-i-posud",
    name: "Миска «Ранкова»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 260,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-braslet-dub",
    slug: "braslet-dub",
    imageSrc: "/images/products/dereviana-taril.webp",
    categorySlug: "prykrasy",
    name: "Браслет «Дуб»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 290,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "product-kulon-kolo",
    slug: "kulon-kolo",
    imageSrc: "/images/products/keramichna-vaza.webp",
    categorySlug: "prykrasy",
    name: "Кулон «Коло»",
    description:
      "Демо-товар для перегляду структури каталогу; оформлення замовлення недоступне.",
    priceUah: 320,
    availability: "demo-only",
    listing_type: "product",
  },
  {
    id: "service-poshyttia-sumky",
    slug: "poshyttia-sumky",
    imageSrc: "/images/products/shoper-razom.webp",
    categorySlug: "odiah",
    name: "Консультація з пошиття простої сумки",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Формат: онлайн-розмова про тканину, викрійку й послідовність пошиття.",
    priceUah: 300,
    availability: "demo-only",
    listing_type: "service",
    duration: "60 хвилин",
    service_formats: ["online"],
    service_participation: ["individual"],
    price_unit: "per_session",
  },
  {
    id: "service-upsyklinh-shoper",
    slug: "upsyklinh-shoper",
    imageSrc: "/images/products/futbolka-svitlo.webp",
    categorySlug: "odiah",
    name: "Апсайклінг тканин: шопер у сумку",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Майстерня показує, як поновити шопер і перетворити його на зручну сумку.",
    priceUah: 250,
    availability: "demo-only",
    listing_type: "service",
    duration: "90 хвилин",
    service_formats: ["offline_studio"],
    service_participation: ["individual"],
    price_unit: "per_session",
  },
  {
    id: "service-tekstyl-prynt",
    slug: "tekstyl-prynt",
    imageSrc: "/images/products/rushnyk-polissia.webp",
    categorySlug: "dim",
    name: "Майстер-клас: серветка з рослинним принтом",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Учасники створюють серветку з відбитками листя у майстерні.",
    priceUah: 450,
    availability: "demo-only",
    listing_type: "service",
    duration: "2 години",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 8,
    price_unit: "per_person",
  },
  {
    id: "service-kutochok-chytannia",
    slug: "kutochok-chytannia",
    imageSrc: "/images/products/chashka-ranok.webp",
    categorySlug: "dim",
    name: "Консультація: куточок для читання вдома",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Онлайн-розмова про світло, сидіння та текстиль для тихого місця вдома.",
    priceUah: 200,
    availability: "demo-only",
    listing_type: "service",
    duration: "45 хвилин",
    service_formats: ["online"],
    service_participation: ["individual"],
    price_unit: "per_session",
  },
  {
    id: "service-klub-chytannia",
    slug: "klub-chytannia",
    imageSrc: "/images/products/zbirka-opovidan.webp",
    categorySlug: "knyhy",
    name: "Клуб тихого читання: вибір текстів",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Вечірня онлайн-зустріч: спільне читання коротких оповідань і обмін враженнями.",
    priceUah: 150,
    availability: "demo-only",
    listing_type: "service",
    duration: "90 хвилин",
    service_formats: ["online"],
    service_participation: ["group"],
    min_participants: 6,
    max_participants: 12,
    price_unit: "per_person",
  },
  {
    id: "service-majsteria-prozy",
    slug: "majsteria-prozy",
    imageSrc: "/images/products/notatnyk-istorii.webp",
    categorySlug: "knyhy",
    name: "Майстерня короткої прози: перша історія",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Практичне заняття: структура короткої історії та перший чернетковий текст.",
    priceUah: 350,
    availability: "demo-only",
    listing_type: "service",
    duration: "2 години",
    service_formats: ["online", "offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 10,
    price_unit: "per_person",
  },
  {
    id: "service-sketsh-lystivky",
    slug: "sketsh-lystivky",
    imageSrc: "/images/products/nabir-oliva.webp",
    categorySlug: "kanzeliariia",
    name: "Скетч-листівки аквареллю: міні-урок",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Коротке заняття з простих акварельних листівок для початківців.",
    priceUah: 280,
    availability: "demo-only",
    listing_type: "service",
    duration: "75 хвилин",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 8,
    price_unit: "per_person",
  },
  {
    id: "service-notatnyk-paliturka",
    slug: "notatnyk-paliturka",
    imageSrc: "/images/products/notatnyk-istorii.webp",
    categorySlug: "kanzeliariia",
    name: "Нотатник своїми руками: проста палітурка",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Учасники шиють невеликий нотатник із крафтового паперу.",
    priceUah: 420,
    availability: "demo-only",
    listing_type: "service",
    duration: "2 години",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 3,
    max_participants: 6,
    price_unit: "per_person",
  },
  {
    id: "service-lystivky-sviata",
    slug: "lystivky-sviata",
    imageSrc: "/images/products/lystivka-teplo.webp",
    categorySlug: "podarunky",
    name: "Майстерня листівок до свят",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Створення паперових листівок із простими орнаментами.",
    priceUah: 320,
    availability: "demo-only",
    listing_type: "service",
    duration: "90 хвилин",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 10,
    price_unit: "per_person",
  },
  {
    id: "service-pakuvannia-podarunkiv",
    slug: "pakuvannia-podarunkiv",
    imageSrc: "/images/products/plate-berehynia.webp",
    categorySlug: "podarunky",
    name: "Оформлення крафт-подарунка",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Показ пакування крафтовим папером, стрічками та сухоцвітами.",
    priceUah: 180,
    availability: "demo-only",
    listing_type: "service",
    duration: "45 хвилин",
    service_formats: ["offline_studio"],
    service_participation: ["individual"],
    price_unit: "per_session",
  },
  {
    id: "service-vidkryta-hlyna",
    slug: "vidkryta-hlyna",
    imageSrc: "/images/products/nabor-tvorchist.webp",
    categorySlug: "maisteria",
    name: "Відкрита майстерня: робота з глиною",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Знайомство з глиною та ліпленням простих форм у майстерні.",
    priceUah: 500,
    availability: "demo-only",
    listing_type: "service",
    duration: "2,5 години",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 6,
    price_unit: "per_person",
  },
  {
    id: "service-roslynni-barvnyky",
    slug: "roslynni-barvnyky",
    imageSrc: "/images/products/rushnyk-polissia.webp",
    categorySlug: "maisteria",
    name: "Вступ до рослинних барвників",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Лекція та пробні зразки тканин із природними барвниками.",
    priceUah: 380,
    availability: "demo-only",
    listing_type: "service",
    duration: "2 години",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 8,
    price_unit: "per_person",
  },
  {
    id: "service-kosmetyka-znajomstvo",
    slug: "kosmetyka-znajomstvo",
    imageSrc: "/images/products/traviany-chai.webp",
    categorySlug: "krasa-i-dohliad",
    name: "Знайомство з натуральною косметикою: збір трав",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Онлайн-зустріч про трави для домашніх косметичних рецептів і правила безпеки.",
    priceUah: 250,
    availability: "demo-only",
    listing_type: "service",
    duration: "60 хвилин",
    service_formats: ["online"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 10,
    price_unit: "per_person",
  },
  {
    id: "service-balzam-maisteria",
    slug: "balzam-maisteria",
    imageSrc: "/images/products/svichka-vechir.webp",
    categorySlug: "krasa-i-dohliad",
    name: "Майстерня бальзаму: змішування інгредієнтів",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Практичне заняття зі змішування базових олій і воску для власного бальзаму.",
    priceUah: 420,
    availability: "demo-only",
    listing_type: "service",
    duration: "90 хвилин",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 3,
    max_participants: 6,
    price_unit: "per_person",
  },
  {
    id: "service-rankova-roztiazhka",
    slug: "rankova-roztiazhka",
    imageSrc: "/images/products/plakat-spilnota.webp",
    categorySlug: "tilesni-praktyky",
    name: "Ранкова розтяжка у малому гурті",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Коротке групове заняття з м’якими руховими вправами та знайомством із форматом.",
    priceUah: 200,
    availability: "demo-only",
    listing_type: "service",
    duration: "45 хвилин",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 3,
    max_participants: 6,
    price_unit: "per_person",
  },
  {
    id: "service-rukhova-gimnastyka",
    slug: "rukhova-gimnastyka",
    imageSrc: "/images/products/shoper-razom.webp",
    categorySlug: "tilesni-praktyky",
    name: "Індивідуальне заняття з рухової гімнастики",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Індивідуальне заняття з базовими вправами на увагу до дихання та постави.",
    priceUah: 350,
    availability: "demo-only",
    listing_type: "service",
    duration: "60 хвилин",
    service_formats: ["offline_studio", "on_site"],
    service_participation: ["individual"],
    price_unit: "per_session",
  },
  {
    id: "service-degustatsiia-smakolykiv",
    slug: "degustatsiia-smakolykiv",
    imageSrc: "/images/products/med-lypa.webp",
    categorySlug: "yizha-i-smakolyky",
    name: "Дегустація крафтових смаколиків",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Склад і алергени кожного смаколика озвучують перед дегустацією; зустріч знайомить із виробниками.",
    priceUah: 280,
    availability: "demo-only",
    listing_type: "service",
    duration: "60 хвилин",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 10,
    price_unit: "per_person",
  },
  {
    id: "service-traviany-buket",
    slug: "traviany-buket",
    imageSrc: "/images/products/traviany-chai.webp",
    categorySlug: "yizha-i-smakolyky",
    name: "Майстерня трав’яного збору для чаю",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Склад: чебрець, м’ята, квіти липи. Алергени: може містити сліди пилку. Учасники складають власний букет.",
    priceUah: 340,
    availability: "demo-only",
    listing_type: "service",
    duration: "90 хвилин",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 8,
    price_unit: "per_person",
  },
  {
    id: "service-lyttia-svichky",
    slug: "lyttia-svichky",
    imageSrc: "/images/products/svichka-vechir.webp",
    categorySlug: "svichky-i-aromaty",
    name: "Лиття соєвої свічки: базовий майстер-клас",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Практичне заняття з лиття простої свічки та вибору аромату.",
    priceUah: 450,
    availability: "demo-only",
    listing_type: "service",
    duration: "2 години",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 8,
    price_unit: "per_person",
  },
  {
    id: "service-aromasumishi",
    slug: "aromasumishi",
    imageSrc: "/images/products/traviany-chai.webp",
    categorySlug: "svichky-i-aromaty",
    name: "Аромасуміші для дому: складання композицій",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Заняття зі складання простих ароматних композицій із трав і ефірних олій.",
    priceUah: 320,
    availability: "demo-only",
    listing_type: "service",
    duration: "90 хвилин",
    service_formats: ["online", "offline_studio"],
    service_participation: ["group"],
    min_participants: 3,
    max_participants: 8,
    price_unit: "per_person",
  },
  {
    id: "service-goncharstvo-chashka",
    slug: "goncharstvo-chashka",
    imageSrc: "/images/products/chashka-ranok.webp",
    categorySlug: "keramika-i-posud",
    name: "Гончарство для початківців: перша чашка",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Заняття на гончарному колі: формування першої чашки.",
    priceUah: 550,
    availability: "demo-only",
    listing_type: "service",
    duration: "2 години",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 6,
    price_unit: "per_person",
  },
  {
    id: "service-rozpys-tarilky",
    slug: "rozpys-tarilky",
    imageSrc: "/images/products/dereviana-taril.webp",
    categorySlug: "keramika-i-posud",
    name: "Розпис глиняної тарілки в майстерні",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Майстер-клас із розпису готової глиняної тарілки рослинними орнаментами.",
    priceUah: 480,
    availability: "demo-only",
    listing_type: "service",
    duration: "90 хвилин",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 4,
    max_participants: 8,
    price_unit: "per_person",
  },
  {
    id: "service-kulon-glyna",
    slug: "kulon-glyna",
    imageSrc: "/images/products/keramichna-vaza.webp",
    categorySlug: "prykrasy",
    name: "Кулон із полімерної глини: майстер-клас",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Створення простого кулона з полімерної глини у майстерні.",
    priceUah: 520,
    availability: "demo-only",
    listing_type: "service",
    duration: "2 години",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 3,
    max_participants: 6,
    price_unit: "per_person",
  },
  {
    id: "service-braslet-derevo",
    slug: "braslet-derevo",
    imageSrc: "/images/products/dereviana-taril.webp",
    categorySlug: "prykrasy",
    name: "Браслет із дерева: обробка матеріалу",
    description:
      "Демо-послуга для перегляду структури вітрини; запис і оплата недоступні. Заняття з обробки дерев’яної заготовки та складання браслета.",
    priceUah: 460,
    availability: "demo-only",
    listing_type: "service",
    duration: "2 години",
    service_formats: ["offline_studio"],
    service_participation: ["group"],
    min_participants: 3,
    max_participants: 6,
    price_unit: "per_person",
  },
] as const satisfies readonly DemoFixtureProduct[];

type ProductSlug = (typeof products)[number]["slug"];

export const people = [
  {
    id: "person-olena",
    slug: "olena",
    imageSrc: "/images/people/person-olena.webp",
    name: "Олена",
    role: "Авторка майстерні",
    description:
      "Вигадана учасниця демо-спільноти, яка ділиться ідеями для читання.",
    region: "Київ",
    featuredProductSlugs: [
      "notatnyk-istorii",
      "zbirka-opovidan",
      "klub-chytannia",
      "majsteria-prozy",
    ],
  },
  {
    id: "person-marko",
    slug: "marko",
    imageSrc: "/images/people/person-marko.webp",
    name: "Марко",
    role: "Куратор творчих занять",
    description:
      "Вигаданий учасник демо-спільноти, який збирає прості творчі формати.",
    region: "Полтавщина",
    featuredProductSlugs: [
      "olivtsi-kolir",
      "nabor-tvorchist",
      "sketsh-lystivky",
      "notatnyk-paliturka",
    ],
  },
  {
    id: "person-solomiia",
    slug: "solomiia",
    imageSrc: "/images/people/person-solomiia.webp",
    name: "Соломія",
    role: "Редакторка історій",
    description:
      "Вигадана учасниця демо-спільноти, яка допомагає оформлювати короткі оповіді.",
    region: "Львів",
    featuredProductSlugs: [
      "chashka-ranok",
      "svichka-vechir",
      "zakladka-hvylya",
      "kutochok-chytannia",
      "svichka-sosnova",
    ],
  },
  {
    id: "person-taras",
    slug: "taras",
    name: "Тарас",
    role: "Ведучий відкритих зустрічей",
    description:
      "Вигаданий учасник демо-спільноти, який запрошує до неквапливого діалогу.",
    region: "Карпати",
    featuredProductSlugs: [
      "futbolka-svitlo",
      "plakat-spilnota",
      "lyttia-svichky",
      "dyfuzor-luh",
    ],
  },
  {
    id: "person-nadiia",
    slug: "nadiia",
    name: "Надія",
    role: "Координаторка добрих ініціатив",
    description:
      "Вигадана учасниця демо-спільноти, яка поєднує партнерські ідеї та творчість.",
    region: "Поділля",
    featuredProductSlugs: [
      "shoper-razom",
      "lystivka-teplo",
      "nabor-podarunok",
      "lystivky-sviata",
      "pakuvannia-podarunkiv",
    ],
  },
  {
    id: "person-oksana",
    slug: "oksana",
    name: "Оксана",
    role: "Майстриня кераміки",
    description:
      "Вигадана учасниця демо-спільноти, яка веде заняття з глиною для початківців.",
    region: "Київ",
    featuredProductSlugs: [
      "vaza-glina",
      "myska-rankova",
      "goncharstvo-chashka",
      "rozpys-tarilky",
      "vidkryta-hlyna",
    ],
  },
  {
    id: "person-bohdan",
    slug: "bohdan",
    imageSrc: "/images/people/person-pavlo.webp",
    name: "Богдан",
    role: "Майстер із дерева та тканин",
    description:
      "Вигаданий учасник демо-спільноти, який показує роботу з деревом і рослинними принтами.",
    region: "Львів",
    featuredProductSlugs: [
      "braslet-dub",
      "braslet-derevo",
      "roslynni-barvnyky",
      "tekstyl-prynt",
    ],
  },
  {
    id: "person-mariia",
    slug: "mariia",
    name: "Марія",
    role: "Авторка трав’яних зборів",
    description:
      "Вигадана учасниця демо-спільноти, яка складає трав’яні збори та знайомить із крафтовими смаколиками.",
    region: "Полтавщина",
    featuredProductSlugs: [
      "med-lypa",
      "zbir-traviany",
      "degustatsiia-smakolykiv",
      "traviany-buket",
      "aromasumishi",
      "balzam-lipa",
      "mylo-travy",
      "balzam-maisteria",
    ],
  },
  {
    id: "person-yurii",
    slug: "yurii",
    imageSrc: "/images/people/person-yaroslav.webp",
    name: "Юрій",
    role: "Майстер прикрас",
    description:
      "Вигаданий учасник демо-спільноти, який створює прості прикраси та допомагає перешивати тканини.",
    region: "Слобожанщина",
    featuredProductSlugs: [
      "kulon-kolo",
      "kulon-glyna",
      "poshyttia-sumky",
      "upsyklinh-shoper",
    ],
  },
  {
    id: "person-zorianna",
    slug: "zorianna",
    name: "Зоряна",
    role: "Ведуча занять із руху",
    description:
      "Вигадана учасниця демо-спільноти, яка проводить заняття з м’якими руховими вправами.",
    region: "Прикарпаття",
    featuredProductSlugs: [
      "strichka-roztiazhky",
      "kilimok-korok",
      "rankova-roztiazhka",
      "rukhova-gimnastyka",
      "kosmetyka-znajomstvo",
    ],
  },
] as const satisfies readonly Person<ProductSlug>[];

type PersonSlug = (typeof people)[number]["slug"];

export const stories = [
  {
    id: "story-politsia-istorii",
    slug: "politsia-istorii",
    title: "Полиця для історій",
    summary:
      "Олена показує, як короткі нотатки й вибрані оповідання стають приводом для розмови у спільноті.",
    imageSrc: "/images/stories/story-politsia.webp",
    personSlug: "olena",
    relatedProductSlugs: ["notatnyk-istorii", "zbirka-opovidan"],
  },
  {
    id: "story-kolir-maisteri",
    slug: "kolir-maisteri",
    title: "Колір у майстерні",
    summary:
      "Марко збирає ідеї для відкритого творчого столу з простими матеріалами та уважною розмовою.",
    imageSrc: "/images/stories/story-kolir.webp",
    personSlug: "marko",
    relatedProductSlugs: ["olivtsi-kolir", "nabor-tvorchist"],
  },
  {
    id: "story-ranok-spilnoty",
    slug: "ranok-spilnoty",
    title: "Ранок у спільноті",
    summary:
      "Соломія ділиться сценарієм неквапливої зустрічі з читанням, нотатками та чашкою чаю.",
    imageSrc: "/images/stories/story-ranok.webp",
    personSlug: "solomiia",
    relatedProductSlugs: ["chashka-ranok", "zakladka-hvylya"],
  },
] as const satisfies readonly Story<PersonSlug, ProductSlug>[];

export const events = [
  {
    id: "event-vidkryta-maisteria",
    slug: "vidkryta-maisteria",
    title: "Відкрита майстерня",
    summary:
      "Практична зустріч про спільну творчість, природні матеріали та уважний діалог.",
    imageSrc: "/images/events/event-maisteria.webp",
    dateLabel: "12 вересня 2026",
    timeLabel: "14:00 – 17:30",
    typeLabel: "Практичний воркшоп",
    location: "Київ, вул. Спаська, 12 (Простір «Поруч»)",
    personSlug: "taras",
    description:
      "Практична зустріч для всіх, хто цікавиться традиційними та сучасними техніками роботи з природними матеріалами. Учасники дізнаються про основи роботи з глиною, рослинними барвниками та деревом.",
    agenda: [
      {
        time: "14:00",
        title: "Знайомство та вступне слово",
        description:
          "Розмова про філософію ремесла та відповідальне ставлення до матеріалів.",
      },
      {
        time: "14:45",
        title: "Практична частина: робота з формою",
        description:
          "Створення перших пробних ескізів та освоєння базових інструментів.",
      },
      {
        time: "16:30",
        title: "Спільне обговорення та чай",
        description:
          "Обмін враженнями та обговорення ідей для наступних відкритих зустрічей.",
      },
    ],
    relatedProductSlugs: ["nabor-tvorchist", "plakat-spilnota"],
  },
  {
    id: "event-chytannia-razom",
    slug: "chytannia-razom",
    title: "Читання разом",
    summary:
      "Тихе читання та обмін враженнями від коротких історій у затишному форматі.",
    imageSrc: "/images/events/event-chytannia.webp",
    dateLabel: "26 вересня 2026",
    timeLabel: "18:30 – 20:00",
    typeLabel: "Літературний клуб",
    location: "Онлайн-трансляція для спільноти",
    personSlug: "olena",
    description:
      "Затишний формат вечірньої зустрічі, присвячений вдумливому читанню оповідань про українських ремісників та обміну особистими нотатками.",
    agenda: [
      {
        time: "18:30",
        title: "Відкриття зустрічі",
        description:
          "Представлення вибраного тексту та короткий контекст від Олени.",
      },
      {
        time: "18:45",
        title: "Сесія тихого читання",
        description:
          "30 хвилин зосередженого читання з нотатниками та закладками.",
      },
      {
        time: "19:15",
        title: "Вільний мікрофон та рефлексії",
        description: "Ділимося думками, улюбленими цитатами та асоціаціями.",
      },
    ],
    relatedProductSlugs: [
      "notatnyk-istorii",
      "zbirka-opovidan",
      "svichka-vechir",
    ],
  },
  {
    id: "event-den-dobrykh-rechei",
    slug: "den-dobrykh-rechei",
    title: "День добрих речей",
    summary:
      "Розмова про повторне використання речей, апсайклінг і творчі ідеї для спільноти.",
    imageSrc: "/images/events/event-charity.webp",
    dateLabel: "10 жовтня 2026",
    timeLabel: "11:00 – 16:00",
    typeLabel: "Ярмарок та лекторій",
    location: "Львів, пл. Ринок (Майданчик спільноти)",
    personSlug: "nadiia",
    description:
      "Свято локальної турботи про довкілля та культуру побуту. Лекції про сортування та апсайклінг, виставка робіт майстрів та благодійний збір.",
    agenda: [
      {
        time: "11:00",
        title: "Відкриття ярмарку та виставки",
        description: "Ознайомлення з експозицією робіт українських майстерень.",
      },
      {
        time: "12:30",
        title: "Лекція: «Друге життя речей»",
        description: "Як продовжити життя одягу та домашнього текстилю.",
      },
      {
        time: "14:30",
        title: "Благодійний аукціон артефактів",
        description:
          "Збір коштів на підтримку ремісничих шкіл та дитячих гуртків.",
      },
    ],
    relatedProductSlugs: ["futbolka-svitlo", "shoper-razom", "lystivka-teplo"],
  },
] as const satisfies readonly StorefrontEvent<PersonSlug, ProductSlug>[];

const demoPartnerSummary = "Приклад картки для демонстраційного каталогу.";

export const partners = [
  {
    id: "partner-veteranska-khata",
    slug: "veteranska-khata",
    name: "Демо-профіль 01",
    summary: demoPartnerSummary,
    categoryLabel: "Демонстраційний запис",
    websiteLabel: "Демо-профіль",
  },
  {
    id: "partner-tsentr-kapralova",
    slug: "tsentr-kapralova",
    name: "Демо-профіль 02",
    summary: demoPartnerSummary,
    categoryLabel: "Демонстраційний запис",
    websiteLabel: "Демо-профіль",
  },
  {
    id: "partner-tsentr-krutova",
    slug: "tsentr-krutova",
    name: "Демо-профіль 03",
    summary: demoPartnerSummary,
    categoryLabel: "Демонстраційний запис",
    websiteLabel: "Демо-профіль",
  },
  {
    id: "partner-aromaterapiia",
    slug: "aromaterapiia",
    name: "Демо-профіль 04",
    summary: demoPartnerSummary,
    categoryLabel: "Демонстраційний запис",
    websiteLabel: "Демо-профіль",
  },
  {
    id: "partner-yust",
    slug: "yust",
    name: "Демо-профіль 05",
    summary: demoPartnerSummary,
    categoryLabel: "Демонстраційний запис",
    websiteLabel: "Демо-профіль",
  },
] as const satisfies readonly Partner[];

type PartnerId = (typeof partners)[number]["id"];

export const charityProjects = [
  {
    id: "charity-tepla-polytsia",
    slug: "tepla-polytsia",
    title: "Тепла полиця для спільноти",
    summary:
      "Демонстраційний опис партнерської ініціативи: пожертви, покупки та збір даних на цій вітрині не здійснюються.",
    beneficiaryPersonSlug: "nadiia",
    partnerIds: [
      "partner-veteranska-khata",
      "partner-tsentr-kapralova",
      "partner-tsentr-krutova",
    ],
    relatedProductSlugs: ["nabor-tvorchist", "plakat-spilnota"],
    status: "demo-only",
  },
] as const satisfies readonly CharityProject<
  PersonSlug,
  PartnerId,
  ProductSlug
>[];
