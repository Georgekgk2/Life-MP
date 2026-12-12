import { describe, expect, it } from "vitest";
import { contactLinks, parseContactForm } from "../src/lib/public-contacts";

describe("public workshop contacts", () => {
  it("normalizes all channels, placing the chosen one first", () => {
    const result = parseContactForm({
      email: "craft@example.org",
      phone1: "050 123 45 67",
      phone2: "+48 123456789",
      telegram: "@potter_ua",
      whatsapp: "+380501234567",
      viber: "+380501234567",
      messenger: "craft.page",
      primary: "telegram",
    });
    if (!result.success) throw new Error("valid contacts rejected");
    const links = contactLinks(result.data);
    expect(links[0]?.href).toBe("https://t.me/potter_ua");
    expect(links.map((link) => link.href).sort()).toEqual(
      [
        "mailto:craft@example.org",
        "tel:+380501234567",
        "tel:+48123456789",
        "https://t.me/potter_ua",
        "https://wa.me/380501234567",
        "viber://chat?number=%2B380501234567",
        "https://m.me/craft.page",
      ].sort(),
    );
  });
  it("requires one valid channel, not an account email", () => {
    expect(parseContactForm({}).success).toBe(false);
    expect(parseContactForm({ phone1: "123" }).success).toBe(false);
    expect(
      parseContactForm({ email: "a@example.org?bcc=evil@example.org" }).success,
    ).toBe(false);
    expect(parseContactForm({ messenger: "javascript:alert(1)" }).success).toBe(
      false,
    );
    expect(parseContactForm({ phone2: "0671234567" })).toMatchObject({
      success: true,
      data: { primary: "phone2", phone2: "+380671234567" },
    });
  });
});
