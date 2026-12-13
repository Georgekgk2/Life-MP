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
  await expect(panel).toBeVisible();
  await expect(page.getByLabel("Ваш відгук")).toBeHidden();
  await panel.click();
  await expect(page.getByLabel("Ваш відгук")).toBeVisible();
  await expect(
    page.getByText(/не надсилається й не зберігається на сайті/),
  ).toBeVisible();
  await page.getByLabel("Ваш відгук").fill("Знайшла потрібну послугу.");
  await page.getByRole("button", { name: "Скопіювати відгук" }).click();
  await expect(page.getByRole("status")).toContainText("Текст скопійовано");
  await expect(page.getByLabel("Ваш відгук")).toHaveValue(
    "Знайшла потрібну послугу.",
  );
  expect(
    await page.evaluate(
      () => (window as Window & { __betaCopied?: string }).__betaCopied,
    ),
  ).toBe("Знайшла потрібну послугу.");
  await page.getByLabel("Ваш відгук").fill("Інший текст");
  await expect(page.getByRole("status")).toBeEmpty();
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
