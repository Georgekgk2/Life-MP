import {
  contactChannels,
  validContact,
  type ContactChannel,
  type PublicContacts,
} from "@life/types";

export const contactLabels = {
  email: "Публічна електронна пошта",
  phone1: "Телефон 1",
  phone2: "Телефон 2",
  viber: "Viber",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  messenger: "Facebook Messenger",
};

export type ContactDraft = Partial<PublicContacts>;

export function filledChannels(draft: ContactDraft) {
  return contactChannels.filter((channel) => draft[channel]?.trim());
}

export function parseContactForm(draft: ContactDraft) {
  const channels = filledChannels(draft);
  const primary = draft.primary ?? channels[0];
  if (!primary || !channels.includes(primary))
    return {
      success: false,
      field: "email",
      message: "Вкажіть хоча б один публічний контакт.",
    } as const;
  const data: PublicContacts = { primary };
  for (const channel of channels) {
    let value = draft[channel]?.trim() ?? "";
    if (channel === "telegram") value = value.replace(/^@/, "");
    else if (channel !== "email" && channel !== "messenger") {
      value = value.replace(/[ ()-]/g, "").replace(/^0(\d{9})$/, "+380$1");
    }
    if (!validContact(channel, value))
      return {
        success: false,
        field: channel,
        message: `Перевірте поле «${contactLabels[channel]}». ${contactHint(channel)}`,
      } as const;
    data[channel] = value;
  }
  return { success: true, data } as const;
}

export function contactHint(channel: ContactChannel) {
  switch (channel) {
    case "email":
      return "Наприклад, studio@example.org";
    case "telegram":
      return "Ім’я користувача, наприклад @studio_ua";
    case "messenger":
      return "Ім’я сторінки або ID після m.me/";
    default:
      return "Номер у форматі 050 123 45 67 або +380501234567";
  }
}

function contactHref(channel: ContactChannel, value: string) {
  switch (channel) {
    case "email":
      return `mailto:${value.replaceAll("%", "%25")}`;
    case "telegram":
      return `https://t.me/${value}`;
    case "messenger":
      return `https://m.me/${value}`;
    case "viber":
      return `viber://chat?number=${encodeURIComponent(value)}`;
    case "whatsapp":
      return `https://wa.me/${value.slice(1)}`;
    default:
      return `tel:${value}`;
  }
}

export function contactLinks(contacts: PublicContacts) {
  return [
    contacts.primary,
    ...contactChannels.filter((channel) => channel !== contacts.primary),
  ].flatMap((channel) => {
    const value = contacts[channel];
    if (!value || !validContact(channel, value)) return [];
    const label =
      channel === "email"
        ? "Написати листа"
        : channel === "phone1" || channel === "phone2"
          ? value
          : contactLabels[channel];
    return [{ channel, label, href: contactHref(channel, value) }];
  });
}
