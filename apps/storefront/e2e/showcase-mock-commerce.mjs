// Minimal stand-in for the commerce showcase API used by showcase.spec.ts.
import { Buffer } from "node:buffer";
import { createServer } from "node:http";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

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
    media: [{ id: "med_1", width: 1, height: 1 }],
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
    res.end(JSON.stringify({ listings }));
  } else if (req.url?.endsWith("/media/med_1/content")) {
    res.writeHead(200, { "Content-Type": "image/png" });
    res.end(PIXEL);
  } else if (req.method === "POST" && req.url?.endsWith("/inquiries")) {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const inquiry = JSON.parse(body);
      const valid =
        inquiry.name && inquiry.email && inquiry.accepted_privacy === true;
      const status = !valid ? 400 : inquiry.name === "Ліміт" ? 429 : 202;
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end("{}");
    });
  } else {
    res.writeHead(404).end();
  }
}).listen(3102, "127.0.0.1");
