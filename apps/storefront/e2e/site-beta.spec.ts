import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:3101" });

test.describe("beta page guidance and navigation", () => {
  test("esc closes the mobile navigation and restores focus", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const menu = page.getByRole("button", { name: "Меню" });

    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");

    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(menu).toBeFocused();
  });

  test("limits no-transform cache control to HTML page responses", async ({
    page,
    request,
  }) => {
    const response = await page.goto("/catalog");
    expect(response?.headers()["cache-control"]).toContain("no-transform");

    const apiResponse = await request.get("http://127.0.0.1:3101/api/health", {
      headers: { accept: "text/html" },
    });
    expect(apiResponse.headers()["cache-control"] ?? "").not.toContain(
      "no-transform",
    );

    for (const apiPath of ["/artisan/api/unknown", "/team/api/unknown"]) {
      const nestedApiResponse = await request.get(
        `http://127.0.0.1:3101${apiPath}`,
        { headers: { accept: "text/html" } },
      );
      expect(
        nestedApiResponse.headers()["cache-control"] ?? "",
        apiPath,
      ).not.toContain("no-transform");
    }

    const scriptUrl = await page
      .locator('script[src*="/_next/"]')
      .first()
      .getAttribute("src");
    expect(scriptUrl).toBeTruthy();
    const assetResponse = await request.get(
      new URL(scriptUrl!, "http://127.0.0.1:3101").toString(),
      { headers: { accept: "text/html" } },
    );
    expect(assetResponse.headers()["cache-control"] ?? "").not.toContain(
      "no-transform",
    );
  });

  test("uses the ЛАЙФ name in artisan registration and privacy copy", async ({
    page,
  }) => {
    await page.goto("/artisan/register");
    await expect(page).toHaveTitle("Реєстрація кабінету майстра | ЛАЙФ");
    await expect(page.getByText(/спільноти майстрів ЛАЙФ/)).toBeVisible();
    await expect(page.getByText(/командою ЛАЙФ виключно/)).toBeVisible();
    await expect(page.getByText(/Life-MP/)).toHaveCount(0);
  });

  test("confirms inquiry acceptance without claiming delivery to the artisan", async ({
    page,
  }) => {
    await page.route("**/showcase/api/listings/lst_cup/inquiry", (route) =>
      route.fulfill({ status: 202, json: { status: "sent" } }),
    );
    await page.goto("/catalog/keramika-i-posud/lst_cup");

    await page.getByLabel("Ваше ім’я").fill("Бета тест");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("beta@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Чи доступний цей виріб?");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Надіслати запит" }).click();

    const confirmation = page.locator("#showcase-inquiry").getByRole("status");
    await expect(confirmation).toContainText("Запит прийнято");
    await expect(confirmation).toContainText(
      "Ми не можемо підтвердити, що майстер уже отримав повідомлення.",
    );
    await expect(confirmation).toContainText(
      "Спосіб зв’язку для відповіді — Електронна пошта.",
    );
    await expect(confirmation).not.toContainText("beta@example.ua");
    await expect(confirmation).toContainText(
      "Якщо в профілі є інші опубліковані контакти, ви знайдете їх вище й можете скористатися ними.",
    );
  });
});
