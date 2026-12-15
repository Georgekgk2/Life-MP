import type { Metadata } from "next";

import { CustomerLoginForm } from "@/components";

export const metadata: Metadata = {
  title: "Вхід у кабінет покупця",
  description:
    "Увійдіть до кабінету покупця ЛАЙФ, щоб переглядати замовлення та керувати адресами доставки.",
  robots: { index: false, follow: false },
};

export default function CustomerLoginPage() {
  return <CustomerLoginForm />;
}
