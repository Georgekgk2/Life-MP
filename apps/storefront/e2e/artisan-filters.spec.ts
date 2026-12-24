import { expect, test } from "@playwright/test";
import { openCabinetSection } from "./helpers/cabinet";

const profile = {
  vendor: {
    id: "vnd_filters",
    handle: "filters-demo",
    name: "Майстерня фільтрів",
    status: "active",
  },
  profile: {
    id: "vprof_filters",
    display_name: "Олена",
    location: "Львів",
    summary: "Майстерня для перевірки фільтрів.",
    public_contacts: {},
  },
  membership: { id: "vmem_filters", role: "owner", active: true },
};

const listings = [
  {
    id: "lst_cup",
    vendor_id: "vnd_filters",
    title: "Керамічна чашка",
    description: "Чашка ручної роботи.",
    listing_type: "product",
    category_slug: "keramika-i-posud",
    price_uah: 500,
    state: "draft",
    media: [],
    latest_decision: null,
  },
  {
    id: "lst_pottery",
    vendor_id: "vnd_filters",
    title: "Курс гончарства",
    description: "Заняття у майстерні.",
    listing_type: "service",
    category_slug: "maisteria",
    price_uah: 900,
    state: "approved",
    media: [],
    latest_decision: null,
  },
  {
    id: "lst_massage",
    vendor_id: "vnd_filters",
    title: "Масаж спини",
    description: "Сеанс масажу.",
    listing_type: "service",
    category_slug: "tilesni-praktyky",
    price_uah: 1200,
    state: "draft",
    media: [],
    latest_decision: null,
  },
];

test("artisan can combine type, category, title, and status filters", async ({
  page,
}) => {
  await page.route("**/artisan/api/login", (route) =>
    route.fulfill({ status: 200, json: profile }),
  );
  await page.route("**/artisan/api/profile", (route) =>
    route.fulfill({ status: 200, json: profile }),
  );
  await page.route("**/artisan/api/listings", (route) =>
    route.fulfill({
      status: 200,
      json: {
        listings,
        media_upload: { enabled: false },
        ai_draft: { enabled: false, assistant_enabled: false },
      },
    }),
  );

  await page.goto("/artisan/login");
  await page.getByLabel(/Електронна пошта/).fill("filters@example.ua");
  await page.getByLabel(/Пароль/).fill("StrongPassword123!");
  await page.getByRole("button", { name: "Увійти в кабінет" }).click();

  await expect(page).toHaveURL("/artisan/cabinet");
  await openCabinetSection(page, "Позиції");
  const list = page.getByRole("list", { name: "Позиції майстерні" });
  await expect(list.getByText("Керамічна чашка")).toBeVisible();
  await expect(list.getByText("Курс гончарства")).toBeVisible();
  await expect(list.getByText("Масаж спини")).toBeVisible();

  // The label and the count are read as separate words.
  await expect(
    page.getByRole("button", { name: "Усі 3", exact: true }),
  ).toHaveCount(2);

  // The label of the active status filter must contrast with its background.
  const contrast = await page
    .getByRole("group", { name: "Фільтр позицій за статусом" })
    .locator('[aria-pressed="true"]')
    .evaluate((element) => {
      const luminance = (color: string) => {
        const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? [])
          .slice(0, 3)
          .map((part) => {
            const channel = Number(part) / 255;
            return channel <= 0.04045
              ? channel / 12.92
              : ((channel + 0.055) / 1.055) ** 2.4;
          });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const style = getComputedStyle(element);
      const text = luminance(style.color);
      const background = luminance(style.backgroundColor);
      return (
        (Math.max(text, background) + 0.05) /
        (Math.min(text, background) + 0.05)
      );
    });
  expect(contrast).toBeGreaterThanOrEqual(4.5);

  await page.getByRole("button", { name: /^Послуги/ }).click();
  await expect(list.getByText("Керамічна чашка")).toHaveCount(0);
  await expect(list.getByText("Курс гончарства")).toBeVisible();

  await page.getByLabel("Фільтр за категорією").selectOption("maisteria");
  const search = page.getByRole("searchbox", { name: "Пошук за назвою" });
  await search.fill("  ГОНЧАРСТВА ");
  await expect(list.getByText("Курс гончарства")).toBeVisible();
  await expect(
    page.getByText("Позицій за вибраними фільтрами: 1"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Чернетки" }).click();
  await expect(list).toHaveCount(0);
  await expect(page.getByText(/За цими фільтрами позицій немає/)).toBeVisible();
  await page.getByRole("button", { name: "Очистити фільтри" }).click();
  await expect(list.getByText("Керамічна чашка")).toBeVisible();
  await expect(list.getByText("Курс гончарства")).toBeVisible();
  await expect(list.getByText("Масаж спини")).toBeVisible();

  await page.setViewportSize({ width: 320, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1);
});
