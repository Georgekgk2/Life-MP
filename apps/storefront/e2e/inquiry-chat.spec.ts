import { test, expect, type Page } from "@playwright/test";
import { openCabinetSection } from "./helpers/cabinet";

test.use({
  baseURL: process.env.LIFE_E2E_INQUIRY_BASE_URL ?? "http://127.0.0.1:3101",
});

// Low-entropy mock token to prevent gitleaks alerts
const MOCK_TOKEN = "a".repeat(43);

const mockProfile = {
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

const mockListing = {
  id: "lst_cup",
  vendor_id: "vnd_e2e_01",
  title: "Глиняне горнятко «Світанок»",
  description: "Горнятко ручної роботи з екологічної глини.",
  listing_type: "product",
  category_slug: "keramika-i-posud",
  price_uah: 350,
  service_format: null,
  duration: null,
  state: "approved",
  media: [],
  latest_decision: null,
  inquiry_count: 1,
};

async function expectNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasOverflow).toBe(false);
}

test.describe("Buyer ↔ Artisan Inquiry Chat & Vendor Cabinet Panel", () => {
  test("1. Buyer submits inquiry → receives thread_url with low-entropy token → copyable link and open button appear", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await page.route("**/showcase/api/listings/lst_cup/inquiry", (route) =>
      route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          status: "sent",
          thread_url: `/inquiry#t=${MOCK_TOKEN}`,
        }),
      }),
    );

    await page.goto("/catalog/keramika-i-posud/lst_cup");

    await page.getByLabel("Ваше ім’я").fill("Оксана");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("oksana@example.com");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Доброго дня! Чи можна замовити горнятко з іншим розписом?");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Надіслати запит" }).click();

    // Verify confirmation and inquiry thread card
    const feedback = page.locator("#showcase-inquiry").getByRole("status");
    await expect(feedback).toContainText("Запит прийнято");
    await expect(feedback).toContainText("Діалог із майстром");

    const openLink = page.getByRole("link", {
      name: "Відкрити діалог із майстром",
    });
    await expect(openLink).toBeVisible();
    await expect(openLink).toHaveAttribute("href", `/inquiry#t=${MOCK_TOKEN}`);

    const copyBtn = page.getByRole("button", {
      name: "Скопіювати посилання на діалог",
    });
    await expect(copyBtn).toBeVisible();
    await copyBtn.click();
    await expect(
      page.getByRole("button", { name: "Посилання скопійовано" }),
    ).toBeVisible();

    await expectNoHorizontalOverflow(page);
  });

  test("2. Buyer opens /inquiry#t=... → token exchanged, fragment scrubbed, plain-text messages rendered, buyer replies", async ({
    page,
  }) => {
    let exchangeCalled = false;
    let postReplyCalled = false;

    await page.route("**/inquiry/api/exchange", async (route) => {
      exchangeCalled = true;
      const json = (await route.request().postDataJSON()) as { token?: string };
      expect(json.token).toBe(MOCK_TOKEN);

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          thread: {
            id: "inq_test_101",
            listing_id: "lst_cup",
            listing_title: "Глиняне горнятко «Світанок»",
            listing_type: "product",
            vendor_name: "Майстерня «Глина та Світло»",
            buyer_name: "Оксана",
            quote_label: "Стандартне 250мл",
            quote_price_uah: 350,
            status: "new",
            completed_at: null,
            last_message_at: "2026-12-14T10:00:00Z",
            messages: [
              {
                id: "msg_1",
                inquiry_id: "inq_test_101",
                sender: "buyer",
                body: "Доброго дня! Чи можна замовити горнятко з іншим розписом?",
                created_at: "2026-12-14T10:00:00Z",
              },
            ],
          },
        }),
      });
    });

    await page.route("**/inquiry/api/thread", async (route) => {
      if (route.request().method() === "POST") {
        postReplyCalled = true;
        const json = (await route.request().postDataJSON()) as {
          body?: string;
        };
        expect(json.body).toBe("Також цікавить термін доставки.");

        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            message: {
              id: "msg_2",
              inquiry_id: "inq_test_101",
              sender: "buyer",
              body: "Також цікавить термін доставки.",
              created_at: "2026-12-14T10:05:00Z",
            },
            thread_status: "new",
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          thread: {
            id: "inq_test_101",
            listing_id: "lst_cup",
            listing_title: "Глиняне горнятко «Світанок»",
            listing_type: "product",
            vendor_name: "Майстерня «Глина та Світло»",
            buyer_name: "Оксана",
            quote_label: "Стандартне 250мл",
            quote_price_uah: 350,
            status: "new",
            completed_at: null,
            last_message_at: "2026-12-14T10:00:00Z",
            messages: [
              {
                id: "msg_1",
                inquiry_id: "inq_test_101",
                sender: "buyer",
                body: "Доброго дня! Чи можна замовити горнятко з іншим розписом?",
                created_at: "2026-12-14T10:00:00Z",
              },
            ],
          },
        }),
      });
    });

    await page.goto(`/inquiry#t=${MOCK_TOKEN}`);

    // Verify token was exchanged and fragment was immediately scrubbed
    await expect(page).toHaveURL(/\/inquiry$/);
    expect(exchangeCalled).toBe(true);

    // Verify plain-text message is rendered
    await expect(
      page.getByText(
        "Доброго дня! Чи можна замовити горнятко з іншим розписом?",
      ),
    ).toBeVisible();
    await expect(page.getByText("Майстерня «Глина та Світло»")).toBeVisible();
    await expect(page.getByText("Нове звернення")).toBeVisible();

    // Buyer sends reply
    await page
      .getByLabel("Ваша відповідь майстру")
      .fill("Також цікавить термін доставки.");
    await page.getByRole("button", { name: "Надіслати" }).click();

    await expect(
      page.getByText("Також цікавить термін доставки."),
    ).toBeVisible();
    expect(postReplyCalled).toBe(true);

    await expectNoHorizontalOverflow(page);
  });

  test("dialogue keeps page gutters on a phone and hides unknown names", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/inquiry/api/exchange", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          thread: {
            id: "inq_test_deleted",
            listing_id: "lst_deleted",
            listing_title: null,
            listing_type: "product",
            vendor_name: null,
            buyer_name: "Оксана",
            quote_label: null,
            quote_price_uah: 100,
            status: "new",
            completed_at: null,
            last_message_at: "2026-12-14T10:05:00Z",
            messages: [
              {
                id: "msg_vendor",
                inquiry_id: "inq_test_deleted",
                sender: "vendor",
                body: "Доброго дня!",
                created_at: "2026-12-14T10:05:00Z",
              },
            ],
          },
        }),
      }),
    );

    await page.goto(`/inquiry#t=${MOCK_TOKEN}`);
    const header = page.locator(".inquiry-thread__header");
    await expect(header).toContainText("Варіант: Основний · 100 ₴");
    await expect(header).not.toContainText("Майстер:");
    await expect(header).not.toContainText("Позиція:");
    await expect(page.locator(".inquiry-message__sender")).toHaveText(
      "Майстер",
    );

    const box = await header.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(12);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390 - 12);
    // The details column must be as tall as its text, with no blank gap.
    const gap = await header.evaluate((element) => {
      const details = element.querySelector(".inquiry-thread__details")!;
      const actions = element.querySelector(".inquiry-thread__header-actions")!;
      return (
        actions.getBoundingClientRect().top -
        details.getBoundingClientRect().bottom
      );
    });
    expect(gap).toBeLessThanOrEqual(32);
    await expectNoHorizontalOverflow(page);
  });

  test("buyer can retry a transient token exchange failure after the URL is scrubbed", async ({
    page,
  }) => {
    let attempts = 0;
    await page.route("**/inquiry/api/exchange", async (route) => {
      attempts += 1;
      const json = (await route.request().postDataJSON()) as {
        token?: string;
      };
      expect(json.token).toBe(MOCK_TOKEN);
      if (attempts === 1) {
        await route.fulfill({ status: 503, body: "{}" });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          thread: {
            id: "inq_test_retry",
            listing_id: "lst_cup",
            listing_title: "Глиняне горнятко «Світанок»",
            listing_type: "product",
            vendor_name: "Майстерня «Глина та Світло»",
            buyer_name: "Оксана",
            quote_label: "Стандартне 250мл",
            quote_price_uah: 350,
            status: "new",
            completed_at: null,
            last_message_at: "2026-12-14T10:00:00Z",
            messages: [
              {
                id: "msg_retry",
                inquiry_id: "inq_test_retry",
                sender: "buyer",
                body: "Доброго дня!",
                created_at: "2026-12-14T10:00:00Z",
              },
            ],
          },
        }),
      });
    });

    await page.goto(`/inquiry#t=${MOCK_TOKEN}`);
    await expect(page).toHaveURL(/\/inquiry$/);
    await expect(page.locator(".notice--critical")).toContainText(
      "Діалог тимчасово недоступний",
    );
    await page.getByRole("button", { name: "Спробувати ще раз" }).click();
    await expect(
      page.getByRole("heading", { name: "Діалог із майстром" }),
    ).toBeVisible();
    await expect(page.getByText("Доброго дня!", { exact: true })).toBeVisible();
    expect(attempts).toBe(2);
  });

  test("3. Artisan opens cabinet → «Звернення» tab → opens thread, replies, clicks «Послугу надано» → status updates to completed", async ({
    page,
  }) => {
    let replyCalled = false;
    let statusUpdateCalled = false;

    await page.route("**/artisan/api/profile", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mockProfile),
      }),
    );

    await page.route("**/artisan/api/listings", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ listings: [mockListing] }),
      }),
    );

    await page.route("**/artisan/api/inquiries", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          inquiries: [
            {
              id: "inq_test_101",
              listing_id: "lst_cup",
              listing_title: "Глиняне горнятко «Світанок»",
              buyer_name: "Оксана",
              buyer_contact_channel: "email",
              buyer_contact_value: "oksana@example.com",
              quote_label: "Стандартне 250мл",
              quote_price_uah: 350,
              status: "new",
              completed_at: null,
              last_message_at: "2026-12-14T10:05:00Z",
              latest_message_preview: "Також цікавить термін доставки.",
              unread_count: 1,
              created_at: "2026-12-14T10:00:00Z",
            },
          ],
          chat_enabled: true,
        }),
      }),
    );

    await page.route("**/artisan/api/inquiries/inq_test_101", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "inq_test_101",
          listing_id: "lst_cup",
          listing_title: "Глиняне горнятко «Світанок»",
          buyer_name: "Оксана",
          buyer_contact_channel: "email",
          buyer_contact_value: "oksana@example.com",
          quote_label: "Стандартне 250мл",
          quote_price_uah: 350,
          status: "new",
          completed_at: null,
          last_message_at: "2026-12-14T10:05:00Z",
          created_at: "2026-12-14T10:00:00Z",
          messages: [
            {
              id: "msg_1",
              inquiry_id: "inq_test_101",
              sender: "buyer",
              body: "Доброго дня! Чи можна замовити горнятко з іншим розписом?",
              created_at: "2026-12-14T10:00:00Z",
            },
            {
              id: "msg_2",
              inquiry_id: "inq_test_101",
              sender: "buyer",
              body: "Також цікавить термін доставки.",
              created_at: "2026-12-14T10:05:00Z",
            },
          ],
        }),
      }),
    );

    await page.route(
      "**/artisan/api/inquiries/inq_test_101/messages",
      async (route) => {
        replyCalled = true;
        const json = (await route.request().postDataJSON()) as {
          body?: string;
        };
        expect(json.body).toBe(
          "Вітаю! Так, термін доставки Новою Поштою 1-2 дні.",
        );

        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            message: {
              id: "msg_3",
              inquiry_id: "inq_test_101",
              sender: "vendor",
              body: "Вітаю! Так, термін доставки Новою Поштою 1-2 дні.",
              created_at: "2026-12-14T10:10:00Z",
            },
            status: "in_progress",
          }),
        });
      },
    );

    await page.route(
      "**/artisan/api/inquiries/inq_test_101/status",
      async (route) => {
        statusUpdateCalled = true;
        const json = (await route.request().postDataJSON()) as {
          status?: string;
        };
        expect(json.status).toBe("completed");

        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: "inq_test_101",
            status: "completed",
            completed_at: "2026-12-14T10:15:00Z",
          }),
        });
      },
    );

    await page.goto("/artisan/cabinet");

    // Click «Звернення» tab
    const inquiriesTab = page
      .getByRole("navigation", { name: "Розділи кабінету" })
      .getByRole("link", { name: /Звернення/ });
    await expect(inquiriesTab).toBeVisible();
    await inquiriesTab.click();

    // Verify inquiry card in list
    await expect(
      page.locator(".artisan-inquiries__card-name", { hasText: "Оксана" }),
    ).toBeVisible();
    await expect(
      page.getByText("Також цікавить термін доставки."),
    ).toBeVisible();

    // Open thread
    await page.getByText("Оксана").click();

    // Verify thread details and message stream
    await expect(
      page.getByText(
        "Доброго дня! Чи можна замовити горнятко з іншим розписом?",
      ),
    ).toBeVisible();
    await expect(page.getByText("oksana@example.com")).toBeVisible();

    // Artisan replies
    await page
      .getByLabel("Відповідь покупцю")
      .fill("Вітаю! Так, термін доставки Новою Поштою 1-2 дні.");
    await page.getByRole("button", { name: "Надіслати" }).click();

    await expect(
      page.getByText("Вітаю! Так, термін доставки Новою Поштою 1-2 дні."),
    ).toBeVisible();
    expect(replyCalled).toBe(true);

    // Artisan clicks «Послугу надано»
    const completeButton = page.getByRole("button", { name: "Послугу надано" });
    await expect(completeButton).toBeVisible();
    await completeButton.click();

    // Verify status updates to "Послугу надано" (completed)
    await expect(page.locator(".inquiry-status-badge--completed")).toHaveText(
      "Послугу надано",
    );
    expect(statusUpdateCalled).toBe(true);

    await expectNoHorizontalOverflow(page);
  });

  test("artisan inquiry badge stays loaded while editing and refreshes when inquiries open or manually refresh", async ({
    page,
  }) => {
    let inquiryLoads = 0;
    let releaseDelayedInquiryLoad: (() => void) | undefined;
    let notifyDelayedInquiryLoadStarted: (() => void) | undefined;
    const delayedInquiryLoadStarted = new Promise<void>((resolve) => {
      notifyDelayedInquiryLoadStarted = resolve;
    });
    await page.route("**/artisan/api/profile", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mockProfile),
      }),
    );
    await page.route("**/artisan/api/listings", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ listings: [mockListing] }),
      }),
    );
    await page.route("**/artisan/api/inquiries", async (route) => {
      inquiryLoads += 1;
      const unreadCount = inquiryLoads;
      if (inquiryLoads === 2) {
        await new Promise<void>((resolve) => {
          releaseDelayedInquiryLoad = resolve;
          notifyDelayedInquiryLoadStarted?.();
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          inquiries: [
            {
              id: "inq_test_101",
              listing_id: "lst_cup",
              listing_title: "Глиняне горнятко «Світанок»",
              buyer_name: "Оксана",
              buyer_contact_channel: "email",
              buyer_contact_value: "oksana@example.com",
              quote_label: null,
              quote_price_uah: null,
              status: "new",
              completed_at: null,
              last_message_at: "2026-12-14T10:05:00Z",
              latest_message_preview: "Підкажіть, будь ласка.",
              unread_count: unreadCount,
              created_at: "2026-12-14T10:00:00Z",
            },
          ],
          chat_enabled: true,
        }),
      });
    });
    await page.route("**/artisan/api/inquiries/inq_test_101", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "inq_test_101",
          listing_id: "lst_cup",
          listing_title: "Глиняне горнятко «Світанок»",
          buyer_name: "Оксана",
          buyer_contact_channel: "email",
          buyer_contact_value: "oksana@example.com",
          quote_label: null,
          quote_price_uah: null,
          status: "new",
          completed_at: null,
          last_message_at: "2026-12-14T10:05:00Z",
          created_at: "2026-12-14T10:00:00Z",
          messages: [
            {
              id: "msg_1",
              inquiry_id: "inq_test_101",
              sender: "buyer",
              body: "Підкажіть, будь ласка.",
              created_at: "2026-12-14T10:05:00Z",
            },
          ],
        }),
      }),
    );

    await page.goto("/artisan/cabinet");
    const inquiriesTab = page
      .getByRole("navigation", { name: "Розділи кабінету" })
      .getByRole("link", { name: /Звернення/ });
    await expect(inquiriesTab).toHaveText(/\+1/);
    expect(inquiryLoads).toBe(1);

    await openCabinetSection(page, "Позиції");
    await page
      .getByRole("button", {
        name: "Редагувати: Глиняне горнятко «Світанок»",
      })
      .click();
    const title = page.getByLabel("Назва виробу");
    await title.fill("Перша версія");
    await title.fill("Остаткова назва чернетки");
    await expect(title).toHaveValue("Остаткова назва чернетки");
    expect(inquiryLoads).toBe(1);

    await page.getByRole("button", { name: "Скасувати" }).click();
    await inquiriesTab.click();
    await delayedInquiryLoadStarted;
    expect(inquiryLoads).toBe(2);

    await page.locator(".artisan-inquiries__card-name").click();
    await expect(page.getByText("Підкажіть, будь ласка.")).toBeVisible();
    const delayedListResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/artisan/api/inquiries") &&
        response.request().method() === "GET",
    );
    releaseDelayedInquiryLoad?.();
    await delayedListResponse;
    await expect(inquiriesTab).not.toContainText(/\+/);

    await page.getByRole("button", { name: "← До списку звернень" }).click();
    await page.getByRole("button", { name: "Оновити список" }).click();
    await expect(
      page.getByRole("heading", { name: /Звернення \+3/ }),
    ).toBeVisible();
    expect(inquiryLoads).toBe(3);
  });

  test("artisan can retry a transient thread failure and recover an expired session", async ({
    page,
  }) => {
    let threadAttempts = 0;
    await page.route("**/artisan/api/profile", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mockProfile),
      }),
    );
    await page.route("**/artisan/api/listings", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ listings: [mockListing] }),
      }),
    );
    await page.route("**/artisan/api/inquiries", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          inquiries: [
            {
              id: "inq_test_101",
              listing_id: "lst_cup",
              listing_title: "Глиняне горнятко «Світанок»",
              buyer_name: "Оксана",
              buyer_contact_channel: "email",
              buyer_contact_value: "oksana@example.com",
              quote_label: "Стандартне 250мл",
              quote_price_uah: 350,
              status: "new",
              completed_at: null,
              last_message_at: "2026-12-14T10:05:00Z",
              latest_message_preview: "Підкажіть, будь ласка.",
              unread_count: 1,
              created_at: "2026-12-14T10:00:00Z",
            },
          ],
          chat_enabled: true,
        }),
      }),
    );
    await page.route("**/artisan/api/inquiries/inq_test_101", (route) => {
      threadAttempts += 1;
      if (threadAttempts === 1) {
        return route.fulfill({ status: 503, body: "{}" });
      }
      if (threadAttempts === 3) {
        return route.fulfill({ status: 401, body: "{}" });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "inq_test_101",
          listing_id: "lst_cup",
          listing_title: "Глиняне горнятко «Світанок»",
          buyer_name: "Оксана",
          buyer_contact_channel: "email",
          buyer_contact_value: "oksana@example.com",
          quote_label: "Стандартне 250мл",
          quote_price_uah: 350,
          status: "new",
          completed_at: null,
          last_message_at: "2026-12-14T10:05:00Z",
          created_at: "2026-12-14T10:00:00Z",
          messages: [
            {
              id: "msg_1",
              inquiry_id: "inq_test_101",
              sender: "buyer",
              body: "Підкажіть, будь ласка.",
              created_at: "2026-12-14T10:05:00Z",
            },
          ],
        }),
      });
    });

    await page.goto("/artisan/cabinet");
    await openCabinetSection(page, "Звернення");
    await page.getByText("Оксана").click();

    const error = page.locator(".notice--critical").last();
    await expect(error).toContainText("Діалог тимчасово недоступний");
    await page.getByRole("button", { name: "Спробувати ще раз" }).click();
    await expect(page.getByText("Підкажіть, будь ласка.")).toBeVisible();
    await page.getByRole("button", { name: "← До списку звернень" }).click();
    await page.getByText("Оксана").click();
    const expiredSession = page.locator(".notice--critical").last();
    await expect(expiredSession).toContainText("Сесія завершилася");
    await expect(
      expiredSession.getByRole("link", { name: "Увійти знову" }),
    ).toBeVisible();
    await expect(
      expiredSession.getByRole("button", { name: "Спробувати ще раз" }),
    ).toHaveCount(0);
    expect(threadAttempts).toBe(3);
  });
});
