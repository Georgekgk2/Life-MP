import type { Metadata } from "next";

import { CustomerForgotPasswordForm } from "@/components";

export const metadata: Metadata = {
  title: "Відновлення пароля",
  description: "Відновіть доступ до кабінету покупця ЛАЙФ.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function CustomerForgotPasswordPage() {
  return <CustomerForgotPasswordForm />;
}
