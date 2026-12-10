import type { Metadata } from "next";

import { ArtisanLoginForm } from "@/components";

export const metadata: Metadata = {
  title: "Вхід для майстрів",
  description:
    "Увійдіть до кабінету майстра Life-MP, щоб керувати профілем майстерні та позиціями каталогу.",
  robots: { index: false, follow: false },
};

export default function ArtisanLoginPage() {
  return <ArtisanLoginForm />;
}
