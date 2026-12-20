import { test, expect, type Page } from "@playwright/test";

async function expectModerationRouteUnavailable(page: Page) {
  const response = await page.goto("/moderation");
  expect(response?.status()).toBe(404);

  // CI can render no h1 for this 404; Webpack renders its generic 404 heading.
  // Both are safe, but any moderation or other non-generic heading is a failure.
  await expect
    .poll(async () => {
      const headings = await page.locator("h1").allTextContents();
      return (
        headings.length === 0 ||
        (headings.length === 1 &&
          headings[0]?.trim() === "Ця сторінка зараз недоступна")
      );
    })
    .toBe(true);

  await expect(page.locator(".moderation-dashboard")).toHaveCount(0);
  await expect(page.locator(".moderation-metrics")).toHaveCount(0);
  await expect(page.locator("form")).toHaveCount(0);
}

test.describe("Moderation Route Security & Containment E2E", () => {
  test("fails closed with 404 Not Found in demonstration mode", async ({
    page,
  }) => {
    await expectModerationRouteUnavailable(page);
  });

  test("fails closed with 404 Not Found on /moderation even when forged staff session cookies are present", async ({
    page,
    context,
  }) => {
    await context.addCookies([
      {
        name: "life_mp_auth_session",
        value: "forged-admin-token-67890",
        domain: "127.0.0.1",
        path: "/",
      },
    ]);

    await expectModerationRouteUnavailable(page);
  });
});
