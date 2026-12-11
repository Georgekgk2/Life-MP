import { describe, expect, it } from "vitest";
import { readStaffNotifyEmail } from "../src/modules/resend-notification/config.js";
import { renderArtisanEmail } from "../src/modules/resend-notification/templates.js";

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
});
