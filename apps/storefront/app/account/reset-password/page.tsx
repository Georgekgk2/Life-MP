import type { Metadata } from "next";

import { CustomerResetPasswordForm } from "@/components";

export const metadata: Metadata = {
  title: "Новий пароль",
  description: "Створіть новий пароль для кабінету покупця ЛАЙФ.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function CustomerResetPasswordPage() {
  return <CustomerResetPasswordForm />;
}
