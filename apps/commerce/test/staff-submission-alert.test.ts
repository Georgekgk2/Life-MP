import { afterEach, describe, expect, it, vi } from "vitest";
import { readStaffNotifyEmail } from "../src/modules/resend-notification/config.js";
import { renderArtisanEmail } from "../src/modules/resend-notification/templates.js";
import { notifyStaffModerationWarning } from "../src/utils/artisan-email.js";

const context = {
  storefrontUrl: "https://life-mp.pp.ua",
  inviteCode: null,
};

describe("staff submission alerts", () => {
  it("reads the team mailbox only when it is a valid email", () => {
    expect(
      readStaffNotifyEmail({ STAFF_NOTIFY_EMAIL: "team@example.com" }),
    ).toBe("team@example.com");
    expect(
      readStaffNotifyEmail({ STAFF_NOTIFY_EMAIL: "not-an-email" }),
    ).toBeNull();
    expect(readStaffNotifyEmail({})).toBeNull();
  });

  it("renders a listing alert with the title and a link to /team only", () => {
    const mail = renderArtisanEmail(
      "staff-listing-submitted",
      { listing_title: "Глиняна <кружка>" },
      context,
    );
    expect(mail.subject).toBe("ЛАЙФ: нова позиція на модерації");
    expect(mail.html).toContain("Глиняна &lt;кружка&gt;");
    expect(mail.html).toContain("https://life-mp.pp.ua/team");
    expect(mail.text).toContain("Глиняна <кружка>");
  });

  it("renders an application alert without applicant contacts", () => {
    const mail = renderArtisanEmail(
      "staff-application-submitted",
      { listing_title: "Майстерня Х" },
      context,
    );
    expect(mail.subject).toBe("ЛАЙФ: нова заявка майстра");
    expect(mail.html).not.toMatch(/@|\+380/);
    expect(mail.html).toContain("https://life-mp.pp.ua/team");
  });

  it("renders a moderation warning with escaped title and rationale, /team action and staff footer", () => {
    const mail = renderArtisanEmail(
      "staff-moderation-warning",
      {
        listing_title: "Настоянка <чудо>",
        rationale:
          "Обіцянка лікування <script>alert(1)</script>; немає складу.",
      },
      context,
    );
    expect(mail.subject).toBe("ЛАЙФ: позиція потребує ручної перевірки");
    expect(mail.html).toContain("Настоянка &lt;чудо&gt;");
    expect(mail.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(mail.html).not.toContain("<script>alert(1)</script>");
    expect(mail.html).toContain("https://life-mp.pp.ua/team");
    expect(mail.text).toContain("Обіцянка лікування");
    expect(mail.text).toContain(
      "Ви отримали цей лист, бо вашу адресу вказано як адресу сповіщень команди ЛАЙФ.",
    );
  });
});

describe("notifyStaffModerationWarning", () => {
  const envKeys = [
    "RESEND_API_KEY",
    "ARTISAN_EMAIL_FROM",
    "STOREFRONT_PUBLIC_URL",
    "STAFF_NOTIFY_EMAIL",
  ] as const;
  const original = Object.fromEntries(
    envKeys.map((key) => [key, process.env[key]]),
  );

  afterEach(() => {
    for (const key of envKeys) {
      const value = original[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    vi.restoreAllMocks();
  });

  function setEmailEnv() {
    process.env["RESEND_API_KEY"] = "test-resend-key";
    process.env["ARTISAN_EMAIL_FROM"] = "noreply@life-mp.pp.ua";
    process.env["STOREFRONT_PUBLIC_URL"] = "https://life-mp.pp.ua";
    process.env["STAFF_NOTIFY_EMAIL"] = "team@example.com";
  }

  it("queues the warning template to the staff mailbox with a per-submission idempotency key", async () => {
    setEmailEnv();
    const createNotifications = vi.fn(async () => ({}));
    const container = { resolve: () => ({ createNotifications }) };

    const outcome = notifyStaffModerationWarning(container, {
      listingId: "listing_1",
      title: "Настоянка",
      reasons: ["Обіцянка лікування.", "Немає складу."],
      submittedKey: "2026-12-11T10:00:00.000Z",
    });

    expect(outcome).toBe("queued");
    await vi.waitFor(() =>
      expect(createNotifications).toHaveBeenCalledTimes(1),
    );
    expect(createNotifications).toHaveBeenCalledWith({
      to: "team@example.com",
      channel: "email",
      template: "staff-moderation-warning",
      data: {
        listing_title: "Настоянка",
        rationale: "Обіцянка лікування.; Немає складу.",
      },
      idempotency_key:
        "staff-moderation-warning/listing_1/2026-12-11T10:00:00.000Z",
    });
  });

  it("skips when no staff mailbox is configured", () => {
    setEmailEnv();
    delete process.env["STAFF_NOTIFY_EMAIL"];
    const createNotifications = vi.fn(async () => ({}));
    const container = { resolve: () => ({ createNotifications }) };

    expect(
      notifyStaffModerationWarning(container, {
        listingId: "listing_1",
        title: "Настоянка",
        reasons: ["Обіцянка лікування."],
      }),
    ).toBe("skipped");
    expect(createNotifications).not.toHaveBeenCalled();
  });
});
