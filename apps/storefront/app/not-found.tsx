import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Сторінку не знайдено",
};

export default function NotFound() {
  return (
    <main className="page-section page-section--spacious">
      <div className="page-shell">
        <div className="page-intro">
          <p className="page-intro__eyebrow">Сторінку не знайдено</p>
          <h1>Ця сторінка зараз недоступна</h1>
          <p className="page-intro__lead">
            Можливо, адресу змінили або посилання застаріло. Перейдіть до
            каталогу, щоб переглянути доступні позиції.
          </p>
          <Link className="button button--primary" href="/catalog">
            До каталогу
          </Link>
        </div>
      </div>
    </main>
  );
}
