import { test, expect, type Page } from "@playwright/test";
import { openCabinetSection } from "./helpers/cabinet";
import path from "node:path";
import fs from "node:fs";

const screenshotsDir = path.resolve(
  process.cwd(),
  "../../artifacts/screenshots",
);

// A valid 1x1 transparent PNG so mocked thumbnails really render.
const PHOTO_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
  "base64",
);

const LISTING_TITLE = "Глечик «Роса»";
const LISTING_ID = "lst_e2e_1";

const profileState = {
  vendor: {
    id: "vnd_e2e_01",
    handle: "hlyna-svitlo",
    name: "Майстерня «Глина та Світло»",
    status: "pending",
  },
  profile: {
    id: "vprof_e2e_01",
    display_name: "Олена Ковальчук",
    location: "Львів",
    summary: "Авторська кераміка ручної роботи.",
  },
  membership: {
    id: "vmem_e2e_01",
    role: "owner",
    active: true,
  },
};

function baseListing(overrides: Record<string, unknown> = {}) {
  return {
    id: LISTING_ID,
    vendor_id: "vnd_e2e_01",
    title: LISTING_TITLE,
    description:
      "Глечик ручної роботи з натуральної глини, випалений у дров’яній печі.",
    listing_type: "product",
    category_slug: "dim",
    price_uah: 780,
    service_format: null,
    duration: null,
    state: "draft",
    media: [],
    latest_decision: null,
    ...overrides,
  };
}

const ENABLED_UPLOAD = {
  enabled: true,
  max_files: 5,
  max_bytes: 8_388_608,
  mime_types: ["image/jpeg", "image/png", "image/webp"],
};

async function mockCabinet(
  page: Page,
  listing: Record<string, unknown>,
  mediaUpload?: Record<string, unknown>,
) {
  await page.route("**/artisan/api/profile", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(profileState),
    }),
  );
  await page.route("**/artisan/api/listings", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        mediaUpload === undefined
          ? { listings: [listing] }
          : { listings: [listing], media_upload: mediaUpload },
      ),
    }),
  );
}

async function openCabinet(page: Page) {
  await page.goto("/artisan/cabinet");
  await expect(
    page.getByRole("heading", { name: "Майстерня «Глина та Світло»" }),
  ).toBeVisible();
  await openCabinetSection(page, "Позиції");
  await expect(
    page.getByRole("heading", { name: LISTING_TITLE }),
  ).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasOverflow).toBe(false);
}

test.beforeAll(() => {
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }
});

test.describe("Artisan photos, moderation feedback and password reset", () => {
  test("uploads a photo, shows it as the cover, and deletes it after confirmation", async ({
    page,
  }, testInfo) => {
    let uploadCalls = 0;
    let deleteCalls = 0;

    await mockCabinet(page, baseListing(), ENABLED_UPLOAD);
    await page.route("**/artisan/api/listings/*/media", async (route) => {
      uploadCalls += 1;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          media: {
            id: "med_e2e_1",
            position: 0,
            mime_type: "image/webp",
            width: 800,
            height: 600,
            size_bytes: 1234,
            created_at: "2026-12-10T10:00:00.000Z",
          },
        }),
      });
    });
    await page.route("**/artisan/api/listings/*/media/*", async (route) => {
      if (route.request().method() === "DELETE") {
        deleteCalls += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id: "med_e2e_1", deleted: true }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: PHOTO_PNG,
      });
    });

    await openCabinet(page);

    await page
      .getByRole("button", { name: `Додати фото: ${LISTING_TITLE}` })
      .click();
    await expect(
      page.getByRole("heading", { name: "Фото позиції" }),
    ).toBeVisible();
    await expect(page.locator(".artisan-photos__count")).toHaveText("0 з 5");

    await page.locator(".artisan-photos input[type=file]").setInputFiles({
      name: "vaza.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("fake-jpeg-bytes"),
    });

    await expect(page.locator(".artisan-photos__count")).toHaveText("1 з 5");
    await expect(page.locator(".artisan-photos__cover")).toHaveText(
      "Обкладинка",
    );
    await expect(
      page.locator(`img[alt="Фото 1: ${LISTING_TITLE}"]`),
    ).toBeVisible();
    await expect(
      page.locator(`img[alt="Обкладинка: ${LISTING_TITLE}"]`),
    ).toBeVisible();
    expect(uploadCalls).toBe(1);

    await expectNoHorizontalOverflow(page);
    await page.locator(".artisan-photos").scrollIntoViewIfNeeded();
    await page.screenshot({
      caret: "initial",
      path: path.join(
        screenshotsDir,
        `artisan-photos-uploaded-${testInfo.project.name}.png`,
      ),
      fullPage: false,
    });

    await page.getByRole("button", { name: "Видалити фото 1" }).click();
    await expect(
      page.getByText("Видалити фото 1? Відновити його не вийде."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Так, видалити" }).click();

    await expect(page.locator(".artisan-photos__count")).toHaveText("0 з 5");
    await expect(page.locator(".artisan-cabinet__listing-cover")).toHaveCount(
      0,
    );
    await expect(
      page.locator(`img[alt="Фото 1: ${LISTING_TITLE}"]`),
    ).toHaveCount(0);
    expect(deleteCalls).toBe(1);
  });

  test("explains HEIC files and a photo storage outage with a retry", async ({
    page,
  }) => {
    let uploadCalls = 0;

    await mockCabinet(page, baseListing(), ENABLED_UPLOAD);
    await page.route("**/artisan/api/listings/*/media", async (route) => {
      uploadCalls += 1;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ code: "media_storage_unavailable" }),
      });
    });

    await openCabinet(page);
    await page
      .getByRole("button", { name: `Додати фото: ${LISTING_TITLE}` })
      .click();

    const input = page.locator(".artisan-photos input[type=file]");
    await input.setInputFiles({
      name: "IMG_0001.HEIC",
      mimeType: "image/heic",
      buffer: Buffer.from("heic-bytes"),
    });
    await expect(
      page.getByText(/Це фото у форматі HEIC з iPhone/),
    ).toBeVisible();
    // The file is rejected on the client, so nothing reached the BFF.
    expect(uploadCalls).toBe(0);

    await input.setInputFiles({
      name: "vaza.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("fake-jpeg-bytes"),
    });
    await expect(
      page
        .locator(".artisan-photos__upload-status")
        .filter({ hasText: "Сховище фото тимчасово недоступне" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Спробувати ще раз: vaza\.jpg/ }),
    ).toBeVisible();
    expect(uploadCalls).toBe(1);
  });

  test("shows the moderator rationale with preserved line breaks for changes requested", async ({
    page,
  }, testInfo) => {
    await mockCabinet(
      page,
      baseListing({
        state: "changes_requested",
        latest_decision: {
          to_state: "changes_requested",
          rationale:
            "Додайте фото виробу зблизька.\nОпишіть матеріали та розміри детальніше.",
          created_at: "2026-12-01T10:00:00.000Z",
        },
      }),
      ENABLED_UPLOAD,
    );

    await openCabinet(page);

    await expect(page.locator(".artisan-feedback__title")).toContainText(
      "Коментар модератора",
    );
    const rationale = page.locator(".artisan-feedback__rationale");
    await expect(rationale).toContainText("Додайте фото виробу зблизька.");
    await expect(rationale).toContainText(
      "Опишіть матеріали та розміри детальніше.",
    );
    const whiteSpace = await rationale.evaluate(
      (element) => getComputedStyle(element).whiteSpace,
    );
    expect(whiteSpace).toBe("pre-line");
    await expect(
      page.getByText(/відредагуйте позицію та знову надішліть її на модерацію/),
    ).toBeVisible();
    await expect(
      page.locator(".artisan-cabinet__status-pill--changes"),
    ).toHaveText("Потрібні зміни");

    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      caret: "initial",
      path: path.join(
        screenshotsDir,
        `artisan-moderation-feedback-${testInfo.project.name}.png`,
      ),
      fullPage: true,
    });
  });

  test("walks through the forgot-password request and reset form while stripping the token fragment", async ({
    page,
  }, testInfo) => {
    let requestBody: unknown = null;
    let confirmBody: unknown = null;

    await page.route("**/artisan/api/password-reset/request", async (route) => {
      requestBody = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    });
    await page.route("**/artisan/api/password-reset/confirm", async (route) => {
      confirmBody = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    });

    await page.goto("/artisan/login");
    await page.getByRole("link", { name: "Забули пароль?" }).click();
    await expect(page).toHaveURL(/\/artisan\/forgot-password$/);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute(
      "content",
      "no-referrer",
    );
    await page.getByLabel(/Електронна пошта/).fill(" Olena@Craft.UA ");
    await page.getByRole("button", { name: "Надіслати посилання" }).click();

    await expect(
      page.getByRole("heading", { name: "Перевірте пошту" }),
    ).toBeVisible();
    await expect(
      page.getByText(/Якщо такий кабінет існує, ми надіслали лист/),
    ).toBeVisible();
    await expect(page.getByText(/«Спам»/)).toBeVisible();
    expect(requestBody).toEqual({ email: "olena@craft.ua" });

    await page.goto("/artisan/reset-password#token=aaaa.bbbb.cccc");
    await expect(
      page.getByRole("heading", { name: "Новий пароль" }),
    ).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute(
      "content",
      "no-referrer",
    );
    await expect(
      page.getByRole("form", { name: "Форма нового пароля" }),
    ).toBeVisible();
    // The one-time token never stays in the address bar or history entry.
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("");
    const href = await page.evaluate(() => window.location.href);
    expect(href).not.toContain("token=");

    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      caret: "initial",
      path: path.join(
        screenshotsDir,
        `artisan-reset-password-${testInfo.project.name}.png`,
      ),
      fullPage: true,
    });

    await page.locator("#artisan-reset-password").fill("aaaaaaaa1");
    await page.locator("#artisan-reset-password-confirm").fill("aaaaaaaa1");
    await page.getByRole("button", { name: "Зберегти новий пароль" }).click();

    await expect(
      page.getByRole("heading", { name: "Пароль змінено" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Увійти в кабінет" }),
    ).toBeVisible();
    expect(confirmBody).toEqual({
      token: "aaaa.bbbb.cccc",
      password: "aaaaaaaa1",
    });
  });

  test("explains a missing token and an expired reset link", async ({
    page,
  }) => {
    await page.route("**/artisan/api/password-reset/confirm", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ code: "invalid_token" }),
      }),
    );

    await page.goto("/artisan/reset-password");
    await expect(
      page.getByRole("heading", { name: "Посилання неповне" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Надіслати нове посилання" }),
    ).toBeVisible();

    await page.goto("/artisan/reset-password#token=aaaa.bbbb.cccc");
    await expect(
      page.getByRole("form", { name: "Форма нового пароля" }),
    ).toBeVisible();
    await page.locator("#artisan-reset-password").fill("aaaaaaaa1");
    await page.locator("#artisan-reset-password-confirm").fill("aaaaaaaa1");
    await page.getByRole("button", { name: "Зберегти новий пароль" }).click();

    await expect(
      page.getByRole("heading", { name: "Посилання вже не діє" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Надіслати нове посилання" }),
    ).toBeVisible();
  });

  test("keeps the cabinet usable when photo uploads are disabled by the backend", async ({
    page,
  }) => {
    // An older backend omits media_upload entirely: the cabinet must not break.
    await mockCabinet(page, baseListing());

    await openCabinet(page);
    await expect(
      page.getByText(/Додавання фото поки що недоступне/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: `Додати фото: ${LISTING_TITLE}` }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Редагувати: ${LISTING_TITLE}` }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("generates an AI photo, previews, regenerates, attaches, and displays consultative moderation notice", async ({
    page,
  }, testInfo) => {
    let generateCalls = 0;
    let attachCalls = 0;
    let generateBody: unknown = null;
    let attachBody: unknown = null;

    const PREVIEW_DATA_URL =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";
    const ADVISORY_TEXT =
      "Рекомендуємо додати фото з природним освітленням та чіткими контурами виробу.";

    await mockCabinet(page, baseListing(), {
      ...ENABLED_UPLOAD,
      image_generation_enabled: true,
    });

    await page.route("**/artisan/api/listings/*/media/*", async (route) => {
      if (route.request().method() !== "GET") {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: PHOTO_PNG,
      });
    });

    await page.route(
      "**/artisan/api/listings/*/media/generate",
      async (route) => {
        generateCalls += 1;
        generateBody = route.request().postDataJSON();
        const remaining = generateCalls === 1 ? 4 : 3;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            preview_data_url: PREVIEW_DATA_URL,
            preview_token: `ptok_e2e_${generateCalls}`,
            expires_at: "2026-12-14T12:00:00.000Z",
            model: "workers-ai/@cf/black-forest-labs/flux-1-schnell",
            remaining_vendor_daily: remaining,
          }),
        });
      },
    );

    await page.route(
      "**/artisan/api/listings/*/media/generate/attach",
      async (route) => {
        attachCalls += 1;
        attachBody = route.request().postDataJSON();
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            media: {
              id: "med_ai_e2e_1",
              position: 0,
              mime_type: "image/webp",
              width: 1024,
              height: 1024,
              size_bytes: 54321,
              created_at: "2026-12-14T10:00:00.000Z",
              source: "generated",
              moderation_status: "flagged",
              moderation_advisory: ADVISORY_TEXT,
            },
          }),
        });
      },
    );

    await openCabinet(page);

    await page
      .getByRole("button", { name: `Додати фото: ${LISTING_TITLE}` })
      .click();
    await expect(
      page.getByRole("heading", { name: "Фото позиції" }),
    ).toBeVisible();

    const generateBtn = page.getByRole("button", { name: "Згенерувати фото" });
    await expect(generateBtn).toBeDisabled();

    // Check consent gate
    const consentCheckbox = page.getByLabel(
      /Дозволяю передавати назву, опис, категорію позиції та нотатку/,
    );
    await consentCheckbox.check();
    await expect(generateBtn).toBeEnabled();

    // Fill optional styling note
    await page
      .getByLabel("Побажання до фото (необов’язково)")
      .fill("Природне ранкове світло, лляна серветка");

    // Click generate
    await generateBtn.click();

    // Verify preview appears with remaining count
    await expect(
      page.getByRole("heading", {
        name: "Попередній перегляд згенерованого фото",
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Залишилось спроб на сьогодні: 4"),
    ).toBeVisible();
    expect(generateCalls).toBe(1);
    expect(generateBody).toEqual({
      consent: true,
      note: "Природне ранкове світло, лляна серветка",
    });

    // Click regenerate
    const regenerateBtn = page.getByRole("button", {
      name: "Згенерувати ще раз",
    });
    await regenerateBtn.click();

    // Verify updated remaining count
    await expect(
      page.getByText("Залишилось спроб на сьогодні: 3"),
    ).toBeVisible();
    expect(generateCalls).toBe(2);

    // Click attach
    const attachBtn = page.getByRole("button", {
      name: "Додати фото",
      exact: true,
    });
    await attachBtn.click();

    // Verify preview is cleared and attached photo appears in gallery
    expect(attachCalls).toBe(1);
    expect(attachBody).toEqual({
      preview_data_url: PREVIEW_DATA_URL,
      preview_token: "ptok_e2e_2",
    });

    await expect(page.locator(".artisan-photos__count")).toHaveText("1 з 5");
    await expect(
      page.locator(`img[alt="Фото 1: ${LISTING_TITLE}"]`),
    ).toBeVisible();

    // Verify consultative moderation notice on photo tile
    const advisoryPill = page.locator(".artisan-photos__advisory-pill");
    await expect(advisoryPill).toBeVisible();
    await expect(advisoryPill).toHaveText("Порада модерації");

    const advisoryText = page.locator(".artisan-photos__advisory-text");
    await expect(advisoryText).toBeVisible();
    await expect(advisoryText).toHaveText(ADVISORY_TEXT);

    // Verify no "Згенеровано ШІ" badge exists on attached photo
    await expect(page.getByText("Згенеровано ШІ")).toHaveCount(0);

    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      caret: "initial",
      path: path.join(
        screenshotsDir,
        `artisan-photos-ai-generated-${testInfo.project.name}.png`,
      ),
      fullPage: true,
    });
  });

  test("enforces 30/day vendor image generation quota with low-remaining warning, live reset countdown, and 429 rate limit notice", async ({
    page,
  }, testInfo) => {
    let generateCalls = 0;
    const PREVIEW_DATA_URL =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";
    const fiveHoursAhead = new Date(Date.now() + 5 * 3600 * 1000).toISOString();

    await mockCabinet(page, baseListing(), {
      ...ENABLED_UPLOAD,
      image_generation_enabled: true,
    });

    await page.route(
      "**/artisan/api/listings/*/media/generate",
      async (route) => {
        generateCalls += 1;
        if (generateCalls === 1) {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              preview_data_url: PREVIEW_DATA_URL,
              preview_token: "ptok_quota_1",
              expires_at: "2026-12-14T12:00:00.000Z",
              model: "workers-ai/@cf/black-forest-labs/flux-1-schnell",
              remaining_vendor_daily: 5,
              vendor_daily_limit: 30,
            }),
          });
          return;
        }
        if (generateCalls === 2) {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              preview_data_url: PREVIEW_DATA_URL,
              preview_token: "ptok_quota_2",
              expires_at: "2026-12-14T12:00:00.000Z",
              model: "workers-ai/@cf/black-forest-labs/flux-1-schnell",
              remaining_vendor_daily: 0,
              vendor_daily_limit: 30,
              quota_reset_at: fiveHoursAhead,
            }),
          });
          return;
        }
        await route.fulfill({
          status: 429,
          contentType: "application/json",
          body: JSON.stringify({
            code: "rate_limited",
            reset_at: fiveHoursAhead,
            retry_after_seconds: 18000,
          }),
        });
      },
    );

    await openCabinet(page);

    await page
      .getByRole("button", { name: `Додати фото: ${LISTING_TITLE}` })
      .click();
    await expect(
      page.getByRole("heading", { name: "Фото позиції" }),
    ).toBeVisible();

    const consentCheckbox = page.getByLabel(
      /Дозволяю передавати назву, опис, категорію позиції та нотатку/,
    );
    await consentCheckbox.check();

    const generateBtn = page.getByRole("button", { name: "Згенерувати фото" });
    await expect(generateBtn).toBeEnabled();

    // 1. Generate when 5 of 30 remain -> low-remaining warning
    await generateBtn.click();

    await expect(
      page.getByRole("heading", {
        name: "Попередній перегляд згенерованого фото",
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Залишилось спроб на сьогодні: 5 із 30"),
    ).toBeVisible();

    const quotaWarning = page.locator(
      ".artisan-photos-generate__quota-warning",
    );
    await expect(quotaWarning).toBeVisible();
    await expect(quotaWarning).toHaveText(
      "Наближається денний ліміт: залишилось 5 генерацій із 30 на сьогодні.",
    );

    // 2. Regenerate into 0 remaining with reset in 5 hours
    const regenerateBtn = page.getByRole("button", {
      name: "Згенерувати ще раз",
    });
    await regenerateBtn.click();

    await expect(
      page.getByText("Залишилось спроб на сьогодні: 0 із 30"),
    ).toBeVisible();

    const quotaExhausted = page.locator(
      ".artisan-photos-generate__quota-exhausted",
    );
    await expect(quotaExhausted).toBeVisible();
    await expect(quotaExhausted).toContainText(
      "Денний ліміт генерації фото вичерпано (30 із 30)",
    );
    await expect(quotaExhausted).toContainText("Ліміт оновиться через");

    // "Згенерувати ще раз" must be disabled, "Додати фото" remains enabled
    await expect(regenerateBtn).toBeDisabled();
    const attachBtn = page.getByRole("button", {
      name: "Додати фото",
      exact: true,
    });
    await expect(attachBtn).toBeEnabled();

    // 3. Clicking «Скасувати» keeps exhausted notice with time-until-reset visible and disables «Згенерувати фото»
    const cancelBtn = page.getByRole("button", { name: "Скасувати" });
    await cancelBtn.click();

    await expect(
      page.getByRole("heading", { name: "Створити фото за допомогою ШІ" }),
    ).toBeVisible();
    await expect(quotaExhausted).toBeVisible();
    await expect(quotaExhausted).toContainText(
      "Денний ліміт генерації фото вичерпано (30 із 30)",
    );
    await expect(quotaExhausted).toContainText("Ліміт оновиться через");
    await expect(generateBtn).toBeDisabled();

    // 4. Verify a 429 response with reset_at displays the exhausted message with reset countdown
    // Reload cabinet to start with a fresh modal state
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Майстерня «Глина та Світло»" }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: `Додати фото: ${LISTING_TITLE}` })
      .click();
    await expect(
      page.getByRole("heading", { name: "Фото позиції" }),
    ).toBeVisible();

    const freshConsent = page.getByLabel(
      /Дозволяю передавати назву, опис, категорію позиції та нотатку/,
    );
    await freshConsent.check();

    const freshGenerateBtn = page.getByRole("button", {
      name: "Згенерувати фото",
    });
    await expect(freshGenerateBtn).toBeEnabled();

    // Trigger generate -> receives 429 rate_limited
    await freshGenerateBtn.click();

    const freshQuotaExhausted = page.locator(
      ".artisan-photos-generate__quota-exhausted",
    );
    await expect(freshQuotaExhausted).toBeVisible();
    await expect(freshQuotaExhausted).toContainText(
      "Денний ліміт генерації фото вичерпано (30 із 30)",
    );
    await expect(freshQuotaExhausted).toContainText("Ліміт оновиться через");
    await expect(freshGenerateBtn).toBeDisabled();

    // Verify no duplicated generic error
    await expect(page.locator(".artisan-photos-generate__error")).toHaveCount(
      0,
    );

    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      caret: "initial",
      path: path.join(
        screenshotsDir,
        `artisan-photos-quota-exhausted-${testInfo.project.name}.png`,
      ),
      fullPage: true,
    });
  });

  test("refreshes remaining reset time at capture and auto-clears the 30th-preview exhausted state after midnight", async ({
    page,
  }) => {
    const PREVIEW_DATA_URL =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";
    await page.clock.install({ time: new Date("2026-12-14T20:00:00.000Z") });

    await mockCabinet(page, baseListing(), {
      ...ENABLED_UPLOAD,
      image_generation_enabled: true,
    });

    await page.route(
      "**/artisan/api/listings/*/media/generate",
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            preview_data_url: PREVIEW_DATA_URL,
            preview_token: "ptok_e2e_9",
            expires_at: "2026-12-15T00:15:00.000Z",
            model: "workers-ai/@cf/black-forest-labs/flux-1-schnell",
            remaining_vendor_daily: 0,
            vendor_daily_limit: 30,
            quota_reset_at: "2026-12-15T00:00:00.000Z",
          }),
        });
      },
    );

    await openCabinet(page);

    await page
      .getByRole("button", { name: `Додати фото: ${LISTING_TITLE}` })
      .click();
    await page
      .getByLabel(
        /Дозволяю передавати назву, опис, категорію позиції та нотатку/,
      )
      .check();

    // Advance nearly 4 hours after mount before exhausting quota: countdown must read 10 min, not 4 hours.
    await page.clock.pauseAt(new Date("2026-12-14T23:50:00.000Z"));
    await page.getByRole("button", { name: "Згенерувати фото" }).click();

    const exhausted = page.locator(".artisan-photos-generate__quota-exhausted");
    await expect(exhausted).toBeVisible();
    await expect(exhausted).toContainText("Ліміт оновиться через 10 хв");
    await expect(exhausted).not.toContainText("4 год");

    const regenerateBtn = page.getByRole("button", {
      name: "Згенерувати ще раз",
    });
    await expect(regenerateBtn).toBeDisabled();

    // Advance past UTC midnight so the 60s interval clears exhausted state while preview is open.
    await page.clock.fastForward("11:00");

    await expect(exhausted).toHaveCount(0);
    await expect(regenerateBtn).toBeEnabled();
  });
});
