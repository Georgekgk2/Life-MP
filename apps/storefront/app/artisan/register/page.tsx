import type { Metadata } from "next";
import { Suspense } from "react";

import { ArtisanRegisterForm } from "@/components";

export const metadata: Metadata = {
  title: "Реєстрація кабінету майстра — ЛАЙФ",
  description:
    "Створіть кабінет майстра на ЛАЙФ для керування профілем майстерні, виробами, послугами та модерацією.",
  robots: { index: false, follow: false },
};

export default function ArtisanRegisterPage() {
  return (
    <Suspense>
      <ArtisanRegisterForm />
    </Suspense>
  );
}
