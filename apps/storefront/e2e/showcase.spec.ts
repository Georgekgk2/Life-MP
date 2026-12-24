import { expect, test } from "@playwright/test";

const DEMO_URL = "http://127.0.0.1:3100";

test.use({ baseURL: "http://127.0.0.1:3101" });

test.describe("public showcase", () => {
  test("searches real listings and preserves a root/category query on return", async ({
    page,
  }) => {
    await page.goto("/catalog");
    await page.getByLabel("Пошук у каталозі").fill("чашка");
    await page.getByRole("button", { name: "Знайти" }).click();
    await expect(page).toHaveURL(
      /\/catalog\?q=%D1%87%D0%B0%D1%88%D0%BA%D0%B0$/,
    );
    await expect(
      page.getByRole("heading", { name: "Глиняна чашка" }),
    ).toBeVisible();
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(1);

    await page.getByRole("link", { name: "Глиняна чашка" }).click();
    await expect(page).toHaveURL(/\?from=%2Fcatalog%3Fq%3D/);
    await page.getByRole("link", { name: "До результатів пошуку" }).click();
    await expect(page).toHaveURL(
      /\/catalog\?q=%D1%87%D0%B0%D1%88%D0%BA%D0%B0$/,
    );

    await page
      .getByRole("link", {
        name: "Кераміка та посуд (1)",
      })
      .click();
    await expect(page).toHaveURL(/\/catalog\/keramika-i-posud\?q=/);
    await page.getByRole("link", { name: "Глиняна чашка" }).click();
    await page.getByRole("link", { name: "До результатів пошуку" }).click();
    await expect(page).toHaveURL(/\/catalog\/keramika-i-posud\?q=/);

    await page.getByLabel("Пошук у каталозі").fill("немає-такої-позиції");
    await page.getByRole("button", { name: "Знайти" }).click();
    await expect(
      page.getByRole("heading", { name: "За цим запитом позицій не знайдено" }),
    ).toBeVisible();
    await expect(page.locator("[data-demo-products]")).toHaveCount(0);
  });

  test("long card texts stay inside the card", async ({ page }) => {
    for (const path of ["/", "/catalog"]) {
      await page.goto(path);
      const card = page.locator(".showcase-grid .product-card").first();
      await expect(card).toBeVisible();
      const overflow = await card.evaluate((element) => {
        const long = "Майстерня тілесних і енергетичних практик для всіх ";
        const texts = element.querySelectorAll(
          ".card__eyebrow, .card__title-link, .card-maker-row .text-link, .card__price, .card__description",
        );
        texts.forEach((node) => {
          node.textContent = long.repeat(4);
        });
        const right = element.getBoundingClientRect().right;
        return [...texts]
          .filter((node) => node.getBoundingClientRect().right > right)
          .map((node) => node.className);
      });
      expect(overflow).toEqual([]);
    }
  });

  test("card texts are never cut through a line or at the start", async ({
    page,
  }) => {
    for (const path of ["/", "/catalog", "/people"]) {
      await page.goto(path);
      const card = page
        .locator(".showcase-grid .card:not([data-demo-product])")
        .first();
      await expect(card).toBeVisible();
      const cut = await card.evaluate((element) => {
        const long = "Майстерня тілесних і енергетичних практик для всіх";
        const problems: string[] = [];
        const nodes = element.querySelectorAll<HTMLElement>(
          ".card__eyebrow, .card__title-link, .card-maker-row .text-link",
        );
        for (const node of nodes) {
          // Keep the real markup: replace only the text inside it.
          const target = node.querySelector<HTMLElement>("span") ?? node;
          target.textContent = long;
          const text = target.firstChild;
          if (!text) continue;
          const range = document.createRange();
          range.selectNodeContents(text);
          const lines = [...range.getClientRects()];
          const box = target.getBoundingClientRect();
          // The text may be clipped by the link around it, not by the span.
          let clipBottom = Number.POSITIVE_INFINITY;
          for (
            let clip: HTMLElement | null = target;
            clip && clip !== element;
            clip = clip.parentElement
          ) {
            if (getComputedStyle(clip).overflowY !== "visible")
              clipBottom = Math.min(
                clipBottom,
                clip.getBoundingClientRect().bottom,
              );
          }
          const lineHeight = Number.parseFloat(
            getComputedStyle(target).lineHeight,
          );
          const first = lines[0];
          if (first && first.left < box.left - 1)
            problems.push(`${node.className}: start is cut`);
          if (target.scrollWidth > target.clientWidth + 1)
            problems.push(`${node.className}: line is cut`);
          for (const line of lines) {
            const middle = line.top + line.height / 2;
            const top = middle - lineHeight / 2;
            const bottom = middle + lineHeight / 2;
            if (top < clipBottom - 2 && bottom > clipBottom + 2)
              problems.push(`${node.className}: half of a line is visible`);
          }
        }
        return problems;
      });
      expect(cut, path).toEqual([]);
    }
  });

  test("a card shows the whole price with its unit", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/catalog");
    const prices = page.locator(".showcase-grid .card__price");
    await expect(prices.first()).toBeVisible();
    await page.locator("[data-demo-disclosure] summary").click();
    // Demo services carry the longest prices, for example «за 1 людину».
    await expect(prices.filter({ hasText: "/ за" }).first()).toBeVisible();
    const cut = await prices.evaluateAll((nodes) =>
      nodes
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => node.textContent),
    );
    expect(cut).toEqual([]);
  });

  test("shows real listings first and keeps labeled demo examples", async ({
    page,
  }) => {
    await page.goto("/catalog");
    await expect(
      page.getByRole("heading", { name: "Вироби та послуги майстрів" }),
    ).toBeVisible();
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(2);
    await expect(page.getByText("від 350")).toBeVisible();
    await expect(
      page.getByText(/не можна замовити через кошик.*це не створює замовлення/),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Кошик/ })).toHaveCount(0);
    // Only categories with real listings get a chip.
    await expect(
      page.getByRole("navigation", { name: "Категорії" }).getByRole("link"),
    ).toHaveText(["Усі (2)", "Тілесні практики (1)", "Кераміка та посуд (1)"]);

    const disclosure = page.locator("[data-demo-disclosure]");
    await expect(disclosure).toBeVisible();
    await expect(disclosure).not.toHaveAttribute("open", "");
    await expect(page.getByRole("button", { name: /Кошик/ })).toHaveCount(0);
    await disclosure.locator("summary").click();
    const demo = page.locator("[data-demo-products]");
    await expect(
      demo.getByRole("heading", { name: "Демо-оголошення" }),
    ).toBeVisible();
    await expect(demo.locator("[data-demo-product]").first()).toBeVisible();
    await expect(
      demo.getByText(/приклади для перегляду структури вітрини/),
    ).toBeVisible();
    await expect(demo.getByText("Футболка «Світло»")).toBeVisible();
    // Every demo card is badged and offers no save/order affordance.
    await expect(demo.locator("[data-demo-product] button")).toHaveCount(0);
    await expect(demo.getByText("Демо-оголошення").first()).toBeVisible();

    await page
      .getByRole("link", {
        name: "Кераміка та посуд (1)",
      })
      .click();
    await expect(page).toHaveURL(/keramika-i-posud$/);
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(1);
    // Category examples are available only after the separate disclosure opens.
    const categoryDisclosure = page.locator("[data-demo-disclosure]");
    await expect(categoryDisclosure).not.toHaveAttribute("open", "");
    await categoryDisclosure.locator("summary").click();
    const categoryDemo = page.locator("[data-demo-products]");
    await expect(
      categoryDemo.getByRole("heading", {
        name: "Приклади у цій категорії",
      }),
    ).toBeVisible();
    await expect(categoryDemo.locator("[data-demo-product]")).toHaveCount(4);
    await expect(
      categoryDemo.locator("[data-demo-product] button"),
    ).toHaveCount(0);
    await expect(categoryDemo.getByText("Ваза «Глина»")).toBeVisible();
    await expect(categoryDemo.getByText("Футболка «Світло»")).toHaveCount(0);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  });

  test("filters listing types and matches multiword inflected searches", async ({
    page,
  }) => {
    await page.goto("/catalog");
    await page.getByLabel("Пошук у каталозі").fill("глиняною чашкою");
    await page.getByRole("button", { name: "Знайти" }).click();
    await expect(
      page.getByRole("heading", { name: "Глиняна чашка" }),
    ).toBeVisible();
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(1);

    await page.getByRole("link", { name: "Послуги", exact: true }).click();
    await expect(page).toHaveURL(/type=service/);
    await expect(
      page.getByRole("heading", { name: "За цим запитом позицій не знайдено" }),
    ).toBeVisible();
    await page.getByLabel("Пошук у каталозі").fill("");
    await page.getByRole("button", { name: "Знайти" }).click();
    await expect(
      page.getByRole("heading", { name: "Масаж спини" }),
    ).toBeVisible();
    await expect(
      page.locator("main article:not([data-demo-product])"),
    ).toHaveCount(1);

    // Demo examples respect the active type filter (?type=service) and stay
    // behind the separate disclosure.
    const disclosure = page.locator("[data-demo-disclosure]");
    await disclosure.locator("summary").click();
    const demo = page.locator("[data-demo-products]");
    await expect(demo).toBeVisible();
    await expect(demo.locator("[data-demo-product]")).toHaveCount(24);
    await expect(demo.getByText("Послуга").first()).toBeVisible();
    await expect(demo.getByText("Футболка «Світло»")).toHaveCount(0);
    await expect(demo.locator("[data-demo-product] button")).toHaveCount(0);
  });

  test("saves real approved listings in the local saved list", async ({
    page,
  }) => {
    await page.goto("/catalog");
    const saveButton = page.getByRole("button", {
      name: "Зберегти позицію: Глиняна чашка",
    });
    // Redesign slice 1: card save is a 44px icon-only heart overlay (sm);
    // the labelled md variant remains on the detail page.
    await expect(saveButton).toHaveClass(/save-button--sm/);
    await expect(saveButton).toHaveClass(/card-save-overlay/);
    await saveButton.click();
    await page.getByRole("link", { name: "Збережене: 1" }).click();
    await expect(
      page.getByRole("heading", { name: "Глиняна чашка" }),
    ).toBeVisible();
    await expect(page.getByText("Майстер ЛАЙФ")).toBeVisible();
    await expect(page.getByText("350 ₴")).toBeVisible();
  });

  test("home shows a labeled demo examples section below real listings", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByText("Демонстраційний режим")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Нове від майстрів" }),
    ).toBeVisible();
    const demo = page.locator("[data-demo-products]");
    await expect(
      demo.getByRole("heading", { name: "Приклади оголошень" }),
    ).toBeVisible();
    await expect(demo.locator("details")).toHaveCount(0);
    await expect(demo.locator("[data-demo-product]")).toHaveCount(12);
    await expect(demo.locator("[data-demo-product]").first()).toBeVisible();
    await expect(
      demo.getByText(/приклади для перегляду структури вітрини/),
    ).toBeVisible();
    await expect(demo.locator("[data-demo-product] button")).toHaveCount(0);
    await expect(page.locator("[data-demo-people]")).toHaveCount(0);
  });

  test("demo people are expanded and visible below real masters", async ({
    page,
  }) => {
    await page.goto("/people");
    const demo = page.locator("[data-demo-people]");
    await expect(demo).toBeVisible();
    await expect(demo.locator("details")).toHaveCount(0);
    await expect(
      demo.getByRole("heading", { name: "Демо-майстри" }),
    ).toBeVisible();
    await expect(demo.locator(".person-card")).toHaveCount(10);
    await expect(demo.locator(".person-card").first()).toBeVisible();
    await expect(
      demo.getByText(/приклади для перегляду структури вітрини/),
    ).toBeVisible();
  });

  test("showcase branding matches in navigation, footer, and artisan page", async ({
    page,
  }) => {
    await page.goto("/");
    const headerBrand = page.locator("header .site-brand");
    const footerBrand = page.locator("footer .site-brand");

    await expect(headerBrand.locator("span:nth-child(2)")).toHaveText("ЛАЙФ");
    await expect(headerBrand).toHaveAttribute(
      "aria-label",
      "ЛАЙФ — на головну",
    );
    await expect(footerBrand.locator("span:nth-child(2)")).toHaveText("ЛАЙФ");
    await expect(footerBrand).toHaveAttribute(
      "aria-label",
      "ЛАЙФ — на головну",
    );

    const cabinetLink = page.locator(
      'a.site-header__profile-link[href="/account"]',
    );
    await expect(cabinetLink.first()).toHaveAttribute("href", "/account");
    // Header actions collapse behind the menu button on narrow viewports.
    if ((page.viewportSize()?.width ?? 1280) > 768) {
      await expect(cabinetLink.first()).toBeVisible();
    }

    await page.goto("/join-as-artisan");
    await expect(
      page.getByRole("heading", { name: "Стати частиною спільноти ЛАЙФ" }),
    ).toBeVisible();
    await expect(page).toHaveTitle("Стати майстром | ЛАЙФ");
  });

  test("massage listings show no buyer disclaimer", async ({ page }) => {
    await page.goto("/catalog/tilesni-praktyky/lst_massage");
    await expect(page.getByText(/консультацію лікаря/)).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Зателефонувати 112" }),
    ).toHaveCount(0);
  });

  test("mobile offer starts with the photo and price and pins one inquiry link", async ({
    page,
  }) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/catalog/keramika-i-posud/lst_cup");

      const top = async (selector: string) =>
        (await page.locator(`[data-listing-detail] ${selector}`).boundingBox())!
          .y;
      const order = [
        await top(".showcase-gallery__active"),
        await top("h1"),
        await top("header .showcase-price"),
        await top("header .card-maker-row"),
      ];
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(order[2]).toBeLessThan(700);

      const jump = page.getByRole("link", { name: "Написати майстру" });
      await expect(jump).toHaveCount(1);
      await expect(jump).toBeInViewport({ ratio: 1 });
      const link = (await jump.boundingBox())!;
      expect(link.y + link.height).toBeGreaterThan(780);
      // The assistant is off in this environment; a stand-in with the same
      // class shows where its button would be.
      const help = await page.evaluate(() => {
        const button = document.createElement("button");
        button.className = "chatbot-fab";
        document.body.append(button);
        const { y, height } = button.getBoundingClientRect();
        button.remove();
        return { y, height };
      });
      expect(help.y + help.height).toBeLessThanOrEqual(link.y);

      // The longest real price form must fit the space reserved for the bar.
      const barHeight = await page
        .locator("[data-inquiry-bar]")
        .evaluate((bar) => {
          const price = bar.querySelector("span")!;
          const before = price.textContent;
          price.textContent = "від 12 500 ₴ / за 1 людину";
          const { height } = bar.getBoundingClientRect();
          price.textContent = before;
          return height;
        });
      expect(barHeight).toBeLessThanOrEqual(80);

      await jump.click();
      await expect(page.locator("#showcase-inquiry")).toBeFocused();
      await expect(
        page.getByRole("heading", { name: "Запит майстру" }),
      ).toBeInViewport();
      await expect(jump).toBeHidden();

      // A jump over the form to the page end must not bring the bar back.
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(jump).toBeVisible();
      await page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight),
      );
      await expect(jump).toBeHidden();
    }
  });

  test("sorts listings and keeps the order when returning from one", async ({
    page,
  }) => {
    await page.goto("/catalog");
    const titles = page.locator(
      "main article:not([data-demo-product]) .card__title",
    );
    const sort = page.getByLabel("Сортування");
    await expect(titles).toHaveText(["Глиняна чашка", "Масаж спини"]);
    // No rating option while nothing is rated.
    await expect(sort.locator("option")).toHaveCount(3);

    await sort.selectOption("expensive");
    await expect(page).toHaveURL(/\/catalog\?sort=expensive$/);
    await expect(titles).toHaveText(["Масаж спини", "Глиняна чашка"]);
    await page.getByRole("link", { name: "Масаж спини" }).click();
    await page.getByRole("link", { name: /^← / }).click();
    await expect(page).toHaveURL(/\/catalog\?sort=expensive$/);
    await expect(sort).toHaveValue("expensive");
    await page.goBack();
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(/\/catalog$/);
    await expect(sort).toHaveValue("new");
  });

  test("a repeated search parameter does not break the catalog", async ({
    page,
  }) => {
    const response = await page.goto("/catalog?q=чашка&q=масаж");
    expect(response?.status()).toBe(200);
    await expect(page.locator(".showcase-result-count")).toHaveText(
      "Знайдено: 1",
    );
  });

  test("cards load a reduced photo copy, not the original", async ({
    page,
  }) => {
    await page.goto("/catalog");
    const photo = page.locator(".product-card .card__image").first();
    await expect
      .poll(() =>
        photo.evaluate((image: HTMLImageElement) =>
          image.complete && image.naturalWidth > 0 ? image.currentSrc : "",
        ),
      )
      .toMatch(/med_1\?w=(480|640)$/);
  });

  test("artisan application has a first-screen jump that focuses its heading", async ({
    page,
  }) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/join-as-artisan");
      const jump = page.getByRole("link", { name: "Подати заявку" });
      await expect(jump).toBeVisible();
      expect((await jump.boundingBox())?.y).toBeLessThan(844);
      await jump.click();
      await expect(page).toHaveURL(/#artisan-application$/);
      await expect(page.locator("#artisan-application")).toBeFocused();
      await expect(
        page.getByRole("heading", { name: "Заявка майстра" }),
      ).toBeVisible();
    }
  });

  test("desktop listing keeps the original two-column title and inquiry jump", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Глиняна чашка",
    );
    await expect(
      page.getByRole("link", { name: "Написати майстру" }),
    ).toBeVisible();
  });

  test("demo listing offers an accessible return to its catalog", async ({
    page,
  }) => {
    await page.goto("/catalog/odiah/futbolka-svitlo");
    const back = page.getByRole("link", { name: "Повернутися до каталогу" });
    await expect(back).toBeVisible();
    const box = await back.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await back.click();
    await expect(page).toHaveURL("/catalog/odiah");
  });

  test("checkout explains that requests do not create orders in beta", async ({
    page,
  }) => {
    await page.goto("/checkout");
    await expect(
      page.getByRole("heading", {
        name: "Оформлення недоступне в бета-режимі",
      }),
    ).toBeVisible();
    await expect(
      page.getByText(/виробу чи послуги.*не створює замовлення/),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "До каталогу" }),
    ).toHaveAttribute("href", "/catalog");
  });

  test("saved and not-found pages have specific Ukrainian titles", async ({
    page,
  }) => {
    await page.goto("/saved");
    await expect(page).toHaveTitle("Збережене | ЛАЙФ");
    await page.goto("/nonexistent-xyz");
    await expect(page).toHaveTitle("Сторінку не знайдено | ЛАЙФ");
  });

  test("sitemap lists only canonical real showcase URLs", async ({
    request,
  }) => {
    const response = await request.get("/sitemap.xml");
    expect(response.status()).toBe(200);
    const xml = await response.text();
    expect(xml).toContain(
      "https://life-mp.pp.ua/catalog/keramika-i-posud/lst_cup",
    );
    expect(xml).not.toContain("futbolka-svitlo");
    expect(xml).not.toContain("chashka-ranok");
  });

  test("visible marketplace targets meet minimum size or spacing", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/catalog");
    const violations = await page
      .locator("a:visible, button:visible")
      .evaluateAll((elements) => {
        const rects = elements.map((element) =>
          element.getBoundingClientRect(),
        );
        return rects.flatMap((rect, index) => {
          if (rect.width >= 24 && rect.height >= 24) return [];
          const separated = rects.every((other, otherIndex) => {
            if (index === otherIndex) return true;
            const dx = Math.abs(
              rect.left + rect.width / 2 - other.left - other.width / 2,
            );
            const dy = Math.abs(
              rect.top + rect.height / 2 - other.top - other.height / 2,
            );
            return dx >= 24 || dy >= 24;
          });
          return separated
            ? []
            : [`${index}:${Math.round(rect.width)}x${Math.round(rect.height)}`];
        });
      });
    expect(violations).toEqual([]);
  });

  test("real artisan pages still show the same listings and contacts", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("region", { name: "Майстри", exact: true })
      .getByRole("link", { name: "Майстерня Глина" })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Майстерня Глина" }),
    ).toBeVisible();
    await expect(page.locator("main article")).toHaveCount(1);
    const contacts = page.getByRole("region", { name: "Контакти майстра" });
    await expect(contacts.getByRole("link").first()).toHaveAttribute(
      "href",
      "https://t.me/potter_ua",
    );
    expect(
      await contacts.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
  });

  test("listing page shows photos, variants and sends an inquiry", async ({
    page,
  }) => {
    const inquiries: Array<Record<string, unknown>> = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        request.url().includes("/showcase/api/listings/lst_cup/inquiry")
      ) {
        inquiries.push(request.postDataJSON());
      }
    });
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    const contacts = page.getByRole("region", { name: "Контакти майстра" });
    await expect(contacts.getByRole("link").first()).toHaveAttribute(
      "href",
      "https://t.me/potter_ua",
    );
    await expect(contacts.getByRole("link").last()).toHaveAttribute(
      "href",
      "tel:+380501234567",
    );
    await expect(page.getByText("400 мл")).toBeVisible();
    const photo = page.getByRole("img", { name: "Глиняна чашка, фото 1" });
    await expect(photo).toHaveJSProperty("complete", true);
    await expect(photo).not.toHaveJSProperty("naturalWidth", 0);

    const send = page.getByRole("button", { name: "Надіслати запит" });
    await page.getByRole("radio").first().check();
    await page.getByLabel("Ваше ім’я").fill("Ліміт");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("buyer@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Чи є дві чашки?");
    await send.click();
    // The consent box is required, so nothing has been sent yet.
    await expect(send).toBeEnabled();

    await page.getByRole("checkbox").check();
    await send.click();
    await expect(page.getByText("Забагато запитів")).toBeVisible();

    await page.getByLabel("Ваше ім’я").fill("Оксана");
    await send.click();
    await expect(
      page.getByText("Запит прийнято", { exact: true }),
    ).toBeVisible();
    expect(inquiries.at(-1)).toHaveProperty("email", "buyer@example.ua");
    expect(inquiries.at(-1)).not.toHaveProperty("reply_contact");
  });

  test("preserves an alternate reply contact through a quote conflict on mobile", async ({
    page,
  }) => {
    const payloads: Array<Record<string, unknown>> = [];
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(
      "**/showcase/api/listings/lst_cup/inquiry",
      async (route) => {
        payloads.push(route.request().postDataJSON());
        await route.fulfill({
          status: payloads.length === 1 ? 409 : 202,
          contentType: "application/json",
          body: JSON.stringify(
            payloads.length === 1
              ? {
                  type: "quote_changed",
                  current_quote: {
                    variant_index: 1,
                    label: "400 мл",
                    price_uah: 500,
                  },
                }
              : { ok: true },
          ),
        });
      },
    );

    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await page.getByRole("radio").nth(1).check();
    await page.getByLabel("Ваше ім’я").fill("Оксана");
    const contactGroup = page.getByRole("group", {
      name: "Як майстру зв’язатися з вами?",
    });
    await contactGroup.getByRole("radio", { name: "Телефон" }).check();
    const phone = page.getByLabel("Номер телефону для відповіді");
    await phone.fill("(050) 123 45 67");
    await contactGroup.getByRole("radio", { name: "Telegram" }).check();
    const telegram = page.getByLabel("Telegram для відповіді");
    await telegram.fill("@oksana_example");
    await contactGroup.getByRole("radio", { name: "Телефон" }).check();
    await expect(phone).toHaveValue("(050) 123 45 67");
    await expect(phone).toHaveAttribute("inputmode", "tel");
    await expect(
      page.getByRole("checkbox", {
        name: /майстру та команді ЛАЙФ електронною поштою/,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Вкажіть міжнародний номер із +кодом країни або український номер у форматі 0…",
      ),
    ).toBeVisible();
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Підкажіть, будь ласка, коли буде доступна чашка?");
    await page.getByRole("checkbox").check();

    const form = page.locator("form.showcase-inquiry");
    expect(
      await form.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    const send = page.getByRole("button", { name: "Надіслати запит" });
    await send.click();
    await expect(page.getByText("Варіант або ціна змінилися")).toBeVisible();
    await expect(phone).toHaveValue("(050) 123 45 67");
    await expect(
      contactGroup.getByRole("radio", { name: "Телефон" }),
    ).toBeChecked();
    expect(payloads[0]).toMatchObject({
      reply_contact: { channel: "phone", value: "+380501234567" },
      quote: { variant_index: 1, label: "400 мл", price_uah: 450 },
    });
    expect(payloads[0]).not.toHaveProperty("email");

    await page
      .getByRole("button", { name: "Підтвердити новий варіант і ціну" })
      .click();
    await send.click();
    await expect(
      page.getByText("Запит прийнято", { exact: true }),
    ).toBeVisible();
    expect(payloads[1]).toMatchObject({
      reply_contact: { channel: "phone", value: "+380501234567" },
      quote: { variant_index: 1, label: "400 мл", price_uah: 500 },
    });
    expect(payloads[1]).not.toHaveProperty("email");
    await expect(
      page.getByText("Спосіб зв’язку для відповіді — Телефон."),
    ).toBeVisible();
  });

  test("shows channel-specific validation and retains values when switching back to email", async ({
    page,
  }) => {
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    const contactGroup = page.getByRole("group", {
      name: "Як майстру зв’язатися з вами?",
    });
    await contactGroup.getByRole("radio", { name: "Телефон" }).check();
    const phone = page.getByLabel("Номер телефону для відповіді");
    await phone.fill("123");
    await page.getByLabel("Ваше ім’я").fill("Оксана");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Хочу дізнатися більше про цю чашку.");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Надіслати запит" }).click();
    await expect(
      page.getByText(
        "Введіть міжнародний номер із +кодом країни або український номер у форматі 0…",
      ),
    ).toBeVisible();
    await expect(phone).toHaveAttribute("aria-invalid", "true");

    await contactGroup.getByRole("radio", { name: "Електронна пошта" }).check();
    const email = page.getByLabel("Електронна пошта для відповіді");
    await email.fill("oksana@example.ua");
    await contactGroup.getByRole("radio", { name: "Телефон" }).check();
    await expect(phone).toHaveValue("123");
    await contactGroup.getByRole("radio", { name: "Електронна пошта" }).check();
    await expect(email).toHaveValue("oksana@example.ua");
  });

  test("requires confirmation for a changed quote and preserves the inquiry on retry", async ({
    page,
  }) => {
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await page.getByRole("radio").nth(1).check();
    await page.getByLabel("Ваше ім’я").fill("Зміна");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("buyer@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Чи є чашка потрібного розміру?");
    await page.getByRole("checkbox").check();
    const send = page.getByRole("button", { name: "Надіслати запит" });
    await send.click();

    await expect(
      page.getByText("Варіант або ціна змінилися", { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Ваше ім’я")).toHaveValue("Зміна");
    await expect(
      page.getByRole("textbox", { name: "Повідомлення майстру" }),
    ).toHaveValue("Чи є чашка потрібного розміру?");
    await expect(page.getByText(/Тепер доступно: 400 мл/)).toBeVisible();
    await expect(page.getByText(/Актуальна ціна: 500/)).toBeVisible();
    await expect(send).toBeDisabled();

    await page
      .getByRole("button", { name: "Підтвердити новий варіант і ціну" })
      .click();
    await expect(page.getByText(/У запиті буде зафіксовано 500/)).toBeVisible();
    await send.click();
    await expect(page.getByText("Не вдалося надіслати запит")).toBeVisible();
    await expect(page.getByLabel("Ваше ім’я")).toHaveValue("Зміна");
    await expect(
      page.getByRole("textbox", { name: "Повідомлення майстру" }),
    ).toHaveValue("Чи є чашка потрібного розміру?");
    await expect(page.getByText(/У запиті буде зафіксовано 500/)).toBeVisible();

    await page.getByLabel("Ваше ім’я").fill("Ліміт");
    await send.click();
    await expect(page.getByText("Забагато запитів")).toBeVisible();
    await expect(page.getByText(/У запиті буде зафіксовано 500/)).toBeVisible();
    await expect(page.getByRole("radio").nth(1)).toBeChecked();
  });

  test("recovers when refreshing an unavailable variant returns the same catalog", async ({
    page,
  }) => {
    let submissions = 0;
    await page.route(
      "**/showcase/api/listings/lst_cup/inquiry",
      async (route) => {
        submissions += 1;
        await route.fulfill({
          status: submissions === 1 ? 409 : 201,
          contentType: "application/json",
          body: JSON.stringify(
            submissions === 1 ? { current_quote: null } : { ok: true },
          ),
        });
      },
    );

    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await page.getByLabel("Ваше ім’я").fill("Збережена заявка");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("buyer@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Залиште моє повідомлення після оновлення каталогу.");
    await page.getByRole("checkbox").check();
    const send = page.getByRole("button", { name: "Надіслати запит" });
    await send.click();
    await page
      .getByRole("button", { name: "Оновити список варіантів" })
      .click();

    await expect(
      page.getByText(/Не вдалося оновити список варіантів/),
    ).toBeVisible();
    await expect(page.getByLabel("Ваше ім’я")).toHaveValue("Збережена заявка");
    await expect(
      page.getByRole("textbox", { name: "Повідомлення майстру" }),
    ).toHaveValue("Залиште моє повідомлення після оновлення каталогу.");
    await expect(page.getByRole("radio").first()).not.toBeChecked();

    await page.getByRole("radio").first().check();
    await send.click();
    await expect(
      page.getByText("Запит прийнято", { exact: true }),
    ).toBeVisible();
  });

  test("maps a reordered variant by label and preserves the confirmed quote", async ({
    page,
  }) => {
    await page.goto("/catalog/keramika-i-posud/lst_cup");
    await page.getByRole("radio").first().check();
    await page.getByLabel("Ваше ім’я").fill("Перестановка");
    await page
      .getByLabel("Електронна пошта для відповіді")
      .fill("buyer@example.ua");
    await page
      .getByRole("textbox", { name: "Повідомлення майстру" })
      .fill("Чи є чашка потрібного розміру?");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Надіслати запит" }).click();

    await expect(page.getByText(/Тепер доступно: 250 мл/)).toBeVisible();
    await expect(page.getByText(/Актуальна ціна: 500/)).toBeVisible();
    await page
      .getByRole("button", { name: "Підтвердити новий варіант і ціну" })
      .click();
    await expect(page.getByRole("radio").first()).toBeChecked();
    await page.getByRole("button", { name: "Надіслати запит" }).click();
    await expect(page.getByText("Не вдалося надіслати запит")).toBeVisible();
    await expect(page.getByRole("radio").first()).toBeChecked();
    await expect(page.getByText(/У запиті буде зафіксовано 500/)).toBeVisible();
  });

  test("wellness listing shows its duration", async ({ page }) => {
    await page.goto("/catalog/tilesni-praktyky/lst_massage");
    await expect(page.getByText("60 хвилин")).toBeVisible();
  });

  test("demo listing is labeled and cannot be ordered", async ({ page }) => {
    await page.goto("/catalog/odiah/futbolka-svitlo");
    await expect(
      page.getByRole("heading", { level: 1, name: "Футболка «Світло»" }),
    ).toBeVisible();
    await expect(
      page.getByText("Демо · приклад", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(/приклади для перегляду структури вітрини/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Надіслати запит" }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Кошик/ })).toHaveCount(0);
  });

  test("demo service listing is labeled with type, format, and duration", async ({
    page,
  }) => {
    await page.goto("/catalog/keramika-i-posud/goncharstvo-chashka");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Гончарство для початківців: перша чашка",
      }),
    ).toBeVisible();
    await expect(page.getByText("Послуга", { exact: true })).toBeVisible();
    await expect(page.getByText("Офлайн у майстерні")).toBeVisible();
    await expect(page.getByText("2 години")).toBeVisible();
    await expect(
      page.getByText("Демо · приклад", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Надіслати запит" }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Кошик/ })).toHaveCount(0);
    await expect(
      page.locator("button.save-button--md", { hasText: "Зберегти" }),
    ).toHaveCount(0);
  });

  test("demo people fall back to informational profiles", async ({ page }) => {
    const response = await page.goto("/people/olena");
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: "Олена" }),
    ).toBeVisible();
  });

  test("unknown pages and cross-site inquiries are rejected", async ({
    page,
    request,
  }) => {
    for (const path of [
      "/catalog/nope",
      "/catalog/keramika-i-posud/lst_massage",
    ]) {
      expect((await page.goto(path))?.status(), path).toBe(404);
    }
    const crossSite = await request.post(
      "/showcase/api/listings/lst_cup/inquiry",
      { headers: { "Sec-Fetch-Site": "cross-site" }, data: {} },
    );
    expect(crossSite.status()).toBe(403);
  });

  test("is closed while the flag is off", async ({ request }) => {
    const inquiry = await request.post(
      `${DEMO_URL}/showcase/api/listings/lst_cup/inquiry`,
      { data: {} },
    );
    expect(inquiry.status()).toBe(404);
    const media = await request.get(
      `${DEMO_URL}/showcase/api/listings/lst_cup/media/med_1`,
    );
    expect(media.status()).toBe(404);
  });

  test("footer columns do not overlap at tablet widths", async ({ page }) => {
    await page.goto("/");
    const brandLocator = page.locator(".site-footer__brand");
    const navigationLocator = page.locator(".site-footer__navigation");

    for (const width of [824, 1024, 1100]) {
      await page.setViewportSize({ width, height: 900 });
      const bounds = await Promise.all([
        brandLocator.boundingBox(),
        navigationLocator.boundingBox(),
      ]);

      const [brandBounds, navigationBounds] = bounds;
      if (brandBounds === null || navigationBounds === null) {
        throw new Error(`Footer elements are not visible at ${width}px.`);
      }

      expect(brandBounds.width).toBeGreaterThan(96);
      const separatedHorizontally =
        brandBounds.x + brandBounds.width <= navigationBounds.x;
      const separatedVertically =
        brandBounds.y + brandBounds.height <= navigationBounds.y;

      expect(separatedHorizontally || separatedVertically).toBe(true);
    }
  });
});
