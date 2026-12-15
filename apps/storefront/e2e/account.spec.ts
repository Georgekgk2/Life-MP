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

const INQUIRIES_LIST = {
  inquiries: [
    {
      id: "inq_e2e_01",
      listing_id: "lst_e2e_01",
      listing_title: "Глечик «Роса»",
      vendor_name: "Майстерня «Глина та Світло»",
      status: "in_progress",
      quote_label: "Стандарт",
      quote_price_uah: 78000,
      last_message_at: "2026-12-14T10:00:00.000Z",
      created_at: "2026-12-14T09:00:00.000Z",
      completed_at: null,
      latest_message_preview: "Доброго дня! Глечик є в наявності.",
      unread_count: 2,
    },
    {
      id: "inq_e2e_02",
      listing_id: "lst_e2e_02",
      listing_title: "Свічка «Мед»",
      vendor_name: "Майстерня «Бджілка»",
      status: "completed",
      quote_label: null,
      quote_price_uah: null,
      last_message_at: "2026-12-13T10:00:00.000Z",
      created_at: "2026-12-13T09:00:00.000Z",
      completed_at: "2026-12-13T12:00:00.000Z",
      latest_message_preview: "Послугу надано, дякую!",
      unread_count: 0,
    },
  ],
  next_cursor: null,
};

const INQUIRY_THREAD = {
  thread: {
    id: "inq_e2e_01",
    listing_id: "lst_e2e_01",
    listing_title: "Глечик «Роса»",
    vendor_name: "Майстерня «Глина та Світло»",
    buyer_name: "Олена Ковальчук",
    quote_label: "Стандарт",
    quote_price_uah: 78000,
    status: "in_progress",
    completed_at: null,
    last_message_at: "2026-12-14T10:00:00.000Z",
    messages: [
      {
        id: "msg_e2e_01",
        inquiry_id: "inq_e2e_01",
        sender: "buyer",
        body: "Доброго дня! Чи є глечик у наявності?",
        created_at: "2026-12-14T09:05:00.000Z",
      },
      {
        id: "msg_e2e_02",
        inquiry_id: "inq_e2e_01",
        sender: "vendor",
        body: "Доброго дня! Глечик є в наявності.",
        created_at: "2026-12-14T10:00:00.000Z",
      },
    ],
  },
  messages: [
    {
      id: "msg_e2e_01",
      inquiry_id: "inq_e2e_01",
      sender: "buyer",
      body: "Доброго дня! Чи є глечик у наявності?",
      created_at: "2026-12-14T09:05:00.000Z",
    },
    {
      id: "msg_e2e_02",
      inquiry_id: "inq_e2e_01",
      sender: "vendor",
      body: "Доброго дня! Глечик є в наявності.",
      created_at: "2026-12-14T10:00:00.000Z",
    },
  ],
};

type MockOptions = Readonly<{
  authenticated: boolean;
  inquiries?: "empty" | "list";
  cookieThreadId?: string;
  inquiriesPaging?: boolean;
}>;

const PAGE2_INQUIRY = {
  id: "inq_e2e_03",
  listing_id: "lst_e2e_03",
  listing_title: "Рушник «Льон»",
  vendor_name: "Майстерня «Ткаля»",
  status: "new",
  quote_label: null,
  quote_price_uah: null,
  last_message_at: "2026-12-12T10:00:00.000Z",
  created_at: "2026-12-12T09:00:00.000Z",
  completed_at: null,
  latest_message_preview: "Доброго дня!",
  unread_count: 0,
};

async function mockAccountApi(page: Page, options: MockOptions) {
  let loadMoreAttempts = 0;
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
      return fulfill(200, { customer: null });
    }
    if (path.includes("/inquiries")) {
      if (request.method() === "POST" && path.endsWith("/messages")) {
        const posted = request.postDataJSON() as { body?: string };
        return fulfill(201, {
          message: {
            id: "msg_e2e_sent",
            inquiry_id: "inq_e2e_01",
            sender: "buyer",
            body: posted.body ?? "",
            created_at: "2026-12-14T11:00:00.000Z",
          },
          thread_status: "in_progress",
        });
      }
      if (path.endsWith("/inquiries/inq_e2e_02")) {
        return fulfill(200, {
          ...INQUIRY_THREAD,
          thread: {
            ...INQUIRY_THREAD.thread,
            id: "inq_e2e_02",
            listing_title: "Свічка «Мед»",
            status: "completed",
            completed_at: "2026-12-13T12:00:00.000Z",
          },
        });
      }
      if (path.endsWith("/inquiries/inq_e2e_01")) {
        return fulfill(200, INQUIRY_THREAD);
      }
      if (options.inquiriesPaging) {
        const cursor = url.searchParams.get("cursor");
        if (cursor) {
          loadMoreAttempts += 1;
          if (loadMoreAttempts === 1) {
            return fulfill(503, { code: "service_unavailable" });
          }
          return fulfill(200, {
            inquiries: [PAGE2_INQUIRY],
            next_cursor: null,
          });
        }
        return fulfill(200, {
          inquiries: INQUIRIES_LIST.inquiries,
          next_cursor: "cur_page2",
        });
      }
      return fulfill(
        200,
        options.inquiries === "list"
          ? INQUIRIES_LIST
          : { inquiries: [], next_cursor: null },
      );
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

  await page.route("**/inquiry/api/thread**", (route) => {
    if (!options.cookieThreadId) {
      return route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: "Діалог не знайдено" }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        thread: {
          ...INQUIRY_THREAD.thread,
          id: options.cookieThreadId,
        },
        messages: INQUIRY_THREAD.messages,
      }),
    });
  });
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

    // Звернення tab: empty account inquiry list -> empty state with a hint.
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

  test("inquiries tab lists threads, opens detail and sends a message", async ({
    page,
  }) => {
    await mockAccountApi(page, {
      authenticated: true,
      inquiries: "list",
      cookieThreadId: "inq_e2e_02",
    });

    await page.goto("/account");
    await expect(page.locator("h1")).toContainText("Особистий кабінет покупця");

    await page.getByRole("tab", { name: /Звернення/ }).click();
    await expect(page.getByText("Глечик «Роса»")).toBeVisible();
    await expect(page.getByText("Свічка «Мед»")).toBeVisible();
    await expect(
      page.getByText("Доброго дня! Глечик є в наявності."),
    ).toBeVisible();
    await expect(page.getByLabel("Непрочитаних повідомлень: 2")).toBeVisible();

    await page
      .getByRole("button", { name: "Відкрити діалог: Глечик «Роса»" })
      .click();
    await expect(
      page.getByText("Доброго дня! Чи є глечик у наявності?"),
    ).toBeVisible();
    await expect(
      page.getByText("Майстер: Доброго дня! Глечик є в наявності."),
    ).toBeVisible();

    await page.locator("#customer-inquiry-message").fill("Дякую, замовляю!");
    await page.getByRole("button", { name: "Надіслати" }).click();
    await expect(page.getByText("Ви: Дякую, замовляю!")).toBeVisible();

    await page.getByRole("button", { name: /Усі звернення/ }).click();
    await expect(page.getByText("Свічка «Мед»")).toBeVisible();

    // Completed thread that IS the cookie thread keeps the review link.
    await page
      .getByRole("button", { name: "Відкрити діалог: Свічка «Мед»" })
      .click();
    const reviewLink = page.getByRole("link", { name: "Залишити відгук" });
    await expect(reviewLink).toBeVisible();
    await expect(reviewLink).toHaveAttribute("href", "/inquiry");
  });

  test("completed thread different from the cookie thread shows a review hint, not the link", async ({
    page,
  }) => {
    await mockAccountApi(page, {
      authenticated: true,
      inquiries: "list",
      cookieThreadId: "inq_e2e_01",
    });

    await page.goto("/account");
    await page.getByRole("tab", { name: /Звернення/ }).click();
    await page
      .getByRole("button", { name: "Відкрити діалог: Свічка «Мед»" })
      .click();

    await expect(
      page.getByText(/Відгук можна залишити в діалозі/),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Залишити відгук" }),
    ).toHaveCount(0);
  });

  test("load-more failure keeps loaded threads and retries only the next page", async ({
    page,
  }) => {
    await mockAccountApi(page, {
      authenticated: true,
      inquiries: "list",
      inquiriesPaging: true,
    });

    await page.goto("/account");
    await page.getByRole("tab", { name: /Звернення/ }).click();
    await expect(page.getByText("Глечик «Роса»")).toBeVisible();
    await expect(page.getByText("Свічка «Мед»")).toBeVisible();

    await page.getByRole("button", { name: "Завантажити ще" }).click();
    // Inline error with retry; the already-loaded list stays on screen.
    const retry = page.getByRole("button", { name: "Спробувати ще раз" });
    await expect(retry).toBeVisible();
    await expect(page.getByText("Глечик «Роса»")).toBeVisible();
    await expect(page.getByText("Свічка «Мед»")).toBeVisible();

    await retry.click();
    await expect(page.getByText("Рушник «Льон»")).toBeVisible();
    await expect(page.getByText("Глечик «Роса»")).toBeVisible();
    await expect(retry).toHaveCount(0);
  });

  test("inquiries tab shows the empty state when the list is empty", async ({
    page,
  }) => {
    await mockAccountApi(page, { authenticated: true, inquiries: "empty" });

    await page.goto("/account");
    await page.getByRole("tab", { name: /Звернення/ }).click();
    await expect(page.getByText("Звернень поки немає")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Перейти до каталогу" }),
    ).toBeVisible();
  });
});
