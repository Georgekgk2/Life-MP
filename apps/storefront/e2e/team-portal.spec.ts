import { expect, test, type Page } from "@playwright/test";

type MockApplication = {
  id: string;
  name: string;
  workshop_name: string;
  category: string;
  description: string;
  email: string;
  phone: string;
  portfolio_url: string | null;
  status: "pending" | "under_review" | "approved" | "rejected";
  reviewer_notes: string | null;
  created_at: string;
};

type MockListing = {
  id: string;
  vendor_id: string;
  title: string;
  description: string;
  category_slug: string | null;
  listing_type: "product" | "service";
  price_uah: number | null;
  price_variants?: Array<{
    label: string;
    price_uah: number;
    description?: string | null;
  }>;
  service_format: "offline_studio" | "online" | "on_site" | null;
  duration: string | null;
  state:
    | "submitted"
    | "under_review"
    | "changes_requested"
    | "approved"
    | "rejected";
  submitted_at: string;
  updated_at: string;
  vendor: { id: string; name: string };
  automated_flag?: {
    reasons: string[];
    risk_level: string | null;
    created_at: string | null;
  } | null;
  media: Array<{
    id: string;
    position: number;
    mime_type: string;
    width: number;
    height: number;
    size_bytes: number;
    created_at: string;
  }>;
  latest_decision: {
    to_state: string;
    rationale: string | null;
    created_at: string;
  } | null;
  decision_history?: Array<{
    to_state: string;
    rationale: string | null;
    created_at: string;
  }>;
};

// Minimal 1x1 transparent PNG buffer for mocked photo responses
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

function setupMockTeamBackend(page: Page) {
  let isAuthenticated = false;
  const applications: MockApplication[] = [
    {
      id: "app_e2e_01",
      name: "Оксана Мельник",
      workshop_name: "Медова Майстерня",
      category: "gastronomy",
      description:
        "Натуральний карпатський мед та свічки з вощини ручної роботи.",
      email: "oksana@med.ua",
      phone: "+380501234567",
      portfolio_url: "https://instagram.com/medova_craft",
      status: "pending",
      reviewer_notes: null,
      created_at: new Date(Date.now() - 3600000).toISOString(),
    },
  ];

  const listings: MockListing[] = [
    {
      id: "lst_e2e_01",
      vendor_id: "vnd_01",
      title: "Липовий мед з лісових пасік",
      description:
        "Натуральний липовий мед врожаю 2026 року без штучних домішок.",
      category_slug: "dim",
      listing_type: "product",
      price_uah: 350,
      price_variants: [
        { label: "250 г", price_uah: 350 },
        { label: "500 г", price_uah: 620 },
      ],
      service_format: null,
      duration: null,
      state: "submitted",
      submitted_at: new Date(Date.now() - 7200000).toISOString(),
      updated_at: new Date(Date.now() - 7200000).toISOString(),
      vendor: { id: "vnd_01", name: "Медова Майстерня" },
      automated_flag: {
        reasons: ["Опис обіцяє лікувальний ефект."],
        risk_level: "high",
        created_at: new Date(Date.now() - 7100000).toISOString(),
      },
      media: [
        {
          id: "med_e2e_01",
          position: 0,
          mime_type: "image/png",
          width: 800,
          height: 600,
          size_bytes: 12000,
          created_at: new Date().toISOString(),
        },
      ],
      latest_decision: null,
    },
    {
      id: "lst_e2e_02",
      vendor_id: "vnd_02",
      title: "Банна церемонія",
      description: "Спокійна зустріч у теплому просторі.",
      category_slug: "tilesni-praktyky",
      listing_type: "service",
      price_uah: 1200,
      price_variants: [
        {
          label: "З картами",
          price_uah: 1200,
          description: "Робота з запитом через метафоричні карти.",
        },
      ],
      service_format: "offline_studio",
      duration: "90 хвилин",
      state: "submitted",
      submitted_at: new Date(Date.now() - 3600000).toISOString(),
      updated_at: new Date(Date.now() - 3600000).toISOString(),
      vendor: { id: "vnd_02", name: "Простір тепла" },
      media: [],
      latest_decision: null,
    },
  ];

  const registerRoutes = async () => {
    await page.route("**/team/api/login", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (body.password === "WrongPassword123") {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            code: "unauthorized",
            message: "Authentication required.",
          }),
        });
        return;
      }

      isAuthenticated = true;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "Set-Cookie":
            "life_team_session=staff-test-token-e2e; Path=/team; HttpOnly; SameSite=Strict",
        },
        body: JSON.stringify({
          user: { id: "usr_mod_1", email: "moderator@life.ua" },
          role: "compliance_reviewer",
        }),
      });
    });

    await page.route("**/team/api/me", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            code: "unauthorized",
            message: "Authentication required.",
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: { id: "usr_mod_1", email: "moderator@life.ua" },
          role: "compliance_reviewer",
        }),
      });
    });

    await page.route("**/team/api/logout", async (route) => {
      isAuthenticated = false;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "Set-Cookie":
            "life_team_session=; Path=/team; Max-Age=0; HttpOnly; SameSite=Strict",
        },
        body: JSON.stringify({ ok: true }),
      });
    });

    await page.route("**/team/api/applications/*/review", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({ status: 401, body: "{}" });
        return;
      }
      const url = route.request().url();
      const match = url.match(/\/applications\/([^/]+)\/review/);
      const id = match?.[1];
      const target = applications.find((app) => app.id === id);
      if (!target) {
        await route.fulfill({ status: 404, body: "{}" });
        return;
      }
      const body = route.request().postDataJSON() as {
        status: MockApplication["status"];
        reviewer_notes?: string;
      };
      target.status = body.status;
      if (body.reviewer_notes !== undefined) {
        target.reviewer_notes = body.reviewer_notes || null;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          artisan_application: target,
          notification: "queued",
        }),
      });
    });

    await page.route("**/team/api/applications*", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({ status: 401, body: "{}" });
        return;
      }
      const url = new URL(route.request().url());
      const statusFilter = url.searchParams.get("status");
      const filtered = statusFilter
        ? applications.filter((app) => app.status === statusFilter)
        : applications;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          artisan_applications: filtered,
          count: filtered.length,
        }),
      });
    });

    await page.route("**/team/api/listings/*/media/*", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({ status: 401, body: "" });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        headers: {
          "Cache-Control": "private, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        },
        body: TINY_PNG,
      });
    });

    await page.route("**/team/api/listings/*/moderation", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({ status: 401, body: "{}" });
        return;
      }
      const url = route.request().url();
      const match = url.match(/\/listings\/([^/]+)\/moderation/);
      const id = match?.[1];
      const target = listings.find((item) => item.id === id);
      if (!target) {
        await route.fulfill({ status: 404, body: "{}" });
        return;
      }
      const body = route.request().postDataJSON() as {
        target_state: MockListing["state"];
        rationale?: string;
        expected_updated_at: string;
      };
      expect(body.expected_updated_at).toBe(target.updated_at);
      target.state = body.target_state;
      const createdAt = new Date().toISOString();
      target.updated_at = createdAt;
      const decision = {
        to_state: body.target_state,
        rationale: body.rationale ?? null,
        created_at: createdAt,
      };
      target.latest_decision = decision;
      target.decision_history = [decision, ...(target.decision_history ?? [])];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          listing: target,
          decision: target.latest_decision,
          notification: "queued",
        }),
      });
    });

    await page.route("**/team/api/listings*", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({ status: 401, body: "{}" });
        return;
      }
      const url = new URL(route.request().url());
      const stateFilter = url.searchParams.get("state");
      const filtered = stateFilter
        ? listings.filter((item) => item.state === stateFilter)
        : listings;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          listings: filtered,
          count: filtered.length,
        }),
      });
    });
  };

  return {
    registerRoutes,
    setAuthenticated: (val: boolean) => {
      isAuthenticated = val;
    },
  };
}

async function expectNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasOverflow).toBe(false);
}

test.describe("Team Moderation Portal E2E", () => {
  test("unauthenticated access redirects to /team/login, validation works, staff login succeeds, queues and actions operate, and logout completes", async ({
    page,
    baseURL,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const screenshotDir = process.env["TEAM_SCREENSHOTS_DIR"];
    const proj = testInfo.project.name;

    const backend = setupMockTeamBackend(page);
    await backend.registerRoutes();

    // 1. Direct navigation to /team without cookie -> redirects to /team/login
    await page.goto("/team");
    await expect(page).toHaveURL(/\/team\/login/);
    await expect(
      page.getByRole("heading", { name: "Вхід для команди" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/01-login-form-${proj}.png`,
      });
    }

    // 2. Form client validation on /team/login
    const submitBtn = page.getByRole("button", { name: "Увійти" });
    await submitBtn.click();
    await expect(page.locator("#team-login-email")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(page.getByText("Вкажіть електронну пошту")).toBeVisible();
    await expect(page.getByText("Вкажіть пароль")).toBeVisible();

    // Invalid email format validation
    await page.locator("#team-login-email").fill("invalid-email");
    await submitBtn.click();
    await expect(
      page.getByText("Вкажіть коректну адресу електронної пошти"),
    ).toBeVisible();

    // 3. Invalid credentials error display
    await page.locator("#team-login-email").fill("moderator@life.ua");
    await page.locator("#team-login-password").fill("WrongPassword123");
    await submitBtn.click();
    await expect(
      page.getByRole("form", { name: "Вхід для команди" }).getByRole("alert"),
    ).toContainText("Неправильна пошта або пароль");

    // 4. Successful login -> navigates to /team
    // Also inject cookie to browser context for server-component render on /team
    const urlObj = new URL(baseURL ?? "http://127.0.0.1:3100");
    await page.context().addCookies([
      {
        name: "life_team_session",
        value: "staff-test-token-e2e",
        domain: urlObj.hostname,
        path: "/team",
        httpOnly: true,
        sameSite: "Strict",
      },
    ]);

    await page.locator("#team-login-password").fill("CorrectPassword123!");
    await submitBtn.click();
    await expect(page).toHaveURL("/team");

    // 5. Team dashboard header and role verification
    await expect(
      page.getByRole("heading", { name: "Модерація", level: 1 }),
    ).toBeVisible();
    await expect(page.getByText("moderator@life.ua · Модератор")).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 6. Tabs exist with counts: «Заявки майстрів» and «Вироби та послуги»
    const appsTab = page.getByRole("tab", { name: /Заявки майстрів/ });
    const listingsTab = page.getByRole("tab", { name: /Вироби та послуги/ });
    await expect(appsTab).toBeVisible();
    await expect(listingsTab).toBeVisible();

    // 7. Applications tab verification
    await expect(
      page.getByRole("heading", { name: "Медова Майстерня" }),
    ).toBeVisible();
    await expect(page.getByText("Оксана Мельник")).toBeVisible();
    await expect(page.getByText("Натуральний карпатський мед")).toBeVisible();
    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/02-dashboard-applications-${proj}.png`,
      });
    }

    // Portfolio link with noopener noreferrer nofollow
    const portfolioLink = page.getByRole("link", {
      name: "https://instagram.com/medova_craft",
    });
    await expect(portfolioLink).toHaveAttribute("target", "_blank");
    await expect(portfolioLink).toHaveAttribute(
      "rel",
      "noopener noreferrer nofollow",
    );

    // Approve application opens confirmation dialog with internal note field
    const approveBtn = page.getByRole("button", {
      name: "Схвалити: Медова Майстерня",
    });
    await approveBtn.click();

    const dialog = page.locator("dialog.team-dialog:not(.team-dialog--photo)");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "Схвалити заявку?" }),
    ).toBeVisible();
    await expect(
      dialog.getByText("Внутрішня нотатка — майстер її не побачить"),
    ).toBeVisible();
    await expect(
      dialog.getByText("Майстру буде надіслано лист про це рішення"),
    ).toBeVisible();
    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/03-dialog-approve-${proj}.png`,
      });
    }

    // Confirm approval
    await dialog.getByRole("button", { name: "Так, схвалити" }).click();
    await expect(dialog).not.toBeVisible();
    await expect(
      page.getByText("Лист майстру поставлено в чергу на надсилання"),
    ).toBeVisible();

    // 8. Listings tab verification
    await listingsTab.click();
    await expect(listingsTab).toHaveAttribute("aria-selected", "true");
    await expectNoHorizontalOverflow(page);

    // Closed beta and medical claims compliance reminders
    await expect(
      page.getByText("Схвалені позиції показуємо покупцям"),
    ).toBeVisible();
    await expect(
      page.getByText("Перед схваленням перевірте обіцянки про здоров’я"),
    ).toBeVisible();

    // Listing card details
    await expect(
      page.getByRole("heading", { name: "Липовий мед з лісових пасік" }),
    ).toBeVisible();
    await expect(page.getByText("від 350 ₴", { exact: true })).toBeVisible();
    const flagNote = page.getByRole("complementary", {
      name: "Автоматична перевірка",
    });
    await expect(flagNote).toHaveCount(1);
    await expect(flagNote).toContainText(
      "Автоматична перевірка позначила позицію",
    );
    await expect(flagNote).toContainText("Опис обіцяє лікувальний ефект.");
    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/04-dashboard-listings-${proj}.png`,
      });
    }

    // Photo gallery dialog
    const photoThumb = page.getByRole("button", { name: /Збільшити/ });
    await expect(photoThumb).toBeVisible();
    await photoThumb.click();
    const photoDialog = page.locator("dialog.team-dialog--photo");
    await expect(photoDialog).toBeVisible();
    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/05-dialog-photo-${proj}.png`,
      });
    }
    await photoDialog.getByRole("button", { name: "Закрити" }).click();
    await expect(photoDialog).not.toBeVisible();

    // Moderation action: "Повернути на доопрацювання" requires rationale
    const returnBtn = page.getByRole("button", {
      name: "Повернути на доопрацювання: Липовий мед з лісових пасік",
    });
    await returnBtn.click();
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText("Додаткове застереження покупцю не показується."),
    ).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "Повернути на доопрацювання?" }),
    ).toBeVisible();
    await expect(dialog.getByText("Майстер побачить цей текст")).toBeVisible();
    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/06-dialog-return-${proj}.png`,
      });
    }

    // Confirm without rationale shows validation error
    const confirmReturnBtn = dialog.getByRole("button", {
      name: "Повернути майстру",
    });
    const variant = dialog.getByRole("combobox", {
      name: "До якого варіанта?",
    });
    await variant.selectOption("1");
    await dialog.getByRole("textbox").fill("   ");
    await confirmReturnBtn.click();
    await expect(variant).toHaveValue("1");
    await expect(dialog.getByRole("textbox")).toBeFocused();
    await expect(
      dialog.getByText("Напишіть пояснення для майстра."),
    ).toBeVisible();

    // Fill rationale and confirm
    await dialog
      .getByRole("textbox")
      .fill("Будь ласка, приберіть твердження про лікувальні властивості.");
    const submitted = page.waitForRequest("**/team/api/listings/*/moderation");
    await confirmReturnBtn.click();
    expect((await submitted).postDataJSON().rationale).toBe(
      "Варіант №2 — 500 г\nБудь ласка, приберіть твердження про лікувальні властивості.",
    );
    await expect(dialog).not.toBeVisible();
    await expect(
      page.getByText("Лист майстру поставлено в чергу на надсилання"),
    ).toBeVisible();

    const cardServiceReturn = page.getByRole("button", {
      name: "Повернути на доопрацювання: Банна церемонія",
    });
    await cardServiceReturn.click();
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        "У цій практиці використовують метафоричні карти. Якщо ви або хтось поруч у безпосередній небезпеці, телефонуйте",
      ),
    ).toBeVisible();
    await expect(
      dialog.getByRole("link", { name: "Зателефонувати 112" }),
    ).toHaveAttribute("href", "tel:112");
    await dialog.getByRole("button", { name: "Скасувати" }).click();
    await expect(dialog).not.toBeVisible();

    // 9. Logout
    const logoutBtn = page.getByRole("button", { name: "Вийти" });
    await logoutBtn.click();
    await expect(page).toHaveURL(/\/team\/login/);

    expect(pageErrors).toHaveLength(0);
  });
});
