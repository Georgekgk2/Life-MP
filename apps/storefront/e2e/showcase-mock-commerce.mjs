// Minimal stand-in for the commerce showcase API used by showcase.spec.ts.
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { crc32, deflateSync } from "node:zlib";

/** Black 4:3 PNG of the requested width, like a resized photo. */
function photo(width) {
  const height = Math.round((width * 3) / 4);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const frame = Buffer.alloc(body.length + 8);
    frame.writeUInt32BE(data.length, 0);
    body.copy(frame, 4);
    frame.writeUInt32BE(crc32(body), body.length + 4);
    return frame;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const artisan = {
  handle: "hlyna",
  name: "Майстерня Глина",
  summary: "Ліпимо посуд.\nВчимо охочих.",
  location: "Львів",
};

const listings = [
  {
    id: "lst_cup",
    title: "Глиняна чашка",
    description: "Перший абзац.\n\nДругий абзац.",
    listing_type: "product",
    category_slug: "keramika-i-posud",
    price_uah: 350,
    price_variants: [
      { label: "250 мл", price_uah: 350 },
      { label: "400 мл", price_uah: 450 },
    ],
    media: [{ id: "med_1", width: 1600, height: 1200 }],
    artisan: {
      ...artisan,
      public_contacts: {
        phone1: "+380501234567",
        telegram: "potter_ua",
        primary: "telegram",
      },
    },
  },
  {
    id: "lst_massage",
    title: "Масаж спини",
    description: "Розслаблювальний масаж у студії.",
    listing_type: "service",
    category_slug: "tilesni-praktyky",
    price_uah: 800,
    service_formats: ["offline_studio"],
    duration: "60 хвилин",
    media: [],
    artisan: { ...artisan, handle: "spokij", name: "Студія Спокій" },
  },
  { id: "broken", title: 42 },
];
createServer((req, res) => {
  if (req.url === "/public/showcase/listings") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        listings,
      }),
    );
  } else if (/\/media\/med_1\/content(\?w=\d+)?$/u.test(req.url ?? "")) {
    res.writeHead(200, { "Content-Type": "image/png" });
    res.end(photo(Number(req.url.split("?w=")[1] ?? 1600)));
  } else if (req.method === "POST" && req.url?.endsWith("/inquiries")) {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const inquiry = JSON.parse(body);
      const listingId =
        req.url.match(/\/listings\/([^/]+)\/inquiries$/u)?.[1] ?? "lst_cup";
      const sourceListing =
        listings.find((listing) => listing.id === listingId) ?? listings[0];
      const hasLegacyEmail =
        typeof inquiry.email === "string" &&
        inquiry.email.trim().length > 0 &&
        !Object.hasOwn(inquiry, "reply_contact");
      const hasAlternativeContact =
        inquiry.email === undefined &&
        inquiry.reply_contact &&
        ["phone", "telegram", "viber", "whatsapp", "messenger"].includes(
          inquiry.reply_contact.channel,
        ) &&
        typeof inquiry.reply_contact.value === "string" &&
        inquiry.reply_contact.value.trim().length > 0;
      const valid =
        inquiry.name &&
        (hasLegacyEmail || hasAlternativeContact) &&
        inquiry.accepted_privacy === true;
      const variant =
        sourceListing.price_variants?.[inquiry.quote?.variant_index];
      const confirmedReorderedQuote =
        inquiry.quote?.variant_index === 1 &&
        ["250 мл", "400 мл"].includes(inquiry.quote.label) &&
        inquiry.quote.price_uah === 500;
      const currentQuoteValid = variant
        ? inquiry.quote?.label === variant.label &&
          inquiry.quote.price_uah === variant.price_uah
        : inquiry.quote?.variant_index === null &&
          inquiry.quote.label === null &&
          inquiry.quote.price_uah === sourceListing.price_uah;
      const quoteValid = Boolean(confirmedReorderedQuote || currentQuoteValid);
      const quoteChanged =
        (inquiry.name === "Зміна" || inquiry.name === "Перестановка") &&
        inquiry.quote?.price_uah !== 500;
      const status =
        !valid || !quoteValid
          ? 400
          : quoteChanged
            ? 409
            : inquiry.name === "Ліміт"
              ? 429
              : inquiry.name === "Зміна" || inquiry.name === "Перестановка"
                ? 503
                : 202;
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(
        status === 409
          ? JSON.stringify({
              current_quote: {
                variant_index: 1,
                label: inquiry.name === "Перестановка" ? "250 мл" : "400 мл",
                price_uah: 500,
              },
            })
          : "{}",
      );
    });
  } else {
    res.writeHead(404).end();
  }
}).listen(3102, "127.0.0.1");
