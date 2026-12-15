export type EmailContent = { subject: string; html: string; text: string };

/** Templates that may go through the Medusa Notification module (and its DB). */
export const artisanEmailTemplates = [
  "artisan-application-approved",
  "artisan-application-rejected",
  "artisan-listing-approved",
  "artisan-listing-changes-requested",
  "artisan-listing-rejected",
  "staff-listing-submitted",
  "staff-application-submitted",
  "staff-moderation-warning",
] as const;
export type ArtisanEmailTemplate = (typeof artisanEmailTemplates)[number];

export function isArtisanEmailTemplate(
  value: unknown,
): value is ArtisanEmailTemplate {
  return (artisanEmailTemplates as readonly unknown[]).includes(value);
}

export type ArtisanEmailRenderContext = {
  storefrontUrl: string;
  inviteCode: string | null;
  /** Approved listings are already visible to buyers. */
  showcaseEnabled?: boolean;
};

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

type EmailLayout = {
  subject: string;
  paragraphs: string[];
  /** Highlighted block, e.g. a moderator comment or an invite code. */
  highlight?: { label: string; value: string };
  action?: { label: string; url: string };
  links?: { label: string; url: string }[];
  footer: string;
};

const STAFF_FOOTER =
  "Ви отримали цей лист, бо вашу адресу вказано як адресу сповіщень команди ЛАЙФ.";

const ARTISAN_FOOTER =
  "Ви отримали цей лист, бо подавали заявку майстра або маєте кабінет майстра на ЛАЙФ.";

/** Single place where values become markup, so nothing is interpolated raw. */
function renderLayout(layout: EmailLayout): EmailContent {
  const htmlText = (value: string) =>
    escapeHtml(value).replace(/\r?\n/g, "<br>");

  const blocks = layout.paragraphs.map((text) => `<p>${htmlText(text)}</p>`);
  const textBlocks = [...layout.paragraphs];

  for (const { label, url } of layout.links ?? []) {
    blocks.push(`<p><a href="${escapeHtml(url)}">${htmlText(label)}</a></p>`);
    textBlocks.push(`${label}: ${url}`);
  }

  if (layout.highlight) {
    const { label, value } = layout.highlight;
    blocks.push(
      `<p style="padding:12px 16px;background:#f4f1ea;border-radius:8px"><strong>${htmlText(label)}</strong><br>${htmlText(value)}</p>`,
    );
    textBlocks.push(`${label}\n${value}`);
  }
  if (layout.action) {
    const { label, url } = layout.action;
    blocks.push(
      `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;background:#2f5d3a;color:#ffffff;border-radius:8px;text-decoration:none">${htmlText(label)}</a></p>`,
      `<p style="font-size:13px;color:#555555">Якщо кнопка не працює, скопіюйте посилання: ${escapeHtml(url)}</p>`,
    );
    textBlocks.push(`${label}: ${url}`);
  }
  textBlocks.push("—", `ЛАЙФ\n${layout.footer}`);

  const html = [
    '<!doctype html><html lang="uk"><head><meta charset="utf-8"></head>',
    '<body style="margin:0;padding:24px;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#222222">',
    '<div style="max-width:560px;margin:0 auto">',
    ...blocks,
    `<p style="font-size:13px;color:#555555">ЛАЙФ<br>${htmlText(layout.footer)}</p>`,
    "</div></body></html>",
  ].join("");

  return { subject: layout.subject, html, text: textBlocks.join("\n\n") };
}

export function renderPasswordResetEmail(resetUrl: string): EmailContent {
  return renderLayout({
    subject: "ЛАЙФ: відновлення пароля",
    paragraphs: [
      "Вітаємо!",
      "Ми отримали запит на відновлення пароля до кабінету майстра. Щоб задати новий пароль, відкрийте посилання нижче. Воно діє 15 хвилин і спрацює лише один раз.",
      "Якщо ви не надсилали цей запит, просто проігноруйте лист: ваш пароль не зміниться.",
    ],
    action: { label: "Задати новий пароль", url: resetUrl },
    footer:
      "Ви отримали цей лист, бо для цієї адреси надіслали запит на відновлення пароля.",
  });
}

/**
 * Buyer (customer) password reset. Like the artisan one it is sent directly
 * through Resend, never via the Notification module, because the reset URL
 * carries the raw token.
 */
export function renderCustomerPasswordResetEmail(
  resetUrl: string,
): EmailContent {
  return renderLayout({
    subject: "ЛАЙФ: відновлення пароля",
    paragraphs: [
      "Вітаємо!",
      "Ми отримали запит на відновлення пароля до вашого облікового запису покупця. Щоб задати новий пароль, відкрийте посилання нижче. Воно діє 15 хвилин і спрацює лише один раз.",
      "Якщо ви не надсилали цей запит, просто проігноруйте лист: ваш пароль не зміниться.",
    ],
    action: { label: "Задати новий пароль", url: resetUrl },
    footer:
      "Ви отримали цей лист, бо для цієї адреси надіслали запит на відновлення пароля.",
  });
}

export type InquiryEmailInput = {
  listingTitle: string;
  listingUrl: string;
  workshopName: string;
  name: string;
  email: string | null;
  reply_contact?: {
    channel: "phone" | "telegram" | "viber" | "whatsapp" | "messenger";
    value: string;
  };
  message: string;
  /** Server-confirmed variant and price; both may be null. */
  quote: { label: string | null; price_uah: number | null };
  /** Persisted-chat cabinet link, artisan audience only. */
  cabinetUrl?: string;
};

export type InquiryAudience = "artisan" | "staff" | "staff-undelivered";

function formatInquiryPrice(price: number | null): string {
  return price === null
    ? "не вказана, уточніть у відповіді"
    : `${new Intl.NumberFormat("uk-UA").format(price)} грн`;
}

function inquiryQuoteLines(quote: InquiryEmailInput["quote"]): string[] {
  return [
    ...(quote.label === null ? [] : [`Варіант: ${quote.label}`]),
    `Ціна на момент запиту: ${formatInquiryPrice(quote.price_uah)}`,
  ];
}

function buyerReply(input: InquiryEmailInput): {
  line: string;
  link?: { label: string; url: string };
} {
  if (!input.reply_contact) {
    return {
      line: input.email
        ? `Від кого: ${input.name} (${input.email})`
        : `Від кого: ${input.name}`,
    };
  }
  const labels = {
    phone: "Телефон",
    telegram: "Telegram",
    viber: "Viber",
    whatsapp: "WhatsApp",
    messenger: "Facebook Messenger",
  } as const;
  const value = input.reply_contact.value;
  const target =
    input.reply_contact.channel === "phone"
      ? `tel:${value}`
      : input.reply_contact.channel === "telegram"
        ? `https://t.me/${encodeURIComponent(value)}`
        : input.reply_contact.channel === "messenger"
          ? `https://m.me/${encodeURIComponent(value)}`
          : input.reply_contact.channel === "whatsapp"
            ? `https://wa.me/${encodeURIComponent(value.replace(/^\+/, ""))}`
            : `viber://chat?number=${encodeURIComponent(value)}`;
  return {
    line: `Від кого: ${input.name}\nДля відповіді: ${labels[input.reply_contact.channel]} · ${value}`,
    link: {
      label: `Відповісти через ${labels[input.reply_contact.channel]}`,
      url: target,
    },
  };
}

/**
 * Buyer inquiry from the public showcase. Like the reset email, it bypasses
 * the Notification module, which would store the buyer's contacts.
 */
export function renderInquiryEmail(
  audience: InquiryAudience,
  input: InquiryEmailInput,
): EmailContent {
  const reply = buyerReply(input);
  const buyer = reply.line;
  const quoteLines = inquiryQuoteLines(input.quote);
  const cabinetLink =
    audience === "artisan" && input.cabinetUrl
      ? { label: "Відкрити кабінет майстра", url: input.cabinetUrl }
      : null;
  const links = [
    ...(reply.link ? [reply.link] : []),
    ...(cabinetLink ? [cabinetLink] : []),
  ];
  return renderLayout({
    subject:
      audience === "artisan"
        ? `ЛАЙФ: запит про «${input.listingTitle}»`
        : audience === "staff"
          ? `ЛАЙФ: копія запиту про «${input.listingTitle}»`
          : `ЛАЙФ: майстер не отримав запит про «${input.listingTitle}»`,
    paragraphs:
      audience === "artisan"
        ? [
            "Вітаємо!",
            `Вам написали про позицію «${input.listingTitle}».`,
            ...quoteLines,
            buyer,
            input.reply_contact
              ? "Зв’яжіться з людиною у вказаному каналі. Не надсилайте їй копію цього системного листа."
              : input.email
                ? "Щоб відповісти, просто дайте відповідь на цей лист. Людина побачить вашу адресу пошти."
                : "Контакт для відповіді не вказано.",
            ...(cabinetLink
              ? ["Ви можете відповісти в кабінеті майстра."]
              : []),
          ]
        : [
            audience === "staff"
              ? `Майстерня «${input.workshopName}» отримала запит про позицію «${input.listingTitle}».`
              : `Лист майстерні «${input.workshopName}» не надіслано. Передайте їй запит про позицію «${input.listingTitle}».`,
            ...quoteLines,
            buyer,
          ],
    highlight: { label: "Повідомлення:", value: input.message },
    links: links.length ? links : undefined,
    action: { label: "Відкрити позицію", url: input.listingUrl },
    footer: audience === "artisan" ? ARTISAN_FOOTER : STAFF_FOOTER,
  });
}

const BUYER_FOOTER =
  "Ви отримали цей лист, бо надіслали звернення про виріб на ЛАЙФ.";

/**
 * Buyer's saved-dialogue email for a persisted inquiry. Sent directly
 * through Resend (never via the Notification module) because the thread
 * URL carries the raw buyer token in its fragment.
 */
export function renderBuyerInquiryThreadEmail(
  threadUrl: string,
  listingTitle?: string | null,
): EmailContent {
  return renderLayout({
    subject: "ЛАЙФ: ваше звернення збережено",
    paragraphs: [
      "Вітаємо!",
      listingTitle
        ? `Ваше звернення про «${listingTitle}» надіслано майстру.`
        : "Ваше звернення надіслано майстру.",
      "Збережіть посилання нижче: за ним відкривається ваш діалог із майстром, і нові повідомлення з’являться там автоматично. Не передавайте це посилання іншим людям.",
    ],
    action: { label: "Відкрити діалог", url: threadUrl },
    footer: BUYER_FOOTER,
  });
}

/**
 * Body-free notification that a new chat message arrived. Carries no
 * message text, contacts or tokens — only a link back to the dialogue.
 */
export function renderInquiryMessageNotificationEmail(input: {
  audience: "artisan" | "buyer";
  actionUrl: string;
  listingTitle?: string | null;
}): EmailContent {
  const isArtisan = input.audience === "artisan";
  return renderLayout({
    subject: isArtisan
      ? "ЛАЙФ: Нове повідомлення у зверненні"
      : "ЛАЙФ: Майстер відповів на ваше звернення",
    paragraphs: isArtisan
      ? [
          "Вітаємо!",
          input.listingTitle
            ? `У зверненні про «${input.listingTitle}» нове повідомлення від покупця.`
            : "У вашому зверненні нове повідомлення від покупця.",
          "Відкрийте кабінет майстра, щоб прочитати та відповісти.",
        ]
      : [
          "Вітаємо!",
          input.listingTitle
            ? `Майстер відповів у вашому зверненні про «${input.listingTitle}».`
            : "Майстер відповів на ваше звернення.",
          "Відкрийте збережене посилання на ваш діалог, щоб прочитати відповідь.",
        ],
    action: {
      label: isArtisan ? "Відкрити кабінет майстра" : "Відкрити діалог",
      url: input.actionUrl,
    },
    footer: isArtisan ? ARTISAN_FOOTER : BUYER_FOOTER,
  });
}

export const renderBuyerInquiryReplyEmail =
  renderInquiryMessageNotificationEmail;

/**
 * Body-free invite after a service inquiry is completed. Carries no tokens:
 * the buyer opens their saved `/inquiry` link to leave a review.
 */
export function renderBuyerServiceCompletedEmail(input: {
  actionUrl: string;
  listingTitle?: string | null;
}): EmailContent {
  return renderLayout({
    subject: "ЛАЙФ: поділіться відгуком про послугу",
    paragraphs: [
      "Вітаємо!",
      input.listingTitle
        ? `Ваше звернення про «${input.listingTitle}» завершено.`
        : "Ваше звернення завершено.",
      "Будемо вдячні, якщо ви поділитеся відгуком про послугу за вашим збереженим посиланням на діалог.",
    ],
    action: {
      label: "Відкрити діалог і залишити відгук",
      url: input.actionUrl,
    },
    footer: BUYER_FOOTER,
  });
}

function stringField(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  return typeof value === "string" ? value : "";
}

export function renderArtisanEmail(
  template: ArtisanEmailTemplate,
  data: Record<string, unknown>,
  context: ArtisanEmailRenderContext,
): EmailContent {
  const cabinetAction = {
    label: "Відкрити кабінет майстра",
    url: `${context.storefrontUrl}/artisan/cabinet`,
  };
  const teamAction = {
    label: "Відкрити портал модерації",
    url: `${context.storefrontUrl}/team`,
  };
  const listing = `«${stringField(data, "listing_title")}»`;
  const rationale = stringField(data, "rationale");
  const moderatorComment = rationale
    ? { highlight: { label: "Коментар модератора:", value: rationale } }
    : {};

  switch (template) {
    case "artisan-application-approved":
      if (!context.inviteCode) {
        return renderLayout({
          subject: "ЛАЙФ: вашу заявку майстра схвалено",
          paragraphs: [
            "Вітаємо!",
            "Вашу заявку на участь у закритій беті ЛАЙФ схвалено. Команда ЛАЙФ зв’яжеться з вами щодо реєстрації кабінету майстра.",
          ],
          footer: ARTISAN_FOOTER,
        });
      }
      return renderLayout({
        subject: "ЛАЙФ: вашу заявку майстра схвалено",
        paragraphs: [
          "Вітаємо!",
          "Вашу заявку на участь у закритій беті ЛАЙФ схвалено. Зареєструйте кабінет майстра за посиланням нижче та вкажіть код запрошення. Будь ласка, не передавайте код іншим.",
        ],
        highlight: { label: "Код запрошення:", value: context.inviteCode },
        action: {
          label: "Зареєструвати кабінет",
          url: `${context.storefrontUrl}/artisan/register`,
        },
        footer: ARTISAN_FOOTER,
      });
    case "artisan-application-rejected":
      return renderLayout({
        subject: "ЛАЙФ: рішення щодо вашої заявки майстра",
        paragraphs: [
          "Вітаємо!",
          "Дякуємо за інтерес до ЛАЙФ. Наразі ми не можемо підтвердити вашу участь у закритій беті. Будемо раді, якщо ви подасте нову заявку пізніше.",
        ],
        footer: ARTISAN_FOOTER,
      });
    case "artisan-listing-approved":
      return renderLayout({
        subject: "ЛАЙФ: позицію схвалено модерацією",
        paragraphs: [
          "Вітаємо!",
          context.showcaseEnabled
            ? `Вашу позицію ${listing} схвалено модерацією. Покупці вже можуть побачити її в каталозі та написати вам.`
            : `Вашу позицію ${listing} схвалено модерацією. Вона з’явиться в каталозі, коли ми відкриємо вітрину для покупців.`,
        ],
        action: cabinetAction,
        footer: ARTISAN_FOOTER,
      });
    case "artisan-listing-changes-requested":
      return renderLayout({
        subject: "ЛАЙФ: потрібні зміни у вашій позиції",
        paragraphs: [
          "Вітаємо!",
          `Модератор просить доопрацювати позицію ${listing}. Внесіть зміни в кабінеті та надішліть її на модерацію ще раз.`,
        ],
        ...moderatorComment,
        action: cabinetAction,
        footer: ARTISAN_FOOTER,
      });
    case "artisan-listing-rejected":
      return renderLayout({
        subject: "ЛАЙФ: позицію не схвалено",
        paragraphs: ["Вітаємо!", `Позицію ${listing} не схвалено модерацією.`],
        ...moderatorComment,
        action: cabinetAction,
        footer: ARTISAN_FOOTER,
      });
    case "staff-listing-submitted":
      return renderLayout({
        subject: "ЛАЙФ: нова позиція на модерації",
        paragraphs: [
          "Нова позиція надіслана на модерацію.",
          `Назва: ${listing}`,
          "Відкрийте чергу модерації, щоб переглянути фото й опис.",
        ],
        action: teamAction,
        footer: STAFF_FOOTER,
      });
    case "staff-application-submitted":
      return renderLayout({
        subject: "ЛАЙФ: нова заявка майстра",
        paragraphs: [
          "Надійшла нова заявка майстра.",
          `Майстерня: «${stringField(data, "listing_title")}»`,
          "Відкрийте чергу заявок, щоб переглянути деталі.",
        ],
        action: teamAction,
        footer: STAFF_FOOTER,
      });
    case "staff-moderation-warning":
      return renderLayout({
        subject: "ЛАЙФ: позиція потребує ручної перевірки",
        paragraphs: [
          "Позиція потребує ручної перевірки.",
          `Назва: ${listing}`,
          "Автоматична перевірка не схвалила позицію автоматично. Відкрийте чергу модерації, щоб переглянути фото й опис.",
        ],
        ...(rationale
          ? { highlight: { label: "Причини:", value: rationale } }
          : {}),
        action: teamAction,
        footer: STAFF_FOOTER,
      });
  }
}
