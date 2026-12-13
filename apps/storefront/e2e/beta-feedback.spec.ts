import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://127.0.0.1:3101" });

test("beta feedback can be copied manually without a network submission", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as Window & { __betaCopied?: string }).__betaCopied = text;
        },
      },
    });
  });
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") requests.push(request.method());
  });
  await page.goto("/");

  const panel = page.getByText("Залишити відгук про бета-версію");
  const feedbackSection = page.locator("details").filter({ has: panel });
  const feedbackStatus = feedbackSection.getByRole("status");
  await expect(panel).toBeVisible();
  await expect(page.getByLabel("Ваш відгук")).toBeHidden();
  await panel.click();
  await expect(page.getByLabel("Ваш відгук")).toBeVisible();
  await expect(
    page.getByText(/не надсилається й не записується на сайт/),
  ).toBeVisible();
  await page.getByLabel("Ваш відгук").fill("Знайшла потрібну послугу.");
  await page.getByRole("button", { name: "Скопіювати відгук" }).click();
  await expect(feedbackStatus).toContainText("Текст скопійовано");
  await expect(page.getByLabel("Ваш відгук")).toHaveValue(
    "Знайшла потрібну послугу.",
  );
  await page
    .getByRole("navigation", { name: "Навігація у підвалі" })
    .getByRole("link", { name: "Майстри" })
    .click();
  await expect(page).toHaveURL(/\/people$/);
  await page
    .getByRole("navigation", { name: "Навігація у підвалі" })
    .getByRole("link", { name: "Каталог" })
    .click();
  await expect(page).toHaveURL(/\/catalog$/);
  const feedbackDraft = page.getByLabel("Ваш відгук");
  if (await feedbackDraft.isHidden()) {
    await page.getByText("Залишити відгук про бета-версію").click();
  }
  await expect(feedbackDraft).toHaveValue("Знайшла потрібну послугу.");
  await expect(feedbackSection.getByRole("status")).toBeEmpty();
  expect(
    await page.evaluate(
      () => (window as Window & { __betaCopied?: string }).__betaCopied,
    ),
  ).toBe("Знайшла потрібну послугу.");
  await page.reload();
  if (await feedbackDraft.isHidden()) {
    await page.getByText("Залишити відгук про бета-версію").click();
  }
  await expect(feedbackDraft).toBeEmpty();
  await page.getByLabel("Ваш відгук").fill("Інший текст");
  await expect(feedbackStatus).toBeEmpty();
  expect(requests).toEqual([]);
});

test("beta feedback explains manual copy when clipboard access fails", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => Promise.reject(new Error("denied")) },
    });
  });
  await page.goto("/");
  await page.getByText("Залишити відгук про бета-версію").click();
  const textarea = page.getByLabel("Ваш відгук");
  await textarea.fill("Не вдалося скопіювати.");
  await page.getByRole("button", { name: "Скопіювати відгук" }).click();
  await expect(page.getByRole("status")).toContainText(
    "скопіювати автоматично",
  );
  await expect(textarea).toHaveValue("Не вдалося скопіювати.");
  await expect(textarea).toBeFocused();
});
