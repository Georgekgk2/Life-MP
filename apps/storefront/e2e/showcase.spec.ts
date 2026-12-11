import { expect, test } from "@playwright/test";

const DEMO_URL = "http://127.0.0.1:3100";

test.use({ baseURL: "http://127.0.0.1:3101" });

test.describe("public showcase", () => {
  test("shows real listings and hides demo content", async ({ page }) => {
    await page.goto("/catalog");
    await expect(
      page.getByRole("heading", { name: "Вироби та послуги майстрів" }),
    ).toBeVisible();
    await expect(page.locator("main article")).toHaveCount(2);
    await expect(page.getByText("від 350")).toBeVisible();
    await expect(page.getByRole("button", { name: /Кошик/ })).toHaveCount(0);

    await page.getByRole("link", { name: "Кераміка та посуд (1)" }).click();
    await expect(page).toHaveURL(/keramika-i-posud$/);
    await expect(page.locator("main article")).toHaveCount(1);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  });

  test("home and artisan pages list the same artisans", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Демонстраційний режим")).toHaveCount(0);
    await page
      .getByRole("region", { name: "Майстри" })
      .getByRole("link", { name: "Майстерня Глина" })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Майстерня Глина" }),
    ).toBeVisible();
    await expect(page.locator("main article")).toHaveCount(1);
  });

  test("listing page shows photos, variants and sends an inquiry", async ({
    page,
  }) => {
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await expect(page.getByText("400 мл")).toBeVisible();
    const photo = page.getByRole("img", { name: "Глиняна чашка, фото 1" });
    await expect(photo).toHaveJSProperty("complete", true);
    await expect(photo).not.toHaveJSProperty("naturalWidth", 0);

    const send = page.getByRole("button", { name: "Надіслати запит" });
    await page.getByLabel("Ваше ім’я").fill("Ліміт");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("buyer@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення" })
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

  test("wellness listing carries a health notice", async ({ page }) => {
    await page.goto("/catalog/tilesni-praktyky/lst_massage");
    await expect(page.getByText("Це не медична послуга")).toBeVisible();
    await expect(page.getByText("60 хвилин")).toBeVisible();
  });

  test("unknown pages and cross-site inquiries are rejected", async ({
    page,
    request,
  }) => {
    for (const path of [
      "/catalog/nope",
      "/catalog/keramika-i-posud/lst_massage",
      "/people/olena",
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
