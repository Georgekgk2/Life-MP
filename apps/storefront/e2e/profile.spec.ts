import { test, expect } from "@playwright/test";

const CUSTOMER = {
  id: "cus_e2e_01",
  email: "buyer@example.ua",
  first_name: "Олена",
  last_name: "Ковальчук",
  phone: "+380671234567",
  company_name: null,
};

async function mockCustomerMe401(page: import("@playwright/test").Page) {
  await page.route("**/account/api/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ customer: null }),
    }),
  );
}

async function mockCustomerMe(page: import("@playwright/test").Page) {
  await page.route("**/account/api/**", async (route) => {
    const url = route.request().url();
    if (url.includes("/me")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ customer: CUSTOMER }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({}),
    });
  });
}

test.describe("Customer Profile Route Security & Containment E2E", () => {
  test("fails closed with 404 Not Found in demonstration mode", async ({
    page,
  }) => {
    // 1. Attempt to visit customer profile directly
    const res = await page.goto("/profile");
    expect(res?.status()).toBe(404);

    // 2. Sensitive customer profile headings and controls are completely absent
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Ця сторінка зараз недоступна",
      }),
    ).toBeVisible();
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("body")).not.toContainText(
      "Особистий кабінет покупця",
    );
  });

  test("fails closed with 404 Not Found on /profile even when forged session cookies are present", async ({
    page,
    context,
  }) => {
    // Inject forged authentication / session cookies
    await context.addCookies([
      {
        name: "life_mp_auth_session",
        value: "forged-session-token-12345",
        domain: "127.0.0.1",
        path: "/",
      },
      {
        name: "life_customer_id",
        value: "forged-customer-id",
        domain: "127.0.0.1",
        path: "/",
      },
    ]);

    const res = await page.goto("/profile");
    expect(res?.status()).toBe(404);

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Ця сторінка зараз недоступна",
      }),
    ).toBeVisible();
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("body")).not.toContainText(
      "Особистий кабінет покупця",
    );
  });

  test("mobile menu profile action navigates to the buyer cabinet without visiting /profile", async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "chromium-mobile",
      "Mobile navigation menu is only visible on mobile viewports",
    );

    await mockCustomerMe401(page);
    await page.goto("/");
    const menuToggle = page.locator(".site-header__menu-toggle");
    await expect(menuToggle).toBeVisible();
    await menuToggle.click();

    const mobileProfileLink = page
      .locator("#primary-navigation")
      .getByRole("link", { name: "Особистий кабінет" });
    await expect(mobileProfileLink).toBeVisible();
    await mobileProfileLink.click();

    expect(page.url()).not.toContain("/profile");
    // Unauthenticated buyers are redirected from /account to the login page.
    await expect(page).toHaveURL(/\/account\/login$/);
    await expect(
      page.getByRole("heading", { name: "Вхід у кабінет покупця" }),
    ).toBeVisible();
  });

  test("desktop header profile action navigates to the buyer cabinet without visiting /profile", async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "chromium-desktop",
      "Desktop header action is only visible on desktop viewports",
    );

    await mockCustomerMe401(page);
    await page.goto("/");
    const desktopProfileLink = page
      .locator(".site-header__actions")
      .getByRole("link", { name: "Особистий кабінет покупця" });
    await expect(desktopProfileLink).toBeVisible();
    await desktopProfileLink.click();

    expect(page.url()).not.toContain("/profile");
    await expect(page).toHaveURL(/\/account\/login$/);
    await expect(
      page.getByRole("heading", { name: "Вхід у кабінет покупця" }),
    ).toBeVisible();
  });

  test("desktop header shows the buyer first name when the cabinet probe succeeds", async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "chromium-desktop",
      "Desktop header action is only visible on desktop viewports",
    );

    await mockCustomerMe(page);
    await page.goto("/");
    const desktopProfileLink = page
      .locator(".site-header__actions")
      .getByRole("link", { name: "Особистий кабінет покупця" });
    await expect(desktopProfileLink).toBeVisible();
    await expect(desktopProfileLink).toContainText("Олена");
    await desktopProfileLink.click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.locator("h1")).toContainText("Особистий кабінет покупця");
  });
});
