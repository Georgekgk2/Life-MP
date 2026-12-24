import { expect, test, type Page } from "@playwright/test";
import { openCabinetSection } from "./helpers/cabinet";

const LISTING_ID = "lst_widget_1";
const LISTING_TITLE = "Глечик «Роса»";
const PROFILE_SUMMARY = "Авторська кераміка ручної роботи.";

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
    summary: PROFILE_SUMMARY,
  },
  membership: {
    id: "vmem_e2e_01",
    role: "owner",
    active: true,
  },
};

function baseListing() {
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
    updated_at: "2026-12-14T09:00:00.000Z",
  };
}

function insightsPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    run: null,
    stale: true,
    has_updates_since_run: true,
    metrics: {
      window_days: 30,
      profile: {
        summary_missing: false,
        location_missing: false,
        public_contacts_missing: false,
      },
      listings: {
        total: 1,
        approved_public: 1,
        approved_without_media: 0,
      },
      inquiries_30d: {
        new_threads: 4,
        unread_threads: 1,
        completed_threads: 2,
      },
      reviews: {
        average_rating: 4.8,
        review_count: 12,
      },
    },
    generations_used: 0,
    generations_limit: 6,
    generations_left: 6,
    ...overrides,
  };
}

const GENERATED_RUN = {
  id: "run_e2e_1",
  day_utc: "2026-12-14",
  advice: {
    summary: "Фотографії та відгуки дають найшвидший наступний крок.",
    cards: [
      {
        title: "Додайте фото глечика крупним планом",
        why: "Позиція на вітрині без якісного фото отримує менше звернень.",
        action: "Завантажте три фото за денного світла.",
        priority: "high",
        metric_label: "Без фото: 1",
      },
      {
        title: "Попросіть відгук після отримання",
        why: "12 відгуків із середньою оцінкою 4.8 уже формують довіру.",
        action: "Додайте коротке прохання про відгук у відповіді покупцю.",
        priority: "medium",
        metric_label: "Відгуки: 12",
      },
      {
        title: "Відповідайте на звернення у перший день",
        why: "За 30 днів з’явилося 4 нові звернення.",
        action: "Перевіряйте розділ звернень щоранку.",
        priority: "low",
        metric_label: "Звернення за 30 днів: 4",
      },
    ],
  },
  updated_at: "2026-12-14T10:00:00.000Z",
};

const ASSISTANT_REPLY =
  "Оновіть опис майстерні: додайте матеріали, процес створення і місто — так покупці швидше зрозуміють цінність виробів.";

async function mockCabinet(
  page: Page,
  counters: { insightsPost: number; assistantPost: number },
  assistantBodies: Record<string, unknown>[],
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
      body: JSON.stringify({
        listings: [baseListing()],
        media_upload: {
          enabled: true,
          max_files: 5,
          max_bytes: 8_388_608,
          mime_types: ["image/jpeg", "image/png", "image/webp"],
        },
        ai_draft: { enabled: true, assistant_enabled: true },
      }),
    }),
  );
  await page.route("**/artisan/api/inquiries", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ inquiries: [], chat_enabled: false }),
    }),
  );
  await page.route("**/artisan/api/ai/insights", async (route) => {
    if (route.request().method() === "POST") {
      counters.insightsPost += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          insightsPayload({
            run: GENERATED_RUN,
            stale: false,
            has_updates_since_run: false,
            generations_used: 1,
            generations_left: 5,
          }),
        ),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(insightsPayload()),
    });
  });
  await page.route("**/artisan/api/ai/assistant", async (route) => {
    counters.assistantPost += 1;
    assistantBodies.push(
      route.request().postDataJSON() as Record<string, unknown>,
    );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ reply: ASSISTANT_REPLY, suggestions: [] }),
    });
  });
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

test.describe("Artisan AI coach widget", () => {
  test("the launcher does not cover the mobile cabinet navigation", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockCabinet(page, { insightsPost: 0, assistantPost: 0 }, []);
    await openCabinet(page);

    const launcher = page.getByRole("button", { name: /ШІ-радник/ });
    await expect(launcher).toBeVisible();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const launcherBox = await launcher.boundingBox();
      expect(launcherBox?.height).toBeGreaterThanOrEqual(44);
      expect(launcherBox?.width).toBeGreaterThanOrEqual(44);
      const links = page
        .getByRole("navigation", { name: "Розділи кабінету" })
        .getByRole("link");
      await expect(links).toHaveCount(3);
      for (const link of await links.all()) {
        const box = await link.boundingBox();
        if (!box || !launcherBox) throw new Error("Missing bounding box");
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(launcherBox.y + launcherBox.height).toBeLessThanOrEqual(box.y);
      }
    }
  });

  test("shows the stale badge, gates generation behind consent, and decrements the daily counter", async ({
    page,
  }) => {
    const counters = { insightsPost: 0, assistantPost: 0 };
    await mockCabinet(page, counters, []);
    await openCabinet(page);

    const launcher = page.getByRole("button", { name: /ШІ-радник/ });
    await expect(launcher).toBeVisible();
    await expect(page.getByText("Є нові поради")).toBeVisible();

    await launcher.click();
    const dialog = page.getByRole("dialog", { name: "ШІ-радник майстра" });
    await expect(dialog).toBeVisible();

    // Deterministic metrics are visible before any AI generation.
    await expect(
      dialog.getByText("Позицій на вітрині", { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByText("Без фото", { exact: true })).toBeVisible();
    await expect(
      dialog.getByText("Звернень за 30 дн.", { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByText("Відгуки", { exact: true })).toBeVisible();
    await expect(dialog.getByText("12 · 4.8")).toBeVisible();

    await expect(
      dialog.getByText("Дані кабінету оновилися — можна оновити поради."),
    ).toBeVisible();
    await expect(dialog.getByText(/медіанні ціни категорії/)).toBeVisible();

    const generateButton = dialog.getByRole("button", {
      name: "Отримати поради",
    });
    await expect(generateButton).toBeDisabled();
    await expect(
      dialog.getByText("Залишилось оновлень сьогодні: 6 із 6"),
    ).toBeVisible();

    await dialog
      .getByLabel(/Дозволяю передавати зведені показники кабінету/)
      .check();
    await expect(generateButton).toBeEnabled();

    await generateButton.click();
    expect(counters.insightsPost).toBe(1);

    await expect(dialog.locator(".artisan-ai-widget__card")).toHaveCount(3);
    await expect(dialog.getByText("Високий пріоритет")).toBeVisible();
    await expect(dialog.getByText("Середній")).toBeVisible();
    await expect(dialog.getByText("Ідея")).toBeVisible();
    await expect(dialog.getByText("Без фото: 1")).toBeVisible();
    await expect(dialog.getByText("Відгуки: 12")).toBeVisible();
    await expect(dialog.getByText("Звернення за 30 днів: 4")).toBeVisible();
    await expect(
      dialog.getByText("Додайте фото глечика крупним планом"),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        "Поради базуються на ваших показниках кабінету й мають рекомендаційний характер.",
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText("Залишилось оновлень сьогодні: 5 із 6"),
    ).toBeVisible();

    await expectNoHorizontalOverflow(page);

    // Escape closes the dialog and returns focus to the launcher.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(launcher).toBeFocused();
  });

  test("answers in the passive chat tab after consent and via a quick prompt", async ({
    page,
  }) => {
    const counters = { insightsPost: 0, assistantPost: 0 };
    const assistantBodies: Record<string, unknown>[] = [];
    await mockCabinet(page, counters, assistantBodies);
    await openCabinet(page);

    await page.getByRole("button", { name: /ШІ-радник/ }).click();
    const dialog = page.getByRole("dialog", { name: "ШІ-радник майстра" });
    await expect(dialog).toBeVisible();

    await dialog.getByRole("tab", { name: "Чат" }).click();
    await expect(
      dialog.getByText(
        /текст, чат, зведені показники кабінету і до трьох схвалених позицій/,
      ),
    ).toBeVisible();

    const sendButton = dialog.getByRole("button", { name: "Надіслати" });
    await expect(sendButton).toBeDisabled();

    await dialog.getByLabel(/Дозволяю передавати цей текст/).check();

    await dialog.getByLabel("Ваше запитання").fill("Як покращити профіль?");
    await expect(sendButton).toBeEnabled();
    await sendButton.click();

    await expect(dialog.getByText(ASSISTANT_REPLY)).toBeVisible();
    expect(counters.assistantPost).toBe(1);
    expect(assistantBodies[0]).toMatchObject({
      scope: "profile",
      mode: "chat",
      consent: true,
      fields: { description: PROFILE_SUMMARY },
    });
    const messages = assistantBodies[0]?.["messages"] as {
      role: string;
      text: string;
    }[];
    expect(messages[messages.length - 1]).toEqual({
      role: "user",
      text: "Як покращити профіль?",
    });

    // A quick-prompt chip sends its question directly when consent is on.
    await dialog
      .getByRole("button", { name: "Як отримати більше звернень?" })
      .click();
    await expect(
      dialog.locator(".artisan-ai-widget__message--assistant"),
    ).toHaveCount(2);
    expect(counters.assistantPost).toBe(2);

    await expectNoHorizontalOverflow(page);
  });
});
