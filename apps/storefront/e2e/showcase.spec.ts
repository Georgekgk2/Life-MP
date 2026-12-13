import { expect, test } from "@playwright/test";

const DEMO_URL = "http://127.0.0.1:3100";

test.use({ baseURL: "http://127.0.0.1:3101" });

test.describe("public showcase", () => {
  test("searches real listings and preserves a root/category query on return", async ({
    page,
  }) => {
    await page.goto("/catalog");
    await page.getByLabel("Пошук у каталозі").fill("чашка");
    await page.getByRole("button", { name: "Знайти" }).click();
    await expect(page).toHaveURL(
      /\/catalog\?q=%D1%87%D0%B0%D1%88%D0%BA%D0%B0$/,
    );
    await expect(
      page.getByRole("heading", { name: "Глиняна чашка" }),
    ).toBeVisible();
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(1);

    await page.getByRole("link", { name: "Глиняна чашка" }).click();
    await expect(page).toHaveURL(/\?from=%2Fcatalog%3Fq%3D/);
    await page.getByRole("link", { name: "До результатів пошуку" }).click();
    await expect(page).toHaveURL(
      /\/catalog\?q=%D1%87%D0%B0%D1%88%D0%BA%D0%B0$/,
    );

    await page.getByRole("link", { name: "Кераміка та посуд (1)" }).click();
    await expect(page).toHaveURL(/\/catalog\/keramika-i-posud\?q=/);
    await page.getByRole("link", { name: "Глиняна чашка" }).click();
    await page.getByRole("link", { name: "До результатів пошуку" }).click();
    await expect(page).toHaveURL(/\/catalog\/keramika-i-posud\?q=/);

    await page.getByLabel("Пошук у каталозі").fill("немає-такої-позиції");
    await page.getByRole("button", { name: "Знайти" }).click();
    await expect(
      page.getByRole("heading", { name: "За цим запитом позицій не знайдено" }),
    ).toBeVisible();
    await expect(page.locator("[data-demo-products]")).toHaveCount(0);
  });

  test("shows real listings first and keeps labeled demo examples", async ({
    page,
  }) => {
    await page.goto("/catalog");
    await expect(
      page.getByRole("heading", { name: "Вироби та послуги майстрів" }),
    ).toBeVisible();
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(2);
    await expect(page.getByText("від 350")).toBeVisible();
    await expect(page.getByRole("button", { name: /Кошик/ })).toHaveCount(0);

    const demo = page.locator("[data-demo-products]");
    await expect(demo).toBeVisible();
    await expect(
      demo.getByRole("heading", { name: "Демо-оголошення" }),
    ).toBeVisible();
    await expect(
      demo.getByText(/приклади для перегляду структури вітрини/),
    ).toBeVisible();
    await expect(demo.getByText("Футболка «Світло»")).toBeVisible();

    await page.getByRole("link", { name: "Кераміка та посуд (1)" }).click();
    await expect(page).toHaveURL(/keramika-i-posud$/);
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(1);
    await expect(page.locator("main article[data-demo-product]")).toHaveCount(
      0,
    );
    await expect(page.getByText("Демо-оголошення")).toHaveCount(0);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  });

  test("filters listing types and matches multiword inflected searches", async ({
    page,
  }) => {
    await page.goto("/catalog");
    await page.getByLabel("Пошук у каталозі").fill("глиняною чашкою");
    await page.getByRole("button", { name: "Знайти" }).click();
    await expect(
      page.getByRole("heading", { name: "Глиняна чашка" }),
    ).toBeVisible();
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(1);

    await page.getByRole("link", { name: "Послуги" }).click();
    await expect(page).toHaveURL(/type=service/);
    await expect(
      page.getByRole("heading", { name: "За цим запитом позицій не знайдено" }),
    ).toBeVisible();
    await page.getByLabel("Пошук у каталозі").fill("");
    await page.getByRole("button", { name: "Знайти" }).click();
    await expect(
      page.getByRole("heading", { name: "Масаж спини" }),
    ).toBeVisible();
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(1);
  });

  test("saves real approved listings in the local saved list", async ({
    page,
  }) => {
    await page.goto("/catalog");
    await page
      .getByRole("button", { name: "Зберегти позицію: Глиняна чашка" })
      .click();
    await page.getByRole("link", { name: "Збережене: 1" }).click();
    await expect(
      page.getByRole("heading", { name: "Глиняна чашка" }),
    ).toBeVisible();
    await expect(page.getByText("Майстер ЛАЙФ")).toBeVisible();
    await expect(page.getByText("350 ₴")).toBeVisible();
  });

  test("home and artisan pages list the same artisans", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Демонстраційний режим")).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Демо-майстри" }),
    ).toBeVisible();
    await page
      .getByRole("region", { name: "Майстри", exact: true })
      .getByRole("link", { name: "Майстерня Глина" })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Майстерня Глина" }),
    ).toBeVisible();
    await expect(page.locator("main article")).toHaveCount(1);
    const contacts = page.getByRole("region", { name: "Контакти майстра" });
    await expect(contacts.getByRole("link").first()).toHaveAttribute(
      "href",
      "https://t.me/potter_ua",
    );
    expect(
      await contacts.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
  });

  test("listing page shows photos, variants and sends an inquiry", async ({
    page,
  }) => {
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    const contacts = page.getByRole("region", { name: "Контакти майстра" });
    await expect(contacts.getByRole("link").first()).toHaveAttribute(
      "href",
      "https://t.me/potter_ua",
    );
    await expect(contacts.getByRole("link").last()).toHaveAttribute(
      "href",
      "tel:+380501234567",
    );
    await expect(page.getByText("400 мл")).toBeVisible();
    const photo = page.getByRole("img", { name: "Глиняна чашка, фото 1" });
    await expect(photo).toHaveJSProperty("complete", true);
    await expect(photo).not.toHaveJSProperty("naturalWidth", 0);

    const send = page.getByRole("button", { name: "Надіслати запит" });
    await page.getByRole("radio").first().check();
    await page.getByLabel("Ваше ім’я").fill("Ліміт");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("buyer@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Чи є дві чашки?");
    await send.click();
    // The consent box is required, so nothing has been sent yet.
    await expect(send).toBeEnabled();

    await page.getByRole("checkbox").check();
    await send.click();
    await expect(page.getByText("Забагато запитів")).toBeVisible();

    await page.getByLabel("Ваше ім’я").fill("Оксана");
    await send.click();
    await expect(page.getByText("Запит надіслано")).toBeVisible();
  });

  test("requires confirmation for a changed quote and preserves the inquiry on retry", async ({
    page,
  }) => {
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await page.getByRole("radio").nth(1).check();
    await page.getByLabel("Ваше ім’я").fill("Зміна");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("buyer@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Чи є чашка потрібного розміру?");
    await page.getByRole("checkbox").check();
    const send = page.getByRole("button", { name: "Надіслати запит" });
    await send.click();

    await expect(
      page.getByText("Варіант або ціна змінилися", { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Ваше ім’я")).toHaveValue("Зміна");
    await expect(
      page.getByRole("textbox", { name: "Повідомлення майстру" }),
    ).toHaveValue("Чи є чашка потрібного розміру?");
    await expect(page.getByText(/Тепер доступно: 400 мл/)).toBeVisible();
    await expect(page.getByText(/Актуальна ціна: 500/)).toBeVisible();
    await expect(send).toBeDisabled();

    await page
      .getByRole("button", { name: "Підтвердити новий варіант і ціну" })
      .click();
    await expect(page.getByText(/У запиті буде зафіксовано 500/)).toBeVisible();
    await send.click();
    await expect(page.getByText("Не вдалося надіслати запит")).toBeVisible();
    await expect(page.getByLabel("Ваше ім’я")).toHaveValue("Зміна");
    await expect(
      page.getByRole("textbox", { name: "Повідомлення майстру" }),
    ).toHaveValue("Чи є чашка потрібного розміру?");
    await expect(page.getByText(/У запиті буде зафіксовано 500/)).toBeVisible();

    await page.getByLabel("Ваше ім’я").fill("Ліміт");
    await send.click();
    await expect(page.getByText("Забагато запитів")).toBeVisible();
    await expect(page.getByText(/У запиті буде зафіксовано 500/)).toBeVisible();
    await expect(page.getByRole("radio").nth(1)).toBeChecked();
  });

  test("recovers when refreshing an unavailable variant returns the same catalog", async ({
    page,
  }) => {
    let submissions = 0;
    await page.route(
      "**/showcase/api/listings/lst_cup/inquiry",
      async (route) => {
        submissions += 1;
        await route.fulfill({
          status: submissions === 1 ? 409 : 201,
          contentType: "application/json",
          body: JSON.stringify(
            submissions === 1 ? { current_quote: null } : { ok: true },
          ),
        });
      },
    );

    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await page.getByLabel("Ваше ім’я").fill("Збережена заявка");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("buyer@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Залиште моє повідомлення після оновлення каталогу.");
    await page.getByRole("checkbox").check();
    const send = page.getByRole("button", { name: "Надіслати запит" });
    await send.click();
    await page
      .getByRole("button", { name: "Оновити список варіантів" })
      .click();

    await expect(
      page.getByText(/Не вдалося оновити список варіантів/),
    ).toBeVisible();
    await expect(page.getByLabel("Ваше ім’я")).toHaveValue("Збережена заявка");
    await expect(
      page.getByRole("textbox", { name: "Повідомлення майстру" }),
    ).toHaveValue("Залиште моє повідомлення після оновлення каталогу.");
    await expect(page.getByRole("radio").first()).not.toBeChecked();

    await page.getByRole("radio").first().check();
    await send.click();
    await expect(page.getByText("Запит надіслано")).toBeVisible();
  });

  test("maps a reordered variant by label and preserves the confirmed quote", async ({
    page,
  }) => {
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await page.getByRole("radio").first().check();
    await page.getByLabel("Ваше ім’я").fill("Перестановка");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("buyer@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Чи є чашка потрібного розміру?");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Надіслати запит" }).click();

    await expect(page.getByText(/Тепер доступно: 250 мл/)).toBeVisible();
    await expect(page.getByText(/Актуальна ціна: 500/)).toBeVisible();
    await page
      .getByRole("button", { name: "Підтвердити новий варіант і ціну" })
      .click();
    await expect(page.getByRole("radio").first()).toBeChecked();
    await page.getByRole("button", { name: "Надіслати запит" }).click();
    await expect(page.getByText("Не вдалося надіслати запит")).toBeVisible();
    await expect(page.getByRole("radio").first()).toBeChecked();
    await expect(page.getByText(/У запиті буде зафіксовано 500/)).toBeVisible();
  });

  test("wellness listing carries a health notice", async ({ page }) => {
    await page.goto("/catalog/tilesni-praktyky/lst_massage");
    await expect(page.getByText("Це не медична послуга")).toBeVisible();
    await expect(page.getByText("60 хвилин")).toBeVisible();
  });

  test("demo listing is labeled and cannot be ordered", async ({ page }) => {
    await page.goto("/catalog/odiah/futbolka-svitlo");
    await expect(
      page.getByRole("heading", { level: 1, name: "Футболка «Світло»" }),
    ).toBeVisible();
    await expect(
      page.getByText("Демо · приклад", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(/приклади для перегляду структури вітрини/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Надіслати запит" }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Кошик/ })).toHaveCount(0);
  });

  test("demo people fall back to informational profiles", async ({ page }) => {
    const response = await page.goto("/people/olena");
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: "Олена" }),
    ).toBeVisible();
  });

  test("unknown pages and cross-site inquiries are rejected", async ({
    page,
    request,
  }) => {
    for (const path of [
      "/catalog/nope",
      "/catalog/keramika-i-posud/lst_massage",
    ]) {
      expect((await page.goto(path))?.status(), path).toBe(404);
    }
    const crossSite = await request.post(
      "/showcase/api/listings/lst_cup/inquiry",
      { headers: { "Sec-Fetch-Site": "cross-site" }, data: {} },
    );
    expect(crossSite.status()).toBe(403);
  });

  test("is closed while the flag is off", async ({ request }) => {
    const inquiry = await request.post(
      `${DEMO_URL}/showcase/api/listings/lst_cup/inquiry`,
      { data: {} },
    );
    expect(inquiry.status()).toBe(404);
    const media = await request.get(
      `${DEMO_URL}/showcase/api/listings/lst_cup/media/med_1`,
    );
    expect(media.status()).toBe(404);
  });
});
