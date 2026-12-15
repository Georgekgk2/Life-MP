import type { Metadata } from "next";

import { CustomerRegisterForm } from "@/components";

export const metadata: Metadata = {
  title: "Реєстрація кабінету покупця",
  description:
    "Створіть кабінет покупця на ЛАЙФ, щоб зберігати адреси доставки, стежити за замовленнями та зв’язуватися з майстрами.",
  robots: { index: false, follow: false },
};

export default function CustomerRegisterPage() {
  return <CustomerRegisterForm />;
}
