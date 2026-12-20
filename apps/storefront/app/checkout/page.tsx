import type { Metadata } from "next";
import { CheckoutView } from "@/components";
import Link from "next/link";
import { isShowcaseEnabled } from "@/showcase/server";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return isShowcaseEnabled()
    ? {
        title: "Запит майстру",
        description:
          "У бета-режимі домовтеся про виріб чи послугу безпосередньо з майстром.",
      }
    : {
        title: "Оформлення замовлення",
        description: "Демонстраційний сценарій замовлення на ЛАЙФ",
      };
}

export default function CheckoutPage() {
  if (isShowcaseEnabled()) {
    return (
      <section className="page-section page-section--spacious">
        <div className="page-shell">
          <h1>Оформлення недоступне в бета-режимі</h1>
          <p>
            У бета-режимі оформлення через кошик недоступне. Для виробу чи
            послуги відкрийте сторінку позиції та надішліть запит майстру; це не
            створює замовлення.
          </p>
          <p>
            <Link className="button button--primary" href="/catalog">
              До каталогу
            </Link>
          </p>
        </div>
      </section>
    );
  }
  return <CheckoutView />;
}
