import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:3101" });

async function fillInquiry(page: import("@playwright/test").Page) {
  await page.getByLabel("Ваше ім’я").fill("Бета тест");
  await page
    .getByLabel("Електронна пошта для відповіді")
    .fill("beta@example.ua");
  await page
    .getByRole("textbox", { name: "Повідомлення майстру" })
    .fill("Підкажіть, будь ласка, подробиці.");
  await page.getByRole("checkbox").check();
}

async function expectFeedbackInView(
  page: import("@playwright/test").Page,
  status: import("@playwright/test").Locator,
) {
  await expect(status).toBeFocused();
  const box = await status.boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const header = await page.locator(".site-header").boundingBox();
  expect(header).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(header!.y + header!.height + 8);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
}

test.describe("beta buyer mobile feedback", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
  });

  test("keeps success and failure feedback below the sticky header", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    let responseStatus = 202;
    await page.route("**/showcase/api/listings/lst_cup/inquiry", (route) =>
      route.fulfill({
        status: responseStatus,
        json: { status: responseStatus === 202 ? "sent" : "error" },
      }),
    );

    for (const width of [320, 360, 375, 390, 728, 768, 799, 1366]) {
      for (const height of [667, 800]) {
        for (const status of [202, 500]) {
          responseStatus = status;
          await page.setViewportSize({ width, height });
          await page.goto("/catalog/keramika-i-posud/lst_cup");
          await fillInquiry(page);
          await page.getByRole("button", { name: "Надіслати запит" }).click();

          const feedback = page.locator(
            "#showcase-inquiry .showcase-inquiry__feedback",
          );
          await expect(feedback).toContainText(
            status === 202 ? "Запит прийнято" : "Не вдалося надіслати запит",
          );
          await expectFeedbackInView(page, feedback);
        }
      }
    }
  });

  test("focuses and reveals acceptance after the form is replaced", async ({
    page,
  }) => {
    await page.route("**/showcase/api/listings/lst_cup/inquiry", (route) =>
      route.fulfill({ status: 202, json: { status: "sent" } }),
    );
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await fillInquiry(page);
    await page.getByRole("button", { name: "Надіслати запит" }).click();

    const confirmation = page.locator("#showcase-inquiry").getByRole("status");
    await expect(confirmation).toContainText("Запит прийнято");
    await expectFeedbackInView(page, confirmation);
  });

  test("reveals, focuses, and supports retry after server failure", async ({
    page,
  }) => {
    let attempt = 0;
    await page.route("**/showcase/api/listings/lst_cup/inquiry", (route) => {
      attempt += 1;
      return route.fulfill({
        status: attempt === 1 ? 500 : 202,
        json: { status: attempt === 1 ? "error" : "sent" },
      });
    });
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await fillInquiry(page);
    await page.getByRole("button", { name: "Надіслати запит" }).click();

    const feedback = page.locator(
      "#showcase-inquiry .showcase-inquiry__feedback",
    );
    await expect(feedback).toContainText("Не вдалося надіслати запит");
    await expectFeedbackInView(page, feedback);
    await expect(page.getByLabel("Ваше ім’я")).toHaveValue("Бета тест");
    await expect(
      page.getByRole("textbox", { name: "Повідомлення майстру" }),
    ).toHaveValue("Підкажіть, будь ласка, подробиці.");

    await page.getByRole("button", { name: "Надіслати запит" }).click();
    await expect(feedback).toContainText("Запит прийнято");
    await expectFeedbackInView(page, feedback);
    expect(attempt).toBe(2);
  });

  for (const [name, response] of [
    ["invalid request", { status: 400, json: { error: "invalid" } }],
    ["rate limit", { status: 429, json: { error: "rate_limited" } }],
    ["changed quote", { status: 409, json: { current_quote: null } }],
  ] as const) {
    test(`reveals and focuses feedback for ${name}`, async ({ page }) => {
      await page.route("**/showcase/api/listings/lst_cup/inquiry", (route) =>
        route.fulfill(response),
      );
      await page.goto("/catalog/keramika-i-posud/lst_cup");
      await fillInquiry(page);
      await page.getByRole("button", { name: "Надіслати запит" }).click();

      const feedback = page.locator(
        "#showcase-inquiry .showcase-inquiry__feedback",
      );
      await expect(feedback).toBeVisible();
      await expectFeedbackInView(page, feedback);
    });
  }
});

async function headerGeometry(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const header = document.querySelector(".site-header");
    if (!header) throw new Error("site header missing");
    const probe = document.createElement("div");
    probe.style.height = "var(--header-height)";
    document.body.append(probe);
    const headerHeightVar = probe.getBoundingClientRect().height;
    probe.className = "showcase-inquiry__feedback";
    const feedbackMargin = parseFloat(getComputedStyle(probe).scrollMarginTop);
    probe.remove();
    const rows = new Set(
      [...document.querySelectorAll(".site-navigation__link")]
        .filter((link) => link.getClientRects().length > 0)
        .map((link) => Math.round(link.getBoundingClientRect().top)),
    ).size;
    return {
      height: header.getBoundingClientRect().height,
      headerHeightVar,
      feedbackMargin,
      rows,
    };
  });
}

test.describe("sticky header geometry", () => {
  const widths = [320, 375, 728, 760, 768, 780, 799, 800, 1024, 1280, 1366];

  for (const [name, url] of [
    ["showcase", "/catalog/keramika-i-posud/lst_cup"],
    ["demo", "http://127.0.0.1:3100/catalog"],
  ] as const) {
    test(`${name} header stays one row and matches --header-height`, async ({
      page,
    }) => {
      await page.goto(url);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 800 });
        const geometry = await headerGeometry(page);
        const context = `${name} at ${width}px: ${JSON.stringify(geometry)}`;
        expect(geometry.rows, context).toBeLessThanOrEqual(1);
        expect(
          Math.abs(geometry.height - geometry.headerHeightVar),
          context,
        ).toBeLessThanOrEqual(0.5);
        expect(geometry.feedbackMargin, context).toBeGreaterThanOrEqual(
          geometry.height + 8,
        );
      }
    });
  }
});

test.describe("beta buyer catalog", () => {
  test("counts categories within the selected offer type", async ({ page }) => {
    await page.goto("/catalog?type=service");
    await expect(
      page.getByRole("link", { name: "Усі (1)", exact: true }),
    ).toBeVisible();
    const category = page
      .locator('nav[aria-label="Категорії"] a[href*="/catalog/"]')
      .first();
    await expect(category).toBeVisible();
    const categoryCount = Number(
      (await category.innerText()).match(/\((\d+)\)/)?.[1],
    );
    expect(categoryCount).toBe(1);

    await category.click();
    await expect(page).toHaveURL(/\/catalog\/tilesni-praktyky\?type=service/);
    await expect(page.locator(".showcase-result-count")).toContainText(
      `Позицій у каталозі: ${categoryCount}`,
    );
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(categoryCount);

    await page.goto("/catalog?type=service&q=чашка");
    await expect(page.locator(".showcase-result-count")).toContainText(
      "За цим запитом позицій не знайдено",
    );
    await expect(page.locator('nav[aria-label="Категорії"]')).toHaveCount(0);
  });

  test("brings the first real listing closer to the first mobile viewport", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/catalog");
    const firstListing = page
      .locator("main article:not([data-demo-product])")
      .first();
    await expect(firstListing).toBeVisible();
    const box = await firstListing.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeLessThan(700);
  });

  test("keeps demo section titles in heading navigation when collapsed", async ({
    page,
  }) => {
    await page.goto("/people");
    const demoHeading = page.getByRole("heading", { name: "Демо-майстри" });
    await expect(demoHeading).toBeVisible();
    await expect(
      page.locator("[data-demo-people] details"),
    ).not.toHaveAttribute("open");
  });
});
