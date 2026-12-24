import { expect, test, type Page } from "@playwright/test";
import { openCabinetSection } from "./helpers/cabinet";

type MockListing = {
  id: string;
  vendor_id: string;
  title: string;
  description: string;
  listing_type: "product" | "service";
  category_slug: string | null;
  price_uah: number | null;
  price_variants:
    | {
        label: string;
        price_uah: number;
        description?: string | null;
      }[]
    | null;
  service_format: "offline_studio" | "online" | "on_site" | null;
  service_formats: NonNullable<MockListing["service_format"]>[] | null;
  service_participation: ("individual" | "group")[] | null;
  min_participants: number | null;
  max_participants: number | null;
  price_unit: "per_person" | "per_session" | null;
  duration: string | null;
  media?: { id: string; position: number }[];
  updated_at?: string;
  published_version?: {
    title: string;
    description: string;
    listing_type: "product" | "service";
    category_slug: string | null;
    price_uah: number | null;
    duration: string | null;
    media: {
      id: string;
      width: number | null;
      height: number | null;
      position: number;
    }[];
  } | null;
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

function listingDetails(body: Partial<MockListing>) {
  const isService = body.listing_type === "service";
  return {
    listing_type: isService ? ("service" as const) : ("product" as const),
    price_variants: body.price_variants ?? null,
    service_format: isService ? (body.service_format ?? null) : null,
    service_formats: isService ? (body.service_formats ?? null) : null,
    service_participation: isService
      ? (body.service_participation ?? null)
      : null,
    min_participants: isService ? (body.min_participants ?? null) : null,
    max_participants: isService ? (body.max_participants ?? null) : null,
    price_unit: isService ? (body.price_unit ?? null) : null,
    duration: isService ? (body.duration ?? null) : null,
  };
}

function setupMockArtisanBackend(
  page: Page,
  enableMediaUpload = false,
  enableAssistant = false,
) {
  let isAuthenticated = false;
  let listingCounter = 1;
  const capturedCreatePayloads: Record<string, unknown>[] = [];
  const capturedRegisterPayloads: Record<string, unknown>[] = [];
  const capturedAssistantRequests: Record<string, unknown>[] = [];
  let profileState = {
    vendor: {
      id: "vnd_e2e_01",
      handle: "hlyna-svitlo",
      name: "Майстерня «Глина та Світло»",
      status: "pending",
    },
    profile: {
      id: "vprof_e2e_01",
      public_contacts: undefined as unknown,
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
    await page.route("**/artisan/api/ai/assistant", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      capturedAssistantRequests.push(body);
      const requestFields = body.fields as Record<string, unknown> | undefined;
      const multiSuggestionScenario =
        body.scope === "listing" &&
        requestFields?.title === "Multi suggestion test";
      const currentFieldsRetryScenario =
        body.scope === "profile" &&
        requestFields?.description === "Актуальні поля перед повтором.";
      const latestMessage = Array.isArray(body.messages)
        ? body.messages[body.messages.length - 1]
        : undefined;
      const intentionalRetryError =
        (latestMessage as { text?: string } | undefined)?.text ===
        "Тестовий збій редагування запиту";
      if (
        ([1, 3].includes(capturedAssistantRequests.length) ||
          intentionalRetryError) &&
        !multiSuggestionScenario
      ) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            code: "ai_unavailable",
            message: "AI-асистент тимчасово недоступний.",
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          reply: currentFieldsRetryScenario
            ? "Я поставив кілька запитань для актуальної редакції."
            : "Я поставив кілька запитань і підготував варіант опису.",
          suggestions: multiSuggestionScenario
            ? [
                {
                  field: "title",
                  value: "Назва після перевірки",
                  reason: "Уточнює назву.",
                },
                {
                  field: "description",
                  value: "Опис після перевірки.",
                  reason: "Робить опис конкретнішим.",
                },
              ]
            : [
                {
                  field: "description",
                  value: "Кераміка ручної роботи, створена у Львові.",
                  reason: "Коротко пояснює, чим займається майстерня.",
                },
              ],
        }),
      });
    });
    await page.route("**/artisan/api/register", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      capturedRegisterPayloads.push(body);

      if (body.workshop_name === "Зайнята майстерня") {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            code: "conflict",
            message: "Workshop handle or profile already exists.",
          }),
        });
        return;
      }

      isAuthenticated = true;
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

    await page.route("**/artisan/api/login", async (route) => {
      isAuthenticated = true;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(profileState),
      });
    });

    await page.route("**/artisan/api/logout", async (route) => {
      isAuthenticated = false;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    });

    await page.route("**/artisan/api/profile", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            code: "unauthorized",
            message: "Unauthorized",
          }),
        });
        return;
      }

      if (route.request().method() === "PATCH") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        profileState = {
          ...profileState,
          profile: {
            ...profileState.profile,
            public_contacts: body.public_contacts,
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

    await page.route("**/artisan/api/listings/*/submit", async (route) => {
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
    });

    await page.route("**/artisan/api/listings/*", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({ status: 401, body: "{}" });
        return;
      }
      if (route.request().method() === "PATCH") {
        const url = route.request().url();
        const id = url.split("/").pop();
        const body = route.request().postDataJSON() as Partial<MockListing>;
        const target = listings.find((item) => item.id === id);
        if (!target) {
          await route.fulfill({ status: 404, body: "{}" });
          return;
        }
        if (target.state === "approved") {
          target.state = "draft";
        }
        target.title = String(body.title ?? target.title);
        target.description = String(body.description ?? target.description);
        target.category_slug = body.category_slug ?? null;
        target.price_uah = Number(body.price_uah ?? target.price_uah);
        Object.assign(target, listingDetails(body));
        target.updated_at = "2026-12-13T10:01:00.000Z";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ listing: target }),
        });
        return;
      }
      if (route.request().method() === "DELETE") {
        const url = route.request().url();
        const id = url.split("/").pop();
        const expectedUpdatedAt = (
          route.request().postDataJSON() as { expected_updated_at?: string }
        ).expected_updated_at;
        const target = listings.find((item) => item.id === id);
        if (!target || expectedUpdatedAt !== target.updated_at) {
          await route.fulfill({ status: 409, json: { code: "conflict" } });
          return;
        }
        listings = listings.filter((item) => item.id !== id);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ deleted: true, id }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route("**/artisan/api/listings", async (route) => {
      if (!isAuthenticated) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            code: "unauthorized",
            message: "Unauthorized",
          }),
        });
        return;
      }

      if (route.request().method() === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            listings,
            media_upload: { enabled: enableMediaUpload },
            ai_draft: { enabled: false, assistant_enabled: enableAssistant },
          }),
        });
        return;
      }

      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as Partial<MockListing>;
        capturedCreatePayloads.push(body);
        const created: MockListing = {
          id: `lst_e2e_${listingCounter++}`,
          vendor_id: "vnd_e2e_01",
          title: String(body.title),
          description: String(body.description),
          category_slug: body.category_slug ?? null,
          price_uah: Number(body.price_uah),
          ...listingDetails(body),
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
    getRegisterPayloads: () => capturedRegisterPayloads,
    getAssistantRequests: () => capturedAssistantRequests,
    setListings: (items: MockListing[]) => {
      listings = items;
    },
  };
}

async function expectNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  expect(hasOverflow).toBe(false);
}

async function expectBelowStickyHeader(page: Page, targetSelector: string) {
  await expect
    .poll(() =>
      page.evaluate((selector) => {
        const header = document.querySelector(".site-header");
        const target = document.querySelector(selector);
        if (!header || !target) return false;
        const headerRect = header.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        return (
          targetRect.top >= headerRect.bottom &&
          targetRect.top < window.innerHeight &&
          targetRect.bottom > headerRect.bottom
        );
      }, targetSelector),
    )
    .toBe(true);
}

async function loginToArtisanCabinet(page: Page, email: string) {
  await page.goto("/artisan/login");
  await page.getByLabel(/Електронна пошта/).fill(email);
  await page.getByLabel(/Пароль/).fill("StrongPassword123!");
  await page.getByRole("button", { name: "Увійти в кабінет" }).click();
}

test.describe("Real Artisan Cabinet E2E", () => {
  test("artisan can hide AI assistance per browser and restore it without changing moderation", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page, false, true);
    await backend.registerRoutes();
    await loginToArtisanCabinet(page, "ai-visibility@example.invalid");
    await expect(
      page.getByRole("heading", { name: "Огляд майстерні" }),
    ).toBeVisible();
    await page.getByRole("link", { name: /На вітрині/ }).click();
    await expect(
      page.getByRole("group", { name: "Тип позиції" }).getByRole("button", {
        name: /Вироби/,
      }),
    ).toBeVisible();

    await openCabinetSection(page, "Профіль");
    const settings = page.getByText("Налаштування ШІ-помічника");
    await settings.click();
    const visibleToggle = page.getByRole("checkbox", {
      name: /Показувати ШІ-підказки й генерацію/,
    });
    await expect(visibleToggle).toBeChecked();
    await expect(
      page.getByText(/Автоматична модерація подань працює окремо/),
    ).toBeVisible();

    await visibleToggle.uncheck();
    await expect(page.getByRole("status")).toContainText("збережено");
    await openCabinetSection(page, "Профіль");
    await page.getByRole("button", { name: "Редагувати профіль" }).click();
    await expect(page.locator("#artisan-ai-assistant-profile")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Перейти до ШІ-помічника" }),
    ).toHaveCount(0);

    // The page reopens in the section that was on the screen.
    await page.reload();
    await expect(page.getByRole("button", { name: "Вийти" })).toBeVisible();
    await page.getByText("Налаштування ШІ-помічника").click();
    await expect(visibleToggle).not.toBeChecked();

    await visibleToggle.check();
    await expect(page.getByRole("status")).toContainText("збережено");
    await openCabinetSection(page, "Позиції");
    await page.getByRole("button", { name: "Додати позицію" }).click();
    await expect(
      page.getByRole("button", { name: "Перейти до ШІ-помічника" }),
    ).toBeVisible();
    await expect(page.locator("#artisan-ai-assistant-listing")).toHaveCount(1);
    expect(backend.getAssistantRequests()).toEqual([]);
  });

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

    const backend = setupMockArtisanBackend(page, false, true);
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
    await expect(page.locator("#artisan-register-invite-code")).toHaveCount(0);
    await expect(page.getByLabel(/Електронна пошта/)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(page.getByText(/Потрібно надати згоду/)).toBeVisible();

    // 3. Complete open registration via BFF (no invite code field)
    await page.getByLabel(/Електронна пошта/).fill("olena@craft.ua");
    await page.getByLabel(/^Пароль/).fill("StrongPassword123!");
    await page.getByRole("button", { name: "Показати пароль" }).click();
    await expect(page.getByLabel(/^Пароль/)).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Сховати пароль" }).click();
    await expect(page.getByLabel(/^Пароль/)).toHaveAttribute(
      "type",
      "password",
    );
    await page
      .getByLabel(/Назва майстерні або бренду/)
      .fill("Майстерня «Глина та Світло»");
    await page.getByLabel(/Ім’я майстра/).fill("Олена Ковальчук");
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
      page.getByRole("heading", { name: "Додайте перший виріб або послугу" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(backend.getRegisterPayloads()[0]).not.toHaveProperty("invite_code");
    expect(backend.getRegisterPayloads()[0]).not.toHaveProperty("location");
    expect(backend.getRegisterPayloads()[0]).not.toHaveProperty("summary");

    // Verify zero auth tokens persisted in browser storage
    const storageSnapshot = await page.evaluate(() => ({
      localKeys: Object.keys(window.localStorage),
      sessionKeys: Object.keys(window.sessionStorage),
      localValues: Object.values(window.localStorage),
      sessionValues: Object.values(window.sessionStorage),
    }));
    const serializedStorage = JSON.stringify(storageSnapshot);
    expect(serializedStorage).not.toContain("life_artisan_session");
    expect(serializedStorage).not.toContain("life_artisan_reg_token");

    // 4. Edit profile via PATCH /artisan/api/profile
    await openCabinetSection(page, "Профіль");
    await page.getByRole("button", { name: "Редагувати профіль" }).click();
    await page
      .getByRole("textbox", { name: "Опис майстерні" })
      .fill("Авторська кераміка ручної роботи.");
    await page.getByLabel(/Дозволяю передавати цей текст/).check();
    await page.getByRole("button", { name: "Почати з питань" }).click();
    await expect(
      page.locator(".artisan-assistant").getByRole("alert"),
    ).toContainText("AI-асистент тимчасово недоступний.");
    const failedStartRequest = backend.getAssistantRequests()[0];
    expect(failedStartRequest?.messages).toEqual([
      {
        role: "user",
        text: "Постав мені кілька коротких запитань, щоб створити точний опис моєї майстерні. Питай по одному.",
      },
    ]);
    await page.getByRole("button", { name: "Спробувати ще раз" }).click();
    await expect(page.getByText("Я поставив кілька запитань")).toBeVisible();
    expect(backend.getAssistantRequests()[1]).toEqual(failedStartRequest);
    const profileAssistantRequest = backend.getAssistantRequests()[0];
    expect(profileAssistantRequest).toMatchObject({
      scope: "profile",
      consent: true,
    });
    expect(profileAssistantRequest?.fields).toEqual({
      description: "Авторська кераміка ручної роботи.",
    });
    expect(profileAssistantRequest).not.toHaveProperty("contacts");
    await page.getByRole("button", { name: "Застосувати" }).click();
    await expect(
      page.getByRole("textbox", { name: "Опис майстерні" }),
    ).toHaveValue("Кераміка ручної роботи, створена у Львові.");
    await page.getByRole("button", { name: "Почати з питань" }).click();
    await expect(
      page.locator(".artisan-assistant").getByRole("alert"),
    ).toContainText("AI-асистент тимчасово недоступний.");
    await page.getByLabel(/Дозволяю передавати цей текст/).uncheck();
    await expect(
      page.getByRole("button", { name: "Спробувати ще раз" }),
    ).toHaveCount(0);
    await page.getByLabel(/Дозволяю передавати цей текст/).check();
    await page.getByLabel(/Пропонувати перевірку після паузи/).check();
    const proactiveRequest = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        request.url().endsWith("/artisan/api/ai/assistant") &&
        request.postDataJSON()?.mode === "review",
    );
    await page
      .getByRole("textbox", { name: "Опис майстерні" })
      .fill("Кераміка авторського формування.");
    expect((await proactiveRequest).postDataJSON()).toMatchObject({
      mode: "review",
      scope: "profile",
      focus: "description",
      fields: { description: "Кераміка авторського формування." },
    });
    await page.getByLabel(/Місто або регіон/).fill("Івано-Франківськ");
    await page.getByRole("button", { name: "Зберегти профіль" }).click();
    await expect(
      page.getByText("Вкажіть хоча б один публічний контакт."),
    ).toBeVisible();
    await page.getByLabel("Телефон 1", { exact: true }).fill("0501234567");
    await page.getByLabel("Telegram", { exact: true }).fill("@potter_ua");
    await page.getByLabel("Основний спосіб зв’язку").selectOption("telegram");
    const saved = page.waitForRequest(
      (request) =>
        request.method() === "PATCH" &&
        request.url().endsWith("/artisan/api/profile"),
    );
    await page.getByRole("button", { name: "Зберегти профіль" }).click();
    expect((await saved).postDataJSON().public_contacts).toEqual({
      primary: "telegram",
      telegram: "potter_ua",
      phone1: "+380501234567",
    });
    await expect(page.getByRole("status")).toContainText(
      "Профіль майстерні успішно оновлено",
    );
    await expect(page.getByText(/Івано-Франківськ/)).toBeVisible();
    await openCabinetSection(page, "Профіль");
    await page.getByRole("button", { name: "Редагувати профіль" }).click();
    const preferred = page.getByLabel("Основний спосіб зв’язку");
    await expect(preferred).toHaveValue("telegram");
    await page.getByLabel("Telegram", { exact: true }).clear();
    await expect(preferred).toHaveValue("phone1");
    await page.getByRole("button", { name: "Зберегти профіль" }).click();
    await expect(page.getByRole("link", { name: /Telegram/ })).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /380501234567/ }),
    ).toBeVisible();

    // 5. Create a product draft
    await openCabinetSection(page, "Позиції");
    await page.getByRole("button", { name: "Додати позицію" }).click();
    await page.getByLabel(/Назва виробу/).fill("Керамічний глечик «Роса»");
    await page.getByLabel(/Категорія/).selectOption("keramika-i-posud");
    await page
      .getByLabel(/Опис виробу/)
      .fill(
        "Глечик ручної роботи з натуральної глини, випалений у дров’яній печі.",
      );
    const addVariant = page.getByRole("button", { name: "+ Додати варіант" });
    await addVariant.click();
    const firstVariant = page.getByRole("group", {
      name: "Варіант 1",
      exact: true,
    });
    await firstVariant.getByLabel("Назва варіанта").fill("500 мл");
    await firstVariant.getByLabel("Ціна, ₴").fill("780");
    const variantDescription = firstVariant.getByLabel(
      "Опис варіанта (необов’язково)",
    );
    await expect(variantDescription).toHaveAttribute("rows", "3");
    await expect(variantDescription).toHaveAttribute("maxlength", "500");
    await variantDescription.fill("Велика свічка для великих кімнат");
    await addVariant.click();
    const secondVariant = page.getByRole("group", {
      name: "Варіант 2",
      exact: true,
    });
    await secondVariant.getByLabel("Назва варіанта").fill("250 мл");
    await secondVariant.getByLabel("Ціна, ₴").fill("500");
    await addVariant.click();
    const freeVariant = page.getByRole("group", {
      name: "Варіант 3",
      exact: true,
    });
    await freeVariant.getByLabel("Назва варіанта").fill("Дегустаційний зразок");
    await freeVariant.getByLabel("Варіант 3 безкоштовний").check();
    const preview = page.getByText("Попередній перегляд картки");
    await expect(preview).toBeVisible();
    await expect(
      page.locator("details.artisan-listing-preview"),
    ).toHaveJSProperty("open", false);
    await preview.click();
    const previewCard = page.getByRole("article", {
      name: "Попередній перегляд картки позиції",
    });
    await expect(previewCard).toContainText("Керамічний глечик «Роса»");
    await expect(previewCard).toContainText(
      "Глечик ручної роботи з натуральної глини, випалений у дров’яній печі.",
    );
    await expect(previewCard).toContainText("500 мл — 780 ₴");
    await expect(previewCard).toContainText("250 мл — 500 ₴");
    await expect(previewCard).toContainText(
      "Дегустаційний зразок — Безкоштовно",
    );
    await expectNoHorizontalOverflow(page);
    expect(backend.getCreatePayloads()).toHaveLength(0);
    await page.getByRole("button", { name: "Прибрати варіант 3" }).click();
    await page.reload();
    await page.getByRole("button", { name: "Додати позицію" }).click();
    await expect(page.getByLabel(/Назва виробу/)).toHaveValue(
      "Керамічний глечик «Роса»",
    );
    await expect(page.getByLabel(/Ціна, гривні/)).toHaveCount(0);
    await expect(firstVariant.getByLabel("Ціна, ₴")).toHaveValue("780");
    await expect(secondVariant.getByLabel("Назва варіанта")).toHaveValue(
      "250 мл",
    );
    await expect(page.getByText("Стартова ціна: від 500 ₴")).toBeVisible();
    await page.getByRole("button", { name: "Зберегти як чернетку" }).click();
    await expect(
      page.getByRole("heading", { name: "Керамічний глечик «Роса»" }),
    ).toBeVisible();
    expect("service_format" in (backend.getCreatePayloads()[0] ?? {})).toBe(
      false,
    );
    expect(backend.getCreatePayloads()[0]).toMatchObject({
      category_slug: "keramika-i-posud",
      price_uah: 500,
      price_variants: [
        {
          label: "500 мл",
          price_uah: 780,
          description: "Велика свічка для великих кімнат",
        },
        { label: "250 мл", price_uah: 500, description: null },
      ],
    });
    await expect(
      page
        .getByRole("list", { name: "Позиції майстерні" })
        .getByText("Кераміка та посуд", { exact: true }),
    ).toBeVisible();
    const createdVariants = page.getByRole("list", {
      name: "Варіанти та ціни",
    });
    await expect(createdVariants.getByRole("listitem")).toHaveCount(2);
    await expect(createdVariants.getByRole("listitem").nth(0)).toContainText(
      "500 мл — 780 ₴",
    );
    await expect(createdVariants.getByRole("listitem").nth(0)).toContainText(
      "Велика свічка для великих кімнат",
    );
    await expect(
      createdVariants
        .getByRole("listitem")
        .nth(1)
        .locator(".artisan-cabinet__variant-description"),
    ).toHaveCount(0);
    await expect(createdVariants.getByRole("listitem").nth(1)).toContainText(
      "250 мл — 500 ₴",
    );

    // 6. Create a service draft with format & duration
    await page.getByRole("button", { name: "Додати позицію" }).click();
    await expect(page.getByLabel(/Категорія/)).toHaveValue("keramika-i-posud");
    await page.getByLabel("Послуга / майстер-клас").check();
    await page
      .getByLabel(/Назва послуги або майстер-класу/)
      .fill("Майстер-клас із ліплення чашки");
    await page.getByLabel(/Категорія/).selectOption("maisteria");
    await page.getByRole("checkbox", { name: "Офлайн у майстерні" }).check();
    await page.getByRole("checkbox", { name: "Онлайн" }).check();
    await page.getByRole("checkbox", { name: "Індивідуально" }).check();
    await page.getByRole("checkbox", { name: "У групі" }).check();
    const participants = page.getByRole("group", {
      name: "Кількість учасників",
    });
    await participants.getByLabel("Від", { exact: true }).fill("2");
    await participants.getByLabel("До", { exact: true }).fill("1");
    await page.getByRole("radio", { name: "За 1 людину" }).check();
    await page.getByRole("button", { name: "2 год", exact: true }).click();
    await expect(page.getByLabel(/Тривалість/)).toHaveValue("2 год");
    await page
      .getByLabel(/Опис послуги або програми/)
      .fill(
        "Спокійне практичне заняття у майстерні з ручного ліплення власної чашки.",
      );
    await page.getByLabel(/Вартість послуги, гривні/).fill("1100");
    await page.getByRole("button", { name: "Зберегти як чернетку" }).click();
    await expect(participants.getByLabel("До", { exact: true })).toBeFocused();
    await expect(
      page.getByText("Кількість «До» має бути не меншою за кількість «Від»"),
    ).toBeVisible();
    await page.getByText("Попередній перегляд картки").click();
    const servicePreview = page.getByRole("article", {
      name: "Попередній перегляд картки позиції",
    });
    await expect(servicePreview).toContainText("У групі");
    await expect(servicePreview).not.toContainText("2–1");
    await participants.getByLabel("До", { exact: true }).fill("6");
    await expect(servicePreview).toContainText("Офлайн у майстерні · Онлайн");
    await expect(servicePreview).toContainText("У групі (учасників: 2–6)");
    await expect(servicePreview).toContainText("2 год");
    await expect(servicePreview).toContainText("1 100 ₴ / за 1 людину");
    await expectNoHorizontalOverflow(page);
    await page.getByRole("button", { name: "Зберегти як чернетку" }).click();
    await expect(
      page.getByRole("heading", { name: "Майстер-клас із ліплення чашки" }),
    ).toBeVisible();
    await expect(page.getByText("Офлайн у майстерні · Онлайн")).toBeVisible();
    await expect(
      page.getByText("Індивідуально · У групі (2–6 осіб)"),
    ).toBeVisible();
    await expect(page.getByText("1 100 ₴ / за 1 людину")).toBeVisible();
    expect(backend.getCreatePayloads()[1]).toMatchObject({
      service_formats: ["offline_studio", "online"],
      service_format: "offline_studio",
      service_participation: ["individual", "group"],
      min_participants: 2,
      max_participants: 6,
      price_unit: "per_person",
    });

    // 7. Edit product draft
    await page
      .getByRole("button", { name: "Редагувати: Керамічний глечик «Роса»" })
      .click();
    await expect(firstVariant.getByLabel("Ціна, ₴")).toHaveValue("780");
    await page.getByRole("button", { name: "Прибрати варіант 2" }).click();
    await expect(secondVariant).toHaveCount(0);
    await expect(page.getByText("Стартова ціна: від 780 ₴")).toBeVisible();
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

    // 9. Duplicate and submit a service without copying its title.
    await page
      .getByRole("button", {
        name: "Дублювати: Майстер-клас із ліплення чашки",
      })
      .click();
    const duplicateTitle = page.getByLabel(/Назва послуги або майстер-класу/);
    const usesMobileEditorFocus = await page.evaluate(
      () => window.matchMedia("(max-width: 47.99rem)").matches,
    );
    if (usesMobileEditorFocus) {
      await expect(page.locator("#artisan-listing-editor-title")).toBeFocused();
      await expect(duplicateTitle).not.toBeFocused();
    } else {
      await expect(duplicateTitle).toBeFocused();
    }
    await expect(duplicateTitle).toHaveValue("");
    await expect(
      page.getByRole("checkbox", { name: "Офлайн у майстерні" }),
    ).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Онлайн" })).toBeChecked();
    await expect(
      page.getByRole("checkbox", { name: "Індивідуально" }),
    ).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "У групі" })).toBeChecked();
    await expect(participants.getByLabel("Від", { exact: true })).toHaveValue(
      "2",
    );
    await expect(participants.getByLabel("До", { exact: true })).toHaveValue(
      "6",
    );
    await expect(
      page.getByRole("radio", { name: "За 1 людину" }),
    ).toBeChecked();
    await expect(page.getByLabel(/Тривалість/)).toHaveValue("2 год");
    await expect(page.getByLabel(/Вартість послуги, гривні/)).toHaveValue(
      "1100",
    );
    await duplicateTitle.fill("Майстер-клас із ліплення тарілки");
    await page
      .getByRole("button", { name: "Зберегти і надіслати на модерацію" })
      .click();
    await expect(page.getByRole("status")).toHaveText(
      "Позицію створено та надіслано на модерацію.",
    );

    // 10. Logout -> redirects to /artisan/login
    await openCabinetSection(page, "Профіль");
    await page.getByRole("button", { name: "Вийти" }).click();
    await expect(page).toHaveURL("/artisan/login");
    await expectNoHorizontalOverflow(page);

    // 11. Unauthenticated /artisan/cabinet renders login/register prompt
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

    // 12. Login flow -> back to /artisan/cabinet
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

  test("retries remaining photos on the same draft before sending it to moderation", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page, true);
    await backend.registerRoutes();
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NgYGD4DwABBAEAJzQnCgAAAABJRU5ErkJggg==",
      "base64",
    );
    let uploadAttempts = 0;
    await page.route("**/artisan/api/listings/*/media", async (route) => {
      uploadAttempts += 1;
      if (uploadAttempts === 2) {
        await route.fulfill({
          status: 503,
          json: { code: "media_unavailable" },
        });
        return;
      }
      await route.fulfill({
        status: 201,
        json: {
          media: { id: `photo-${uploadAttempts}`, position: uploadAttempts },
        },
      });
    });
    await page.route("**/artisan/api/listings/*/media/*", (route) =>
      route.fulfill({ contentType: "image/png", body: png }),
    );
    const operations: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST") return;
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/listings")) operations.push("create");
      if (path.endsWith("/media")) operations.push("upload");
      if (path.endsWith("/submit")) operations.push("submit");
    });

    await page.goto("/artisan/login");
    await page.getByLabel(/Електронна пошта/).fill("photo@craft.ua");
    await page.getByLabel(/Пароль/).fill("StrongPassword123!");
    await page.getByRole("button", { name: "Увійти в кабінет" }).click();
    await page.getByRole("button", { name: "Додати позицію" }).click();
    await page.getByLabel(/Назва виробу/).fill("Глечик із фотографіями");
    await page.getByLabel(/Категорія/).selectOption("dim");
    await page
      .getByLabel(/Опис виробу/)
      .fill("Авторський глечик ручної роботи з натуральної глини.");
    await page.getByLabel(/Ціна, гривні/).fill("780");
    await page.getByLabel("Фото позиції").setInputFiles(
      ["cover.png", "detail.png", "extra.png"].map((name) => ({
        name,
        mimeType: "image/png",
        buffer: png,
      })),
    );
    const photos = page.getByRole("list", { name: "Вибрані фото" });
    await expect(photos.getByRole("img")).toHaveCount(3);
    await page
      .getByRole("button", { name: "Прибрати фото: extra.png" })
      .click();

    const submit = page.getByRole("button", {
      name: "Зберегти і надіслати на модерацію",
    });
    await submit.click();
    await expect(
      page
        .getByRole("region", { name: "Редагувати позицію" })
        .getByRole("alert"),
    ).toContainText(
      "Чернетку збережено, але не вдалося додати фото «detail.png».",
    );
    expect(operations).toEqual(["create", "upload", "upload"]);
    await expect(photos.getByRole("img", { name: "detail.png" })).toBeVisible();
    await expect(photos.getByRole("img", { name: "cover.png" })).toHaveCount(0);
    await submit.click();

    await expect(page.getByRole("status")).toHaveText(
      "Позицію створено та надіслано на модерацію.",
    );
    expect(operations).toEqual([
      "create",
      "upload",
      "upload",
      "upload",
      "submit",
    ]);
    expect(backend.getCreatePayloads()).toHaveLength(1);
  });

  test("adds and removes photos while editing an existing listing", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page, true);
    backend.setListings([
      {
        id: "lst_edit_photos",
        vendor_id: "vnd_e2e_01",
        title: "Свічник із фото",
        description: "Керамічний свічник ручної роботи.",
        listing_type: "product",
        category_slug: "dim",
        price_uah: 450,
        price_variants: null,
        service_format: null,
        service_formats: null,
        service_participation: null,
        min_participants: null,
        max_participants: null,
        price_unit: null,
        duration: null,
        media: [{ id: "photo-existing-1", position: 1 }],
        state: "approved",
      },
    ]);
    await backend.registerRoutes();

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NgYGD4DwABBAEAJzQnCgAAAABJRU5ErkJggg==",
      "base64",
    );
    const deletedPhotos: string[] = [];
    let uploadCount = 0;
    await page.route("**/artisan/api/listings/*/media/*", async (route) => {
      if (route.request().method() === "DELETE") {
        deletedPhotos.push(new URL(route.request().url()).pathname);
        await route.fulfill({ status: 200, json: { deleted: true } });
        return;
      }
      await route.fulfill({ contentType: "image/png", body: png });
    });
    await page.route("**/artisan/api/listings/*/media", async (route) => {
      uploadCount += 1;
      await route.fulfill({
        status: 201,
        json: {
          media: {
            id: `photo-new-${uploadCount}`,
            position: uploadCount + 1,
          },
        },
      });
    });

    await page.goto("/artisan/login");
    await page.getByLabel(/Електронна пошта/).fill("photo-edit@craft.ua");
    await page.getByLabel(/Пароль/).fill("StrongPassword123!");
    await page.getByRole("button", { name: "Увійти в кабінет" }).click();
    await openCabinetSection(page, "Позиції");

    await page
      .getByRole("button", { name: "Редагувати: Свічник із фото" })
      .click();
    const editor = page.getByRole("region", { name: "Редагувати позицію" });
    await expect(
      editor
        .getByRole("list", { name: "Наявні фото позиції" })
        .getByRole("img"),
    ).toHaveCount(1);
    await expect(editor.getByText(/Фото: 1 з 5/)).toBeVisible();

    // Adding a new photo in edit mode previews it next to the existing one.
    await editor.locator("#artisan-draft-photos").setInputFiles({
      name: "new-photo.png",
      mimeType: "image/png",
      buffer: png,
    });
    await expect(
      editor.getByRole("list", { name: "Вибрані фото" }).getByRole("img"),
    ).toHaveCount(1);
    await expect(editor.getByText(/Фото: 2 з 5/)).toBeVisible();
    await editor.getByText("Попередній перегляд картки").click();
    const preview = editor.getByRole("article", {
      name: "Попередній перегляд картки позиції",
    });
    await expect(
      preview.getByRole("img", { name: "Фото 1: Свічник із фото" }),
    ).toBeVisible();
    await expect(
      preview.getByRole("img", { name: "new-photo.png" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(uploadCount).toBe(0);

    // Saving the edit uploads the queued photo.
    await page.getByRole("button", { name: "Зберегти як чернетку" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Чернетку оновлено." }),
    ).toHaveText(
      "Чернетку оновлено. Опублікована версія залишиться на вітрині до схвалення змін.",
    );
    expect(uploadCount).toBe(1);

    // Re-opening the editor shows both photos; removing one asks for confirm.
    await page
      .getByRole("button", { name: "Редагувати: Свічник із фото" })
      .click();
    const reopened = page.getByRole("region", { name: "Редагувати позицію" });
    await expect(
      reopened
        .getByRole("list", { name: "Наявні фото позиції" })
        .getByRole("img"),
    ).toHaveCount(2);
    await reopened.getByRole("button", { name: "Прибрати фото 1" }).click();
    await expect(
      reopened.getByRole("group", { name: "Підтвердження видалення фото" }),
    ).toContainText("Прибрати фото 1?");
    await reopened.getByRole("button", { name: "Так, видалити" }).click();
    await expect(
      reopened
        .getByRole("list", { name: "Наявні фото позиції" })
        .getByRole("img"),
    ).toHaveCount(1);
    expect(deletedPhotos).toHaveLength(1);
    expect(deletedPhotos[0]).toMatch(
      /\/listings\/lst_edit_photos\/media\/photo-existing-1$/,
    );
  });

  test("approved listing card photos panel allows removing the first photo and adding a new one", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page, true);
    backend.setListings([
      {
        id: "lst_approved_photos",
        vendor_id: "vnd_e2e_01",
        title: "Звукова сесія",
        description: "Авторська звукова сесія ручної роботи.",
        listing_type: "product",
        category_slug: "dim",
        price_uah: 900,
        price_variants: null,
        service_format: null,
        service_formats: null,
        service_participation: null,
        min_participants: null,
        max_participants: null,
        price_unit: null,
        duration: null,
        media: [{ id: "photo-approved-1", position: 0 }],
        state: "approved",
      },
    ]);
    await backend.registerRoutes();

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NgYGD4DwABBAEAJzQnCgAAAABJRU5ErkJggg==",
      "base64",
    );
    const deletedPhotos: string[] = [];
    let uploadCount = 0;
    await page.route("**/artisan/api/listings/*/media/*", async (route) => {
      if (route.request().method() === "DELETE") {
        deletedPhotos.push(new URL(route.request().url()).pathname);
        await route.fulfill({ status: 200, json: { deleted: true } });
        return;
      }
      await route.fulfill({ contentType: "image/png", body: png });
    });
    await page.route("**/artisan/api/listings/*/media", async (route) => {
      uploadCount += 1;
      await route.fulfill({
        status: 201,
        json: {
          media: {
            id: `photo-new-${uploadCount}`,
            position: uploadCount,
          },
        },
      });
    });

    await page.goto("/artisan/login");
    await page.getByLabel(/Електронна пошта/).fill("approved-photos@craft.ua");
    await page.getByLabel(/Пароль/).fill("StrongPassword123!");
    await page.getByRole("button", { name: "Увійти в кабінет" }).click();
    await openCabinetSection(page, "Позиції");

    await expect(page.getByText("Схвалено", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Фото: 1 з 5: Звукова сесія" })
      .click();
    const panel = page.getByRole("region", { name: "Фото: Звукова сесія" });
    await expect(
      panel.getByRole("list", { name: "Додані фото" }).getByRole("img"),
    ).toHaveCount(1);
    await expect(
      panel.getByRole("button", { name: "Обрати фото", exact: true }),
    ).toBeVisible();

    // Removing the first photo of an approved listing succeeds and the
    // listing returns to draft without a reload.
    await panel.getByRole("button", { name: "Видалити фото 1" }).click();
    const confirm = panel.getByRole("group", {
      name: "Підтвердження видалення",
    });
    await expect(confirm).toContainText("Видалити фото 1?");
    await confirm.getByRole("button", { name: "Так, видалити" }).click();
    await expect(
      panel.getByRole("list", { name: "Додані фото" }).getByRole("img"),
    ).toHaveCount(0);
    expect(deletedPhotos).toHaveLength(1);
    expect(deletedPhotos[0]).toMatch(
      /\/listings\/lst_approved_photos\/media\/photo-approved-1$/,
    );
    await expect(page.getByText("Чернетка", { exact: true })).toBeVisible();
    await expect(page.getByText("Схвалено", { exact: true })).toHaveCount(0);

    // Adding a photo through the same panel works as well.
    await panel
      .locator('input[aria-label="Обрати фото: Звукова сесія"]')
      .setInputFiles({
        name: "replacement.png",
        mimeType: "image/png",
        buffer: png,
      });
    await expect(
      panel.getByRole("list", { name: "Додані фото" }).getByRole("img"),
    ).toHaveCount(1);
    expect(uploadCount).toBe(1);
    await expect(page.getByText("Чернетка", { exact: true })).toBeVisible();
  });

  test("removing an existing photo in the editor of an approved listing returns it to draft", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page, true);
    backend.setListings([
      {
        id: "lst_approved_editor_photo",
        vendor_id: "vnd_e2e_01",
        title: "Гончарний майстер-клас",
        description: "Майстер-клас із гончарства ручної роботи.",
        listing_type: "product",
        category_slug: "dim",
        price_uah: 1200,
        price_variants: null,
        service_format: null,
        service_formats: null,
        service_participation: null,
        min_participants: null,
        max_participants: null,
        price_unit: null,
        duration: null,
        media: [{ id: "photo-editor-1", position: 0 }],
        state: "approved",
      },
    ]);
    await backend.registerRoutes();

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NgYGD4DwABBAEAJzQnCgAAAABJRU5ErkJggg==",
      "base64",
    );
    const deletedPhotos: string[] = [];
    await page.route("**/artisan/api/listings/*/media/*", async (route) => {
      if (route.request().method() === "DELETE") {
        deletedPhotos.push(new URL(route.request().url()).pathname);
        await route.fulfill({ status: 200, json: { deleted: true } });
        return;
      }
      await route.fulfill({ contentType: "image/png", body: png });
    });

    await page.goto("/artisan/login");
    await page.getByLabel(/Електронна пошта/).fill("approved-editor@craft.ua");
    await page.getByLabel(/Пароль/).fill("StrongPassword123!");
    await page.getByRole("button", { name: "Увійти в кабінет" }).click();
    await openCabinetSection(page, "Позиції");

    await expect(page.getByText("Схвалено", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Редагувати: Гончарний майстер-клас" })
      .click();
    const editor = page.getByRole("region", { name: "Редагувати позицію" });
    await expect(
      editor
        .getByRole("list", { name: "Наявні фото позиції" })
        .getByRole("img"),
    ).toHaveCount(1);

    await editor.getByRole("button", { name: "Прибрати фото 1" }).click();
    await expect(
      editor.getByRole("group", { name: "Підтвердження видалення фото" }),
    ).toContainText("Прибрати фото 1?");
    await editor.getByRole("button", { name: "Так, видалити" }).click();
    await expect(
      editor
        .getByRole("list", { name: "Наявні фото позиції" })
        .getByRole("img"),
    ).toHaveCount(0);
    expect(deletedPhotos).toHaveLength(1);
    expect(deletedPhotos[0]).toMatch(
      /\/listings\/lst_approved_editor_photo\/media\/photo-editor-1$/,
    );

    await editor.getByRole("button", { name: "Скасувати" }).click();
    await expect(page.getByText("Чернетка", { exact: true })).toBeVisible();
    await expect(page.getByText("Схвалено", { exact: true })).toHaveCount(0);
  });

  test("renders price variants as a vertical list on the listing card", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page);
    backend.setListings([
      {
        id: "lst_variants_1",
        vendor_id: "vnd_e2e_01",
        title: "Свічка з варіантами",
        description: "Свічка з бджолиного воску ручної роботи.",
        listing_type: "product",
        category_slug: "dim",
        price_uah: 250,
        price_variants: [
          { label: "10 мл", price_uah: 250 },
          { label: "30 мл", price_uah: 500 },
        ],
        service_format: null,
        service_formats: null,
        service_participation: null,
        min_participants: null,
        max_participants: null,
        price_unit: null,
        duration: null,
        state: "draft",
      },
    ]);
    await backend.registerRoutes();

    await page.goto("/artisan/login");
    await page.getByLabel(/Електронна пошта/).fill("variants@craft.ua");
    await page.getByLabel(/Пароль/).fill("StrongPassword123!");
    await page.getByRole("button", { name: "Увійти в кабінет" }).click();
    await openCabinetSection(page, "Позиції");

    const variants = page.getByRole("list", { name: "Варіанти та ціни" });
    await expect(variants.getByRole("listitem")).toHaveCount(2);
    await expect(variants.getByRole("listitem").nth(0)).toContainText(
      "10 мл —",
    );
    await expect(variants.getByRole("listitem").nth(1)).toContainText(
      "30 мл —",
    );
    const secondVariantBorder = await variants
      .getByRole("listitem")
      .nth(1)
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return { width: style.borderTopWidth, style: style.borderTopStyle };
      });
    expect(secondVariantBorder.style).toBe("solid");
    expect(secondVariantBorder.width).not.toBe("0px");
  });

  test("registers a cabinet with no invite code (open registration)", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page);
    await backend.registerRoutes();

    await page.goto("/artisan/register?invite=%20INVALID-INVITE%20");
    await expect(page.locator("#artisan-register-invite-code")).toHaveCount(0);
    await page.getByLabel(/Електронна пошта/).fill("open-reg@craft.ua");
    await page.getByLabel(/^Пароль/).fill("StrongPassword123!");
    await page
      .getByLabel(/Назва майстерні або бренду/)
      .fill("Майстерня «Світло»");
    await page.getByLabel(/Ім’я майстра/).fill("Марія Шевченко");
    await page.locator("#artisan-reg-terms").check({ force: true });
    await page.locator("#artisan-reg-privacy").check({ force: true });
    await page
      .getByRole("button", { name: "Зареєструвати кабінет майстра" })
      .click();

    await expect(page).toHaveURL("/artisan/cabinet");
    const payload = backend.getRegisterPayloads()[0];
    expect(payload).not.toHaveProperty("invite_code");
    expect(payload?.use_pending_registration).toBeUndefined();
  });

  test("recovers cleanly from a 409 handle collision using use_pending_registration", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page);
    await backend.registerRoutes();

    await page.goto("/artisan/register");
    await page.getByLabel(/Електронна пошта/).fill("retry@craft.ua");
    await page.getByLabel(/^Пароль/).fill("StrongPassword123!");
    await page
      .getByLabel(/Назва майстерні або бренду/)
      .fill("Зайнята майстерня");
    await page.getByLabel(/Ім’я майстра/).fill("Ірина Мельник");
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
    expect(backend.getRegisterPayloads()).toHaveLength(1);
    expect(
      backend.getRegisterPayloads()[0]?.use_pending_registration,
    ).toBeUndefined();

    await page
      .getByLabel(/Назва майстерні або бренду/)
      .fill("Майстерня «Тепла Глина»");
    await page
      .getByRole("button", { name: "Зареєструвати кабінет майстра" })
      .click();

    await expect(page).toHaveURL("/artisan/cabinet");
    await expect(
      page.getByRole("heading", { name: "Майстерня «Тепла Глина»" }),
    ).toBeVisible();
    expect(backend.getRegisterPayloads()).toHaveLength(2);
    expect(backend.getRegisterPayloads()[1]?.use_pending_registration).toBe(
      true,
    );
  });

  test("allows editing approved listings (with re-moderation notice) and deleting listings with 2-tap confirmation", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page);
    backend.setListings([
      {
        id: "lst_approved_1",
        vendor_id: "vnd_e2e_01",
        title: "Схвалений свічник",
        description: "Керамічний свічник ручної роботи.",
        listing_type: "product",
        category_slug: "dim",
        price_uah: 450,
        price_variants: null,
        service_format: null,
        service_formats: null,
        service_participation: null,
        min_participants: null,
        max_participants: null,
        price_unit: null,
        duration: null,
        state: "approved",
        updated_at: "2026-12-13T10:00:00.000Z",
        published_version: {
          title: "Схвалений свічник",
          description: "Керамічний свічник ручної роботи.",
          listing_type: "product",
          category_slug: "dim",
          price_uah: 450,
          duration: null,
          media: [],
        },
      },
    ]);
    await backend.registerRoutes();

    // Login
    await page.goto("/artisan/login");
    await page.getByLabel(/Електронна пошта/).fill("olena@craft.ua");
    await page.getByLabel(/Пароль/).fill("StrongPassword123!");
    await page.getByRole("button", { name: "Увійти в кабінет" }).click();
    await expect(page).toHaveURL("/artisan/cabinet");
    await openCabinetSection(page, "Позиції");

    // 1. Approved listing has «Редагувати» and «Видалити» buttons
    await expect(
      page.getByRole("heading", { name: "Схвалений свічник" }),
    ).toBeVisible();
    await expect(page.getByText("Схвалено", { exact: true })).toBeVisible();
    const editBtn = page.getByRole("button", {
      name: "Редагувати: Схвалений свічник",
    });
    await expect(editBtn).toBeVisible();
    const deleteBtn = page.getByRole("button", {
      name: "Видалити: Схвалений свічник",
    });
    await expect(deleteBtn).toBeVisible();

    // 2. Click «Редагувати» on approved listing
    await editBtn.click();
    await expect(
      page.getByText(
        "Опублікована версія й її фото залишаються на вітрині, поки ви готуєте зміни. Надішліть редакцію на перевірку, коли будете готові замінити її.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Зберегти і надіслати на модерацію" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Зберегти як чернетку" }),
    ).toBeVisible();

    // 3. Save as draft
    await page.getByLabel(/Назва виробу/).fill("Схвалений свічник (оновлений)");
    await page.getByRole("button", { name: "Зберегти як чернетку" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Чернетку оновлено." }),
    ).toHaveText(
      "Чернетку оновлено. Опублікована версія залишиться на вітрині до схвалення змін.",
    );
    await expect(
      page.getByRole("heading", { name: "Схвалений свічник (оновлений)" }),
    ).toBeVisible();

    // 4. Test warning and 2-tap delete while the approved snapshot remains public.
    const delTrigger = page.getByRole("button", {
      name: "Видалити: Схвалений свічник (оновлений)",
    });
    await delTrigger.click();
    await expect(page.getByText(/Позицію буде знято з вітрини/)).toBeVisible();
    const cancelDeleteBtn = page.getByRole("button", { name: "Скасувати" });
    await cancelDeleteBtn.click();
    await expect(page.getByText(/Позицію буде знято з вітрини/)).toHaveCount(0);

    // 5. Confirm deletion
    await delTrigger.click();
    await expect(page.getByText(/Позицію буде знято з вітрини/)).toBeVisible();
    await page
      .getByRole("button", {
        name: "Підтвердити видалення: Схвалений свічник (оновлений)",
      })
      .click();
    await expect(page.getByRole("status")).toHaveText(
      "Позицію видалено з кабінету.",
    );
    await expect(
      page.getByRole("heading", { name: "Схвалений свічник (оновлений)" }),
    ).toHaveCount(0);
  });

  test("keeps profile AI disclosure available before explicit consent on mobile", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const backend = setupMockArtisanBackend(page, false, true);
    await backend.registerRoutes();

    await loginToArtisanCabinet(page, "profile-ai@craft.ua");
    await openCabinetSection(page, "Профіль");
    await page.getByRole("button", { name: "Редагувати профіль" }).click();

    const assistant = page.locator(".artisan-assistant");
    await expect(
      assistant.locator(".artisan-assistant__privacy-summary"),
    ).toBeVisible();
    const disclosure = assistant.locator(".artisan-assistant__privacy-details");
    await expect(disclosure).toBeVisible();
    await expect(disclosure).not.toHaveJSProperty("open", true);
    await disclosure.getByText("Докладно про дані та провайдерів").click();
    await expect(disclosure).toHaveJSProperty("open", true);
    await expect(disclosure).toContainText("Nemotron");
    await expect(
      assistant.getByLabel(/Дозволяю передавати цей текст/),
    ).not.toBeChecked();

    await page
      .getByRole("textbox", { name: "Опис майстерні" })
      .fill("Нове приватне формулювання без дозволу.");
    expect(backend.getAssistantRequests()).toHaveLength(0);
    const profileJump = page.getByRole("button", {
      name: "Перейти до помічника опису",
    });
    await expect(profileJump).toBeVisible();
    await profileJump.click();
    await expect(page.locator("#artisan-ai-assistant-profile")).toBeInViewport({
      ratio: 0.1,
    });

    await assistant.getByLabel(/Дозволяю передавати цей текст/).check();
    expect(backend.getAssistantRequests()).toHaveLength(0);
    await assistant.getByRole("button", { name: "Почати з питань" }).click();
    await expect.poll(() => backend.getAssistantRequests()).toHaveLength(1);
    expect(backend.getAssistantRequests()[0]).toMatchObject({
      scope: "profile",
      consent: true,
    });
  });

  test("retries with current fields, keeps the original question once, and hides stale answers", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page, false, true);
    await backend.registerRoutes();
    await loginToArtisanCabinet(page, "assistant-stale-retry@craft.ua");
    await openCabinetSection(page, "Профіль");
    await page.getByRole("button", { name: "Редагувати профіль" }).click();

    const assistant = page.locator("#artisan-ai-assistant-profile");
    const description = page.getByRole("textbox", { name: "Опис майстерні" });
    await description.fill("Початковий текст опису.");
    await assistant.getByLabel(/Дозволяю передавати цей текст/).check();
    await assistant.getByRole("button", { name: "Почати з питань" }).click();
    await expect(assistant.getByRole("alert")).toContainText(
      "AI-асистент тимчасово недоступний.",
    );

    await description.fill("Оновлений текст після помилки.");
    await assistant.getByRole("button", { name: "Спробувати ще раз" }).click();
    await expect(
      assistant.locator(
        ".artisan-assistant__conversation .artisan-assistant__message--assistant",
      ),
    ).toHaveText([
      "Асистент Я поставив кілька запитань і підготував варіант опису.",
    ]);
    expect(backend.getAssistantRequests()[1]).toMatchObject({
      scope: "profile",
      fields: { description: "Оновлений текст після помилки." },
      messages: [
        {
          role: "user",
          text: "Постав мені кілька коротких запитань, щоб створити точний опис моєї майстерні. Питай по одному.",
        },
      ],
    });

    await description.fill("Ще одна ручна редакція.");
    await expect(
      assistant.locator(
        ".artisan-assistant__conversation .artisan-assistant__message--assistant",
      ),
    ).toHaveText([
      "Асистент Я поставив кілька запитань і підготував варіант опису.",
    ]);
    await expect(
      assistant.getByRole("button", { name: "Застосувати" }),
    ).toHaveCount(0);

    const newQuestion = "Підготуй коротке формулювання для нової редакції.";
    await assistant
      .getByRole("textbox", { name: "Що потрібно підготувати?" })
      .fill(newQuestion);
    await assistant
      .getByRole("button", { name: "Запитати й отримати варіанти" })
      .click();
    await expect(assistant.getByRole("alert")).toContainText(
      "AI-асистент тимчасово недоступний.",
    );
    await expect(
      assistant.locator(
        ".artisan-assistant__conversation .artisan-assistant__message--assistant",
      ),
    ).toHaveText([
      "Асистент Я поставив кілька запитань і підготував варіант опису.",
    ]);

    await description.fill("Актуальні поля перед повтором.");
    await assistant.getByRole("button", { name: "Спробувати ще раз" }).click();
    await expect(
      assistant.locator(
        ".artisan-assistant__conversation .artisan-assistant__message--assistant",
      ),
    ).toHaveText([
      "Асистент Я поставив кілька запитань і підготував варіант опису.",
      "Асистент Я поставив кілька запитань для актуальної редакції.",
    ]);
    const failedQuestionRequest = backend.getAssistantRequests()[2];
    const retriedQuestionRequest = backend.getAssistantRequests()[3];
    expect(retriedQuestionRequest?.messages).toEqual(
      failedQuestionRequest?.messages,
    );
    expect(retriedQuestionRequest?.fields).toEqual({
      description: "Актуальні поля перед повтором.",
    });
    expect(
      (
        retriedQuestionRequest?.messages as { role: string; text: string }[]
      ).filter(({ role, text }) => role === "user" && text === newQuestion),
    ).toHaveLength(1);

    const followUp = "Додай коротке запитання про формат роботи.";
    const question = assistant.getByRole("textbox", {
      name: "Що потрібно підготувати?",
    });
    await question.fill(followUp);
    await expect(
      assistant.locator(".artisan-assistant__suggestion"),
    ).toHaveCount(1);
    await assistant
      .getByRole("button", { name: "Запитати й отримати варіанти" })
      .click();
    await expect.poll(() => backend.getAssistantRequests()).toHaveLength(5);
    expect(
      (
        backend.getAssistantRequests()[4]?.messages as {
          role: string;
          text: string;
        }[]
      ).filter(({ role, text }) => role === "user" && text === followUp),
    ).toHaveLength(1);
    await expect(
      assistant.locator(
        ".artisan-assistant__conversation .artisan-assistant__message--assistant",
      ),
    ).toHaveCount(3);

    await assistant
      .getByRole("button", { name: "Перевірити заповнені поля" })
      .click();
    await expect(assistant.locator(".artisan-assistant__reply")).toBeVisible();
    await question.fill("Нове запитання після перевірки");
    await expect(assistant.locator(".artisan-assistant__reply")).toBeVisible();
    await expect(
      assistant.locator(".artisan-assistant__suggestion"),
    ).toHaveCount(1);
    await expect(
      assistant.locator(
        ".artisan-assistant__conversation .artisan-assistant__message--assistant",
      ),
    ).toHaveCount(3);

    await assistant
      .getByRole("button", { name: "Запитати й отримати варіанти" })
      .click();
    await expect(assistant.locator(".artisan-assistant__reply")).toHaveCount(0);
    await expect(assistant.getByText("Я поставив кілька запитань")).toHaveCount(
      4,
    );

    await question.fill("Тестовий збій редагування запиту");
    await assistant
      .getByRole("button", { name: "Запитати й отримати варіанти" })
      .click();
    await expect(assistant.getByRole("alert")).toContainText(
      "AI-асистент тимчасово недоступний.",
    );
    const changedQuestion = "Новий запит після виправлення тексту";
    await question.fill(changedQuestion);
    await expect(
      assistant.getByRole("button", { name: "Спробувати ще раз" }),
    ).toHaveCount(0);
    await assistant
      .getByRole("button", { name: "Запитати й отримати варіанти" })
      .click();
    await expect.poll(() => backend.getAssistantRequests()).toHaveLength(9);
    const changedQuestionRequest = backend.getAssistantRequests()[8];
    const changedQuestionMessages = changedQuestionRequest?.messages as {
      role: string;
      text: string;
    }[];
    expect(
      changedQuestionMessages.filter(
        ({ role, text }) => role === "user" && text === changedQuestion,
      ),
    ).toHaveLength(1);
    expect(
      changedQuestionMessages.some(
        ({ role, text }) =>
          role === "user" && text === "Тестовий збій редагування запиту",
      ),
    ).toBe(false);

    await assistant.getByLabel(/Дозволяю передавати цей текст/).uncheck();
    await expect(assistant.getByText("Я поставив кілька запитань")).toHaveCount(
      0,
    );
    await expect(
      assistant.getByRole("button", { name: "Застосувати" }),
    ).toHaveCount(0);
  });

  test("keeps multiple assistant suggestions available as each is applied", async ({
    page,
  }) => {
    const backend = setupMockArtisanBackend(page, false, true);
    await backend.registerRoutes();
    await loginToArtisanCabinet(page, "assistant-multiple-tips@craft.ua");
    await page.getByRole("button", { name: "Додати позицію" }).click();

    const assistant = page.locator("#artisan-ai-assistant-listing");
    await page.getByLabel("Назва виробу").fill("Multi suggestion test");
    await page.getByLabel("Опис виробу").fill("Початковий тестовий опис.");
    await assistant.getByLabel(/Дозволяю передавати вміст картки/).check();
    await assistant
      .getByRole("button", { name: "Перевірити заповнені поля" })
      .click();

    const suggestions = assistant.locator(".artisan-assistant__suggestion");
    await expect(suggestions).toHaveCount(2);
    await suggestions
      .nth(0)
      .getByRole("button", { name: "Застосувати" })
      .click();
    await expect(page.getByLabel("Назва виробу")).toHaveValue(
      "Назва після перевірки",
    );
    await expect(suggestions).toHaveCount(2);
    await suggestions
      .nth(1)
      .getByRole("button", { name: "Застосувати" })
      .click();
    await expect(page.getByLabel("Опис виробу")).toHaveValue(
      "Опис після перевірки.",
    );
    await expect(suggestions.nth(0).getByRole("button")).toHaveText(
      "Застосовано",
    );
    await expect(suggestions.nth(1).getByRole("button")).toHaveText(
      "Застосовано",
    );
  });

  test("keeps the listing assistant visible without opening the mobile keyboard", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const backend = setupMockArtisanBackend(page, false, true);
    await backend.registerRoutes();

    await loginToArtisanCabinet(page, "listing-ai-mobile@craft.ua");
    await page.getByRole("button", { name: "Додати позицію" }).click();

    const editorHeading = page.locator("#artisan-listing-editor-title");
    await expect(editorHeading).toBeFocused();
    await expect(editorHeading).toBeInViewport({ ratio: 0.5 });
    await expectBelowStickyHeader(page, "#artisan-listing-editor-title");
    const assistantJump = page.locator(".artisan-cabinet__assistant-jump");
    await expect(assistantJump).toBeVisible();
    await assistantJump.click();
    const assistant = page.locator("#artisan-ai-assistant-listing");
    await expect(
      assistant.locator(".artisan-assistant__privacy-summary"),
    ).toBeInViewport({ ratio: 0.1 });
    await expectBelowStickyHeader(page, "#artisan-ai-assistant-listing");
    await expect(page.locator("#artisan-listing-title")).not.toBeFocused();
    await page.getByLabel("Назва виробу").fill("Мобільний тестовий виріб");
    expect(backend.getAssistantRequests()).toHaveLength(0);
    await expect(
      assistant.getByLabel(/Дозволяю передавати вміст картки/),
    ).not.toBeChecked();
    await expectNoHorizontalOverflow(page);
  });

  test("preserves title field focus when opening the listing editor on desktop", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const backend = setupMockArtisanBackend(page, false, true);
    await backend.registerRoutes();

    await loginToArtisanCabinet(page, "listing-ai-desktop@craft.ua");
    await page.getByRole("button", { name: "Додати позицію" }).click();

    await expect(page.locator("#artisan-listing-title")).toBeFocused();
    await expect(
      page.locator(".artisan-assistant__privacy-summary"),
    ).toBeVisible();
    expect(backend.getAssistantRequests()).toHaveLength(0);
  });

  test("focuses the mobile editor heading when the assistant is disabled", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const backend = setupMockArtisanBackend(page);
    await backend.registerRoutes();

    await loginToArtisanCabinet(page, "listing-no-ai-mobile@craft.ua");
    await page.getByRole("button", { name: "Додати позицію" }).click();

    await expect(page.locator("#artisan-listing-editor-title")).toBeFocused();
    await expect(page.locator("#artisan-listing-title")).not.toBeFocused();
    await expect(page.locator(".artisan-cabinet__assistant-jump")).toHaveCount(
      0,
    );
    expect(backend.getAssistantRequests()).toHaveLength(0);
  });

  test("does not overflow a 320px mobile viewport", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    const backend = setupMockArtisanBackend(page, false, true);
    await backend.registerRoutes();

    await loginToArtisanCabinet(page, "listing-ai-narrow-mobile@craft.ua");
    await page.getByRole("button", { name: "Додати позицію" }).click();
    await expect(page.locator("#artisan-listing-editor-title")).toBeVisible();

    await expectNoHorizontalOverflow(page);
  });
});
