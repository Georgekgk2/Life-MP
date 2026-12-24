import { expect, test, type Page } from "@playwright/test";
import { openCabinetSection } from "./helpers/cabinet";

const listing = (overrides: Record<string, unknown>) => ({
  vendor_id: "vnd_e2e_01",
  description: "Виріб ручної роботи з натуральної глини.",
  listing_type: "product",
  category_slug: "keramika-i-posud",
  price_uah: 350,
  service_format: null,
  duration: null,
  media: [],
  latest_decision: null,
  inquiry_count: 0,
  ...overrides,
});

const LISTINGS = [
  listing({ id: "lst_cup", title: "Горнятко", state: "approved" }),
  listing({ id: "lst_jug", title: "Глечик", state: "draft" }),
  listing({
    id: "lst_bowl",
    title: "Миска для салату",
    state: "changes_requested",
    latest_decision: {
      to_state: "changes_requested",
      rationale: "Додайте розмір миски.",
      created_at: "2026-12-20T10:00:00.000Z",
    },
  }),
];

async function mockCabinet(
  page: Page,
  options: {
    listings?: unknown[];
    inquiriesStatus?: number;
    chatDisabled?: boolean;
  } = {},
) {
  await page.route("**/artisan/api/profile", (route) =>
    route.fulfill({
      json: {
        vendor: {
          id: "vnd_e2e_01",
          handle: "hlyna-svitlo",
          name: "Майстерня «Глина та Світло»",
          status: "active",
        },
        profile: {
          id: "vprof_e2e_01",
          display_name: "Олена Ковальчук",
          location: "Львів",
          summary: "Авторська кераміка ручної роботи.",
          public_contacts: { primary: "telegram", telegram: "potter_ua" },
          photo: { id: "photo_1", width: 100, height: 100 },
        },
        membership: { id: "vmem_e2e_01", role: "owner", active: true },
      },
    }),
  );
  await page.route("**/artisan/api/listings", (route) =>
    route.fulfill({
      json: {
        listings: options.listings ?? LISTINGS,
        media_upload: {
          enabled: true,
          max_files: 5,
          max_bytes: 8_388_608,
          mime_types: ["image/jpeg", "image/png", "image/webp"],
        },
        ai_draft: { enabled: true, assistant_enabled: true },
      },
    }),
  );
  await page.route("**/artisan/api/inquiries", (route) =>
    options.inquiriesStatus
      ? route.fulfill({ status: options.inquiriesStatus, json: {} })
      : route.fulfill({
          json: {
            chat_enabled: !options.chatDisabled,
            inquiries: [
              {
                id: "inq_1",
                listing_id: "lst_cup",
                listing_title: "Горнятко",
                buyer_name: "Оксана",
                buyer_contact_channel: "email",
                buyer_contact_value: "oksana@example.com",
                quote_label: null,
                quote_price_uah: null,
                status: "new",
                completed_at: null,
                last_message_at: "2026-12-20T10:05:00Z",
                latest_message_preview: "Чи є горнятко в наявності?",
                unread_count: options.listings ? 0 : 2,
                created_at: "2026-12-20T10:00:00Z",
              },
            ],
          },
        }),
  );
  await page.route("**/artisan/api/ai/insights", (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await page.route("**/artisan/api/profile/photo**", (route) =>
    route.fulfill({ status: 404, body: "" }),
  );
}

const nav = (page: Page) =>
  page.getByRole("navigation", { name: "Розділи кабінету" });

test("«Сьогодні» lists what to do and opens the right place", async ({
  page,
}) => {
  await mockCabinet(page);
  await page.goto("/artisan/cabinet");

  const tasks = page.getByRole("list", { name: "Що зробити зараз" });
  await expect(tasks.getByRole("heading")).toHaveText([
    "Дайте відповідь покупцям",
    "Внесіть зміни: «Миска для салату»",
    "Завершіть чернетки й надішліть на перевірку",
    "Додайте фото до позицій на вітрині",
  ]);
  await expect(tasks).toContainText(
    "Коментар модератора: Додайте розмір миски.",
  );

  // The moderator's note leads straight to the editor of that listing.
  await tasks.getByRole("button", { name: "Внести зміни" }).click();
  await expect(page.getByLabel("Назва виробу")).toHaveValue("Миска для салату");
  await expect(nav(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Скасувати" }).click();
  await expect(tasks).toBeVisible();

  await tasks.getByRole("button", { name: "Показати чернетки" }).click();
  const list = page.getByRole("list", { name: "Позиції майстерні" });
  await expect(list.getByRole("heading")).toHaveText(["Глечик"]);
  await expect(
    page.getByRole("heading", { name: "Вироби та послуги" }),
  ).toBeFocused();

  await openCabinetSection(page, "Сьогодні");
  await page.getByRole("link", { name: /На вітрині/ }).click();
  await expect(list.getByRole("heading")).toHaveText(["Горнятко"]);
});

test("every section has its own address and «Back» returns to the last one", async ({
  page,
}) => {
  await mockCabinet(page);
  await page.goto("/artisan/cabinet");
  await openCabinetSection(page, "Позиції");
  await openCabinetSection(page, "Профіль");
  await expect(page).toHaveURL(/#profile$/);
  await expect(page.getByRole("button", { name: "Вийти" })).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Позиції майстерні" }),
  ).toHaveCount(0);

  await page.goBack();
  await expect(
    page.getByRole("list", { name: "Позиції майстерні" }),
  ).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Сьогодні" })).toBeVisible();

  // The address from an email opens the inquiries at once.
  await page.goto("/artisan/login");
  await page.goto("/artisan/cabinet#inquiries");
  await expect(
    page.locator(".artisan-inquiries__card-name", { hasText: "Оксана" }),
  ).toBeVisible();
  await expect(nav(page).getByRole("link", { name: /Звернення/ })).toHaveText(
    "Звернення +2",
  );
});

test("does not say that all is done while inquiries are not checked", async ({
  page,
}) => {
  const done = page.getByText("На сьогодні все зроблено.");
  await mockCabinet(page, {
    listings: [
      listing({ id: "lst_new", title: "Таця", state: "under_review" }),
    ],
    inquiriesStatus: 503,
  });
  await page.goto("/artisan/cabinet");
  await expect(
    page.getByText("Не вдалося перевірити звернення."),
  ).toBeVisible();
  await expect(done).toHaveCount(0);

  await page.unroute("**/artisan/api/inquiries");
  await mockCabinet(page, {
    listings: [
      listing({ id: "lst_new", title: "Таця", state: "under_review" }),
    ],
  });
  await page.reload();
  await expect(done).toBeVisible();

  // A later refresh of the list may fail too.
  await page.unroute("**/artisan/api/inquiries");
  await page.route("**/artisan/api/inquiries", (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await openCabinetSection(page, "Звернення");
  await expect(page.locator("#artisan-inquiries-heading")).toBeFocused();
  await openCabinetSection(page, "Сьогодні");
  await expect(
    page.getByText("Не вдалося перевірити звернення."),
  ).toBeVisible();
  await expect(done).toHaveCount(0);
});

test("switched-off inquiries lead to «Сьогодні», not to an empty page", async ({
  page,
}) => {
  await mockCabinet(page, { chatDisabled: true });
  await page.goto("/artisan/cabinet#inquiries");
  const today = page.getByRole("heading", { name: "Сьогодні" });
  await expect(today).toBeVisible();
  await expect(nav(page).getByRole("link")).toHaveText([
    "Сьогодні",
    "Позиції",
    "Профіль",
  ]);

  await openCabinetSection(page, "Профіль");
  await page.goBack();
  await expect(today).toBeFocused();
});

test("unsaved profile changes stay after a visit to another section", async ({
  page,
}) => {
  await mockCabinet(page);
  await page.goto("/artisan/cabinet#profile");
  await page.getByRole("button", { name: "Редагувати профіль" }).click();
  const name = page.getByRole("textbox", { name: /публічна назва/ });
  await name.fill("Нова назва майстра");
  await openCabinetSection(page, "Позиції");
  await expect(name).toBeHidden();
  await openCabinetSection(page, "Профіль");
  await expect(name).toHaveValue("Нова назва майстра");
});

for (const width of [320, 390, 1280]) {
  test(`sections fit a ${width}px screen and stay reachable`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockCabinet(page);
    await page.goto("/artisan/cabinet");
    const links = nav(page).getByRole("link");
    await expect(links).toHaveCount(4);

    for (const name of [
      "Позиції",
      "Звернення",
      "Профіль",
      "Сьогодні",
    ] as const) {
      await openCabinetSection(page, name);
      const layout = await page.evaluate(() => ({
        overflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        clipped: [
          ...document.querySelectorAll<HTMLElement>(
            'nav[aria-label="Розділи кабінету"] a',
          ),
        ].filter((link) => link.scrollWidth > link.clientWidth).length,
      }));
      expect(layout).toEqual({ overflow: 0, clipped: 0 });
      for (const link of await links.all()) {
        await expect(link).toBeInViewport({ ratio: 1 });
      }
    }
  });
}
