import type { Metadata } from "next";

import { CustomerProfileView } from "@/components";

export const metadata: Metadata = {
  title: "Кабінет покупця",
  description:
    "Особистий кабінет покупця ЛАЙФ: замовлення, адреси доставки, збережені вироби та звернення до майстрів.",
  robots: { index: false, follow: false },
};

export default function CustomerAccountPage() {
  return (
    <section className="page-section page-section--spacious">
      <div className="page-shell">
        <header className="artisan-auth__intro">
          <p className="artisan-cabinet__eyebrow">Кабінет покупця</p>
          <h1>Особистий кабінет покупця</h1>
          <p className="artisan-auth__lead">
            Замовлення, адреси доставки, збережене та звернення до майстрів —
            усе в одному місці.
          </p>
        </header>

        <CustomerProfileView />
      </div>
    </section>
  );
}
