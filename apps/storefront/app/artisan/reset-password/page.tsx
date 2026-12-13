import type { Metadata } from "next";

import { ArtisanResetPasswordForm } from "@/components";

export const metadata: Metadata = {
  title: "Новий пароль",
  description: "Створіть новий пароль для кабінету майстра ЛАЙФ.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ArtisanResetPasswordPage() {
  return <ArtisanResetPasswordForm />;
}
