import type { Metadata } from "next";

import { ArtisanForgotPasswordForm } from "@/components";

export const metadata: Metadata = {
  title: "Відновлення пароля",
  description: "Відновіть доступ до кабінету майстра Life-MP.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ArtisanForgotPasswordPage() {
  return <ArtisanForgotPasswordForm />;
}
