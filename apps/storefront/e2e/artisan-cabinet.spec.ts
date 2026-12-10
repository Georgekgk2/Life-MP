import { expect, test, type Page } from "@playwright/test";

type MockListing = {
  id: string;
  vendor_id: string;
  title: string;
  description: string;
  listing_type: "product" | "service";
  category_slug: string | null;
  price_uah: number | null;
  service_format: "offline_studio" | "online" | "on_site" | null;
  duration: string | null;
  state:
    | "draft"
    | "submitted"
    | "under_review"
    | "changes_requested"
    | "approved"
    | "published"
    | "rejected"
    | "archived";
};

function setupMockArtisanBackend(page: Page) {
  let isAuthenticated = false;
  let listingCounter = 1;
  const capturedCreatePayloads: Record<string, unknown>[] = [];
  let profileState = {
    vendor: {
      id: "vnd_e2e_01",
      handle: "hlyna-svitlo",
      name: "Майстерня «Глина та Світло»",
      status: "pending",
    },
    profile: {
      id: "vprof_e2e_01",
      display_name: "Олена Ковальчук",
      location: "Львів" as string | null,
      summary: "Авторська кераміка ручної роботи." as string | null,
    },
    membership: {
      id: "vmem_e2e_01",
      role: "owner",
      active: true,
    },
  };
  let listings: MockListing[] = [];

  const registerRoutes = async () => {
    await page.route("**/api/auth/vendor/emailpass/register", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ token: "mock-reg-token" }),
      });
    });

    await page.route("**/api/vendor/marketplace/register", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      profileState = {
        ...profileState,
        vendor: {
          ...profileState.vendor,
          name: String(body.workshop_name ?? profileState.vendor.name),
          handle: String(body.handle ?? "hlyna-svitlo"),
        },
        profile: {
          ...profileState.profile,
          display_name: String(
            body.display_name ?? profileState.profile.display_name,
          ),
          location: (body.location as string | null) ?? null,
          summary: (body.summary as string | null) ?? null,
        },
      };
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(profileState),
      });
    });

    await page.route("**/api/auth/vendor/emailpass", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ token: "mock-auth-token" }),
      });
    });

    await page.route("**/api/auth/session", async (route) => {
      const method = route.request().method();
      if (method === "POST") {
        isAuthenticated = true;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ user: { id: "vnd_e2e_01" } }),
        });
        return;
      }
      if (method === "DELETE") {
        isAuthenticated = false;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ success: true }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route("**/api/vendor/marketplace/profile", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ message: "Unauthorized" }),
        });
        return;
      }

      if (route.request().method() === "PATCH") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        profileState = {
          ...profileState,
          profile: {
            ...profileState.profile,
            display_name: String(
              body.display_name ?? profileState.profile.display_name,
            ),
            location: (body.location as string | null) ?? null,
            summary: (body.summary as string | null) ?? null,
          },
        };
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(profileState),
      });
    });

    await page.route(
      "**/api/vendor/marketplace/listings/*/submit",
      async (route) => {
        if (!isAuthenticated) {
          await route.fulfill({ status: 401, body: "{}" });
          return;
        }
        const url = route.request().url();
        const match = url.match(/\/listings\/([^/]+)\/submit/);
        const id = match?.[1];
        const target = listings.find((item) => item.id === id);
        if (!target) {
          await route.fulfill({ status: 404, body: "{}" });
          return;
        }
        target.state = "submitted";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ listing: target }),
        });
      },
    );

    await page.route("**/api/vendor/marketplace/listings/*", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({ status: 401, body: "{}" });
        return;
      }
      if (route.request().method() === "PATCH") {
        const url = route.request().url();
        const id = url.split("/").pop();
        const body = route.request().postDataJSON() as Record<string, unknown>;
        const target = listings.find((item) => item.id === id);
        if (!target) {
          await route.fulfill({ status: 404, body: "{}" });
          return;
        }
        target.title = String(body.title ?? target.title);
        target.description = String(body.description ?? target.description);
        target.category_slug = (body.category_slug as string | null) ?? null;
        target.price_uah = Number(body.price_uah ?? target.price_uah);
        target.listing_type =
          body.listing_type === "service" ? "service" : "product";
        target.service_format =
          target.listing_type === "service"
            ? ((body.service_format as MockListing["service_format"]) ?? null)
            : null;
        target.duration =
          target.listing_type === "service"
            ? ((body.duration as string | null) ?? null)
            : null;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ listing: target }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route("**/api/vendor/marketplace/listings", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ message: "Unauthorized" }),
        });
        return;
      }

      if (route.request().method() === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ listings }),
        });
        return;
      }

      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        capturedCreatePayloads.push(body);
        const created: MockListing = {
          id: `lst_e2e_${listingCounter++}`,
          vendor_id: "vnd_e2e_01",
          title: String(body.title),
          description: String(body.description),
          listing_type: body.listing_type === "service" ? "service" : "product",
          category_slug: (body.category_slug as string | null) ?? null,
          price_uah: Number(body.price_uah),
          service_format:
            body.listing_type === "service"
              ? ((body.service_format as MockListing["service_format"]) ?? null)
              : null,
          duration:
            body.listing_type === "service"
              ? ((body.duration as string | null) ?? null)
              : null,
          state: "draft",
        };
        listings = [created, ...listings];
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({ listing: created }),
        });
        return;
      }

      await route.fallback();
    });
  };

  return {
    registerRoutes,
    getCreatePayloads: () => capturedCreatePayloads,
  };
}

async function expectNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasOverflow).toBe(false);
}

test.describe("Real Artisan Cabinet E2E", () => {
  test("full registration, cabinet management, moderation submit, logout, and login flow", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const hydrationErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (msg) => {
      if (
        msg.type() === "error" &&
        msg.text().toLowerCase().includes("hydration")
      ) {
        hydrationErrors.push(msg.text());
      }
    });

    const backend = setupMockArtisanBackend(page);
    await backend.registerRoutes();

    // 1. Homepage CTA link to /artisan/register
    await page.goto("/");
    const registerCta = page.getByRole("link", {
      name: "Зареєструвати кабінет майстра",
    });
    await expect(registerCta).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await registerCta.click();
    await expect(page).toHaveURL("/artisan/register");

    // Chatbot hidden on /artisan/*
    await expect(page.locator(".chatbot-root")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    // 2. Registration validation errors
    await page
      .getByRole("button", { name: "Зареєструвати кабінет майстра" })
      .click();
    await expect(page.getByLabel(/Електронна пошта/)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(page.getByText(/Потрібно надати згоду/)).toBeVisible();

    // 3. Complete 3-step registration
    await page.getByLabel(/Електронна пошта/).fill("olena@craft.ua");
    await page.getByLabel(/^Пароль/).fill("StrongPassword123!");
    await page.getByLabel(/Підтвердження пароля/).fill("StrongPassword123!");
    await page
      .getByLabel(/Назва майстерні або бренду/)
      .fill("Майстерня «Глина та Світло»");
    await page.getByLabel(/Ім’я майстра/).fill("Олена Ковальчук");
    await page.getByLabel(/Коротка адреса майстерні/).fill("hlyna-svitlo");
    await page.getByLabel(/Місто або регіон/).fill("Львів");
    await page
      .getByLabel(/Коротко про ремесло/)
      .fill("Авторська кераміка з карпатської глини.");
    await page.locator("#artisan-reg-terms").check({ force: true });
    await page.locator("#artisan-reg-privacy").check({ force: true });
    await page
      .getByRole("button", { name: "Зареєструвати кабінет майстра" })
      .click();

    await expect(page).toHaveURL("/artisan/cabinet");
    await expect(
      page.getByRole("heading", { name: "Майстерня «Глина та Світло»" }),
    ).toBeVisible();
    await expect(
      page.getByText("Додайте перший виріб або послугу"),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Verify zero auth tokens persisted in browser storage
    const storageSnapshot = await page.evaluate(() => ({
      localKeys: Object.keys(window.localStorage),
      sessionKeys: Object.keys(window.sessionStorage),
      localValues: Object.values(window.localStorage),
      sessionValues: Object.values(window.sessionStorage),
    }));
    const serializedStorage = JSON.stringify(storageSnapshot);
    expect(serializedStorage).not.toContain("mock-reg-token");
    expect(serializedStorage).not.toContain("mock-auth-token");

    // 4. Edit profile via PATCH /profile
    await page.getByRole("button", { name: "Редагувати профіль" }).click();
    await page.getByLabel(/Місто або регіон/).fill("Івано-Франківськ");
    await page.getByRole("button", { name: "Зберегти профіль" }).click();
    await expect(page.getByRole("status")).toContainText(
      "Профіль майстерні успішно оновлено",
    );
    await expect(page.getByText(/Івано-Франківськ/)).toBeVisible();

    // 5. Create a product draft
    await page.getByRole("button", { name: "Додати позицію" }).click();
    await page.getByLabel(/Назва виробу/).fill("Керамічний глечик «Роса»");
    await page.getByLabel(/Категорія/).selectOption("dim");
    await page
      .getByLabel(/Опис виробу/)
      .fill(
        "Глечик ручної роботи з натуральної глини, випалений у дров’яній печі.",
      );
    await page.getByLabel(/Ціна, гривні/).fill("780");
    await page.getByRole("button", { name: "Зберегти чернетку" }).click();
    await expect(
      page.getByRole("heading", { name: "Керамічний глечик «Роса»" }),
    ).toBeVisible();
    expect("service_format" in (backend.getCreatePayloads()[0] ?? {})).toBe(
      false,
    );

    // 6. Create a service draft with format & duration
    await page.getByRole("button", { name: "Додати позицію" }).click();
    await page.getByLabel("Послуга / майстер-клас").check();
    await page
      .getByLabel(/Назва послуги або майстер-класу/)
      .fill("Майстер-клас із ліплення чашки");
    await page.getByLabel(/Категорія/).selectOption("maisteria");
    await page.getByLabel(/Формат проведення/).selectOption("offline_studio");
    await page.getByLabel(/Тривалість/).fill("2 години");
    await page
      .getByLabel(/Опис послуги або програми/)
      .fill(
        "Спокійне практичне заняття у майстерні з ручного ліплення власної чашки.",
      );
    await page.getByLabel(/Вартість послуги, гривні/).fill("1100");
    await page.getByRole("button", { name: "Зберегти чернетку" }).click();
    await expect(
      page.getByRole("heading", { name: "Майстер-клас із ліплення чашки" }),
    ).toBeVisible();
    await expect(page.getByText(/Офлайн у майстерні/)).toBeVisible();

    // 7. Edit product draft
    await page
      .getByRole("button", { name: "Редагувати: Керамічний глечик «Роса»" })
      .click();
    await page
      .getByLabel(/Назва виробу/)
      .fill("Керамічний глечик «Ранкова роса»");
    await page.getByRole("button", { name: "Зберегти зміни" }).click();
    await expect(
      page.getByRole("heading", { name: "Керамічний глечик «Ранкова роса»" }),
    ).toBeVisible();

    // 8. Submit product draft to moderation
    await page
      .getByRole("button", {
        name: "Надіслати на модерацію: Керамічний глечик «Ранкова роса»",
      })
      .click();
    await expect(page.getByRole("status")).toContainText(
      "надіслано на модерацію",
    );
    await expect(page.getByText("Надіслано на перевірку")).toBeVisible();

    // 9. Logout -> redirects to /artisan/login
    await page.getByRole("button", { name: "Вийти" }).click();
    await expect(page).toHaveURL("/artisan/login");
    await expectNoHorizontalOverflow(page);

    // 10. Unauthenticated /artisan/cabinet renders login/register prompt
    await page.goto("/artisan/cabinet");
    await expect(
      page.getByRole("heading", { name: "Увійдіть у кабінет майстра" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Увійти в кабінет" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Зареєструвати кабінет майстра" }),
    ).toBeVisible();

    // 11. Login flow -> back to /artisan/cabinet
    await page.getByRole("link", { name: "Увійти в кабінет" }).click();
    await expect(page).toHaveURL("/artisan/login");
    await page.getByLabel(/Електронна пошта/).fill("olena@craft.ua");
    await page.getByLabel(/Пароль/).fill("StrongPassword123!");
    await page.getByRole("button", { name: "Увійти в кабінет" }).click();
    await expect(page).toHaveURL("/artisan/cabinet");
    await expect(
      page.getByRole("heading", { name: "Майстерня «Глина та Світло»" }),
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(hydrationErrors).toEqual([]);
  });

  test("recovers cleanly from a 409 handle collision on Step 2 without repeating Step 1", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page);
    await backend.registerRoutes();

    let step1Calls = 0;
    await page.route("**/api/auth/vendor/emailpass/register", async (route) => {
      step1Calls += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ token: "mock-reg-token-retry" }),
      });
    });

    let step2Attempts = 0;
    await page.route("**/api/vendor/marketplace/register", async (route) => {
      step2Attempts += 1;
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (body.handle === "taken-handle") {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ message: "Handle already exists" }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto("/artisan/register");
    await page.getByLabel(/Електронна пошта/).fill("retry@craft.ua");
    await page.getByLabel(/^Пароль/).fill("StrongPassword123!");
    await page.getByLabel(/Підтвердження пароля/).fill("StrongPassword123!");
    await page
      .getByLabel(/Назва майстерні або бренду/)
      .fill("Майстерня «Тепла Глина»");
    await page.getByLabel(/Ім’я майстра/).fill("Ірина Мельник");
    await page.getByLabel(/Коротка адреса майстерні/).fill("taken-handle");
    await page.locator("#artisan-reg-terms").check({ force: true });
    await page.locator("#artisan-reg-privacy").check({ force: true });
    await page
      .getByRole("button", { name: "Зареєструвати кабінет майстра" })
      .click();

    await expect(
      page
        .getByRole("form", { name: "Форма реєстрації кабінету майстра" })
        .getByRole("alert"),
    ).toContainText(
      "Така коротка адреса майстерні або профіль уже зайняті. Оберіть іншу адресу та спробуйте ще раз.",
    );
    expect(step1Calls).toBe(1);
    expect(step2Attempts).toBe(1);

    await page.getByLabel(/Коротка адреса майстерні/).fill("tepla-hlyna");
    await page
      .getByRole("button", { name: "Зареєструвати кабінет майстра" })
      .click();

    await expect(page).toHaveURL("/artisan/cabinet");
    await expect(
      page.getByRole("heading", { name: "Майстерня «Тепла Глина»" }),
    ).toBeVisible();
    expect(step1Calls).toBe(1);
    expect(step2Attempts).toBe(2);

    const storageSnapshot = await page.evaluate(() => ({
      localValues: Object.values(window.localStorage),
      sessionValues: Object.values(window.sessionStorage),
    }));
    expect(JSON.stringify(storageSnapshot)).not.toContain(
      "mock-reg-token-retry",
    );
  });
});
