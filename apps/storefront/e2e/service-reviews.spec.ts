import { expect, test, type Page } from "@playwright/test";

// Low-entropy mock token to prevent gitleaks alerts
const MOCK_TOKEN = "a".repeat(43);

async function expectNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasOverflow).toBe(false);
}

function completedServiceThread() {
  return {
    id: "inq_reviews_01",
    listing_id: "lst_service_01",
    listing_title: "Ранкова йога на природі",
    listing_type: "service",
    vendor_name: "Майстерня «Тиша і Рух»",
    buyer_name: "Оксана",
    quote_label: "Групове заняття",
    quote_price_uah: 600,
    status: "completed",
    completed_at: "2026-12-10T10:00:00Z",
    last_message_at: "2026-12-10T10:00:00Z",
    messages: [
      {
        id: "msg_review_1",
        inquiry_id: "inq_reviews_01",
        sender: "vendor",
        body: "Послугу надано. Дякую, що звернулися!",
        created_at: "2026-12-10T10:00:00Z",
      },
    ],
    review_state: {
      enabled: true,
      eligible: true,
      reason: "ok",
      existing_review: null,
    },
  };
}

const REVIEW_BODY = "Спокійне заняття, майстер уважно пояснює кожну вправу.";

test.describe("Verified-contact service reviews", () => {
  test("buyer submits a review on /inquiry and immediately sees the pending moderation card", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.route("**/inquiry/api/exchange", async (route) => {
      const json = (await route.request().postDataJSON()) as {
        token?: string;
      };
      expect(json.token).toBe(MOCK_TOKEN);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ thread: completedServiceThread() }),
      });
    });

    await page.route("**/inquiry/api/review", async (route) => {
      const json = (await route.request().postDataJSON()) as {
        rating?: number;
        body?: string;
        display_name?: string;
      };
      expect(json.rating).toBe(5);
      expect(json.body).toBe(REVIEW_BODY);
      expect(json.display_name).toBe("Оксана");
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          review: {
            id: "rev_e2e_01",
            rating: 5,
            body: REVIEW_BODY,
            author_display_name: "Оксана",
            moderation_status: "pending",
            created_at: "2026-12-14T11:00:00Z",
            published_at: null,
          },
        }),
      });
    });

    await page.goto(`/inquiry#t=${MOCK_TOKEN}`);
    await expect(page).toHaveURL(/\/inquiry$/);
    await expect(page.getByText("Послугу надано").first()).toBeVisible();
    await expect(
      page.getByText(
        "Відгук публікується після перевірки модератором. Контакти не відображаються.",
      ),
    ).toBeVisible();

    await page.getByRole("radio", { name: "5 зірок" }).click();
    await expect(page.getByRole("radio", { name: "5 зірок" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.getByLabel("Ім’я для відгуку").fill("Оксана");
    await page.getByLabel("Текст відгуку").fill(REVIEW_BODY);

    await page
      .getByRole("button", { name: "Надіслати відгук", exact: true })
      .click();

    await expect(page.getByText("На перевірці модерації")).toBeVisible();
    await expect(page.getByText(REVIEW_BODY)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Надіслати відгук", exact: true }),
    ).toHaveCount(0);

    await expectNoHorizontalOverflow(page);
    expect(pageErrors).toHaveLength(0);
  });

  test("staff moderates a flagged review on /team and it moves to approved", async ({
    page,
    baseURL,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const reviews = [
      {
        id: "rev_team_01",
        listing_id: "lst_service_01",
        listing_title: "Ранкова йога на природі",
        vendor_id: "vnd_e2e_01",
        vendor_name: "Майстерня «Тиша і Рух»",
        inquiry_id: "inq_reviews_01",
        rating: 5,
        body: REVIEW_BODY,
        author_display_name: "Оксана",
        moderation_status: "pending" as string,
        moderation_reason: null,
        compliance_flags: ["Медичні обіцянки"],
        created_at: "2026-12-14T11:00:00Z",
        published_at: null,
        moderated_by: null,
        moderated_at: null,
      },
    ];

    await page.route("**/team/api/listing-reviews**", async (route) => {
      if (route.request().method() === "POST") {
        const json = (await route.request().postDataJSON()) as {
          target_status?: string;
          rationale?: string;
        };
        expect(json.target_status).toBe("approved");
        expect(json.rationale).toBe("Текст спокійний, порушень немає.");
        const target = reviews[0]!;
        target.moderation_status = "approved";
        target.moderation_reason = json.rationale ?? null;
        target.published_at = "2026-12-14T12:00:00Z";
        target.moderated_at = "2026-12-14T12:00:00Z";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ review: target }),
        });
        return;
      }
      const url = new URL(route.request().url());
      const status = url.searchParams.get("status");
      const filtered = status
        ? reviews.filter((review) => review.moderation_status === status)
        : reviews;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ reviews: filtered }),
      });
    });

    await page.route("**/team/api/me", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: { id: "usr_mod_1", email: "moderator@life.ua" },
          role: "compliance_reviewer",
        }),
      });
    });

    await page.route("**/team/api/applications*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ artisan_applications: [], count: 0 }),
      });
    });

    await page.route("**/team/api/listings*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ listings: [], count: 0 }),
      });
    });

    const urlObj = new URL(baseURL ?? "http://127.0.0.1:3100");
    await page.context().addCookies([
      {
        name: "life_team_session",
        value: "staff-test-token-e2e",
        domain: urlObj.hostname,
        path: "/team",
        httpOnly: true,
        sameSite: "Strict",
      },
    ]);

    await page.goto("/team");
    await expect(
      page.getByRole("heading", { name: "Модерація", level: 1 }),
    ).toBeVisible();

    await page.getByRole("tab", { name: /Відгуки про послуги/ }).click();

    await expect(page.getByText(REVIEW_BODY)).toBeVisible();
    await expect(page.getByText("Увага: позначки комплаєнсу")).toBeVisible();
    await expect(page.getByText("Медичні обіцянки")).toBeVisible();

    await page
      .getByLabel("Обґрунтування рішення")
      .fill("Текст спокійний, порушень немає.");
    await page.getByRole("button", { name: "Схвалити", exact: true }).click();

    await expect(
      page.getByText("Відгук схвалено та опубліковано."),
    ).toBeVisible();
    await expect(page.getByText(REVIEW_BODY)).toHaveCount(0);
    await expect(
      page.getByText("Нових відгуків на перевірці немає."),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("button", { name: "Схвалені", exact: true }).click();
    await expect(page.getByText(REVIEW_BODY)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(pageErrors).toHaveLength(0);
  });
});
