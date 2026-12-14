import type { ShowcaseListing } from "./server";

export type ListingNoticeInput = Pick<
  ShowcaseListing,
  "listing_type" | "title" | "description" | "price_variants"
>;

export type ListingNotice = {
  kind:
    | "massage"
    | "psychological-service"
    | "card-based-practice"
    | "health-related-product";
  text: string;
  emergencyNumber?: "112";
};

function searchableListingSegments(listing: ListingNoticeInput): string[] {
  return [
    listing.title,
    listing.description,
    ...(listing.price_variants ?? []).flatMap((variant) => [
      variant.label,
      variant.description ?? "",
    ]),
  ].map((segment) => segment.normalize("NFKC").toLocaleLowerCase("uk-UA"));
}

function withoutExplicitNegations(text: string): string {
  return text
    .replace(
      /(?<![\p{L}\p{N}_])без\s+(?:[\p{L}-]+\s+){0,2}(?:масаж[\p{L}]*|массаж[\p{L}]*|пресотерап[\p{L}]*)(?![\p{L}\p{N}_])/gu,
      " ",
    )
    .replace(
      /(?<![\p{L}\p{N}_])не\s+(?:є\s+)?(?:проводимо|виконуємо|пропонуємо|робимо|містить|надаємо)?\s*(?:масаж[\p{L}]*|массаж[\p{L}]*|пресотерап[\p{L}]*)(?![\p{L}\p{N}_])/gu,
      " ",
    )
    .replace(
      /(?<![\p{L}\p{N}_])не\s+(?:є\s+)?(?:проводимо|виконуємо|пропонуємо|надаємо)?\s*(?:психолог[\p{L}]*|психотерап[\p{L}]*|метафоричн[\p{L}]*\s+асоціативн[\p{L}]*\s+карт[\p{L}]*|мак(?:[-–— ]+)?карт[\p{L}]*)(?![\p{L}\p{N}_])/gu,
      " ",
    )
    .replace(
      /(?<![\p{L}\p{N}_])не\s+(?:працю[\p{L}]*|робот[\p{L}]*)(?:\s+(?:з|із))?\s+запит[\p{L}]*\s+(?:через|за\s+допомогою|з\s+використанням)\s+метафоричн[\p{L}]*\s+карт[\p{L}]*(?![\p{L}\p{N}_])/gu,
      " ",
    )
    .replace(
      /(?<![\p{L}\p{N}_])(?:без\s+(?:використання\s+)?|не\s+(?:використовуємо|застосовуємо|працюємо\s+з|використовую|застосовую)\s+)(?:метафоричн[\p{L}]*\s+карт[\p{L}]*|мак(?:[-–— ]+)?карт[\p{L}]*)(?![\p{L}\p{N}_])/gu,
      " ",
    );
}

/** Keep safety copy relevant to the individual service, not its broad category. */
export function getListingNotice(
  listing: ListingNoticeInput,
): ListingNotice | null {
  const segments = searchableListingSegments(listing);
  const has = (pattern: RegExp) =>
    segments.some((segment) => pattern.test(withoutExplicitNegations(segment)));
  const hasPsychologicalTerm = has(
    /психолог|психотерап|психічн(?:е|ого|им) здоров/u,
  );
  const hasAssociativeCardTerm = has(
    /метафоричн[\p{L}]*\s+асоціативн[\p{L}]*\s+карт|мак(?:[-–— ]+)?карт/u,
  );
  const hasRequestBasedCardWork = has(
    /(?:(?:робот[\p{L}]*|працю[\p{L}]*)\s+(?:з|із)\s+запит[\p{L}]*\s+(?:через|за\s+допомогою|з\s+використанням)\s+метафоричн[\p{L}]*\s+карт[\p{L}]*|метафоричн[\p{L}]*\s+карт[\p{L}]*\s+(?:для|у|в)\s+(?:робот[\p{L}]*|прац[\p{L}]*)\s+(?:з|із)\s+запит[\p{L}]*)/u,
  );
  const hasCardDeckSalesOnly =
    has(
      /(?:колод[\p{L}]*|набір|набор[\p{L}]*|картков[\p{L}]*\s+грат|купити|купівл[\p{L}]*|продаж[\p{L}]*|продаю)\s+(?:метафоричн[\p{L}]*\s+)?(?:мак\s+)?карт[\p{L}]*/u,
    ) &&
    !hasRequestBasedCardWork &&
    !hasPsychologicalTerm;

  if (
    listing.listing_type === "product" &&
    has(
      /(?:лікувальн[\p{L}]*\s+(?:мазь|бальзам)|(?:для|від)\s+(?:лікуванн[\p{L}]*|запаленн[\p{L}]*|болю)|препарат\s+для\s+лікуванн)/u,
    )
  ) {
    return {
      kind: "health-related-product",
      text: "Опис товару не є медичною рекомендацією та не замінює консультацію лікаря щодо діагностики чи лікування.",
    };
  }

  if (listing.listing_type !== "service") return null;

  if (!hasCardDeckSalesOnly && hasPsychologicalTerm) {
    return {
      kind: "psychological-service",
      text: "Психологічна послуга не є невідкладною допомогою. Якщо ви або хтось поруч у безпосередній небезпеці, телефонуйте 112.",
      emergencyNumber: "112",
    };
  }

  if (
    !hasCardDeckSalesOnly &&
    (hasAssociativeCardTerm || hasRequestBasedCardWork)
  ) {
    return {
      kind: "card-based-practice",
      // Self-discovery card sessions are not psychological services, so no
      // emergency number here; explicit psychological wording still gets 112 above.
      text: "Практика з метафоричними картами допомагає подивитися на свій запит з іншого боку. Вона не є психологічною чи медичною допомогою.",
    };
  }

  if (has(/масаж|массаж|пресотерап/u)) {
    return {
      kind: "massage",
      text: "Масаж не замінює консультацію лікаря. Якщо маєте сумніви щодо процедури з огляду на стан здоров’я, порадьтеся з лікарем.",
    };
  }

  return null;
}
