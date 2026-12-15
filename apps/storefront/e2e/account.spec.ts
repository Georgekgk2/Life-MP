import { test, expect, type Page } from "@playwright/test";

const CUSTOMER = {
  id: "cus_e2e_01",
  email: "buyer@example.ua",
  first_name: "Олена",
  last_name: "Ковальчук",
  phone: "+380671234567",
  company_name: null,
};

const ORDERS_PAYLOAD = {
  orders: [
    {
      id: "ord_e2e_01",
      orderNumber: "LIFE-1001",
      mode: "synthetic",
      lifecycleStatus: "pending",
      paymentStatus: "not_applicable",
      payoutStatus: "not_applicable",
      createdAt: "2026-01-01T10:00:00.000Z",
      totalUah: 78000,
      shipments: [
        {
          childOrderId: "child_e2e_01",
          vendor: { id: "vnd_e2e_01", name: "Майстерня «Глина та Світло»" },
          fulfillmentStatus: "pending",
          tracking: {
            carrier: "nova_poshta",
            ttnNumber: null,
            status: "created",
            events: [],
          },
          lines: [
            {
              orderLineId: "line_e2e_01",
              productId: "prod_e2e_01",
              vendorId: "vnd_e2e_01",
              productName: "Глечик «Роса»",
              quantity: 1,
              unitPriceUah: 78000,
              lineTotalUah: 78000,
              reviewEligibility: { eligible: false, reason: "not_delivered" },
            },
          ],
        },
      ],
    },
  ],
  next_cursor: null,
};

type MockOptions = Readonly<{ authenticated: boolean }>;

async function mockAccountApi(page: Page, options: MockOptions) {
  await page.route("**/account/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    const fulfill = (status: number, body: unknown) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    if (path.endsWith("/login")) {
      return fulfill(200, { customer: CUSTOMER });
    }
    if (path.endsWith("/logout")) {
      return fulfill(200, {});
    }
    if (!options.authenticated) {
      return fulfill(401, { error: "Не авторизовано" });
    }
    if (path.endsWith("/me")) {
      return fulfill(200, { customer: CUSTOMER });
    }
    if (path.includes("/orders")) {
      return fulfill(200, ORDERS_PAYLOAD);
    }
    if (path.includes("/addresses")) {
      return fulfill(200, { addresses: [] });
    }
    return fulfill(200, { customer: CUSTOMER });
  });

  await page.route("**/inquiry/api/thread**", (route) =>
    route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "Діалог не знайдено" }),
    }),
  );
}

async function seedSavedItem(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      "life_mp_saved_items_v1",
      JSON.stringify([
        {
          id: "prod_saved_01",
          slug: "hlechyk-rosa",
          categorySlug: "dim",
          name: "Глечик «Роса» (збережений)",
          priceUah: 780,
          savedAt: "2026-01-01T10:00:00.000Z",
        },
      ]),
    );
  });
}

test.describe("Buyer account cabinet E2E", () => {
  test("login page renders with register and forgot-password links", async ({
    page,
  }) => {
    await mockAccountApi(page, { authenticated: false });

    await page.goto("/account/login");
    await expect(
      page.getByRole("heading", { name: "Вхід у кабінет покупця" }),
    ).toBeVisible();
    await expect(page.locator("#customer-login-email")).toBeVisible();
    await expect(page.locator("#customer-login-password")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Забули пароль?" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Зареєструватися" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Увійти в кабінет" }).click();
    await expect(page.locator("#customer-login-email-error")).toContainText(
      "Вкажіть електронну пошту",
    );
  });

  test("successful login navigates to the cabinet", async ({ page }) => {
    await mockAccountApi(page, { authenticated: true });

    await page.goto("/account/login");
    await page.locator("#customer-login-email").fill("buyer@example.ua");
    await page.locator("#customer-login-password").fill("password123");
    await page.getByRole("button", { name: "Увійти в кабінет" }).click();

    await expect(page).toHaveURL(/\/account$/);
    await expect(page.locator("h1")).toContainText("Особистий кабінет покупця");
  });

  test("unauthenticated cabinet redirects to login", async ({ page }) => {
    await mockAccountApi(page, { authenticated: false });

    await page.goto("/account");
    await expect(page).toHaveURL(/\/account\/login$/);
    await expect(
      page.getByRole("heading", { name: "Вхід у кабінет покупця" }),
    ).toBeVisible();
  });

  test("cabinet tabs render with mocked me and orders; saved stays local", async ({
    page,
  }) => {
    await mockAccountApi(page, { authenticated: true });
    await seedSavedItem(page);

    await page.goto("/account");
    await expect(page.locator("h1")).toContainText("Особистий кабінет покупця");
    await expect(page.locator("h2")).toContainText("Олена Ковальчук");

    // Профіль tab: server identity, email is read-only.
    const emailInput = page.locator("#customer-profile-email");
    await expect(emailInput).toHaveValue("buyer@example.ua");
    await expect(emailInput).toBeDisabled();
    await expect(page.locator("#customer-profile-first-name")).toHaveValue(
      "Олена",
    );
    await expect(
      page.getByRole("heading", { name: "Адреси доставки" }),
    ).toBeVisible();

    // Замовлення tab: transport goes through the customer API mock.
    await page.getByRole("tab", { name: /Мої замовлення/ }).click();
    await expect(page.getByText("Замовлення #LIFE-1001")).toBeVisible();
    await expect(page.getByText("Глечик «Роса»")).toBeVisible();

    // Звернення tab: no buyer thread cookie -> empty state with a hint.
    await page.getByRole("tab", { name: /Звернення/ }).click();
    await expect(page.getByText("Звернень поки немає")).toBeVisible();

    // Збережене tab: purely local wishlist, seeded in localStorage.
    await page.getByRole("tab", { name: /Збережені вироби/ }).click();
    await expect(
      page.getByRole("link", { name: "Глечик «Роса» (збережений)" }),
    ).toBeVisible();

    // Майстерні та Сповіщення remain local-context tabs.
    await page.getByRole("tab", { name: /Улюблені майстерні/ }).click();
    await expect(
      page.getByText("Майстерні, за якими ви стежите"),
    ).toBeVisible();
    await page.getByRole("tab", { name: /Сповіщення/ }).click();
    await expect(page.getByText("Налаштування сповіщень")).toBeVisible();
  });
});
