import Link from "next/link";
import { BetaFeedback } from "./beta-feedback";

type NavigationItem = Readonly<{
  href: `/${string}`;
  label: string;
}>;

const footerNavigation: readonly NavigationItem[] = [
  { href: "/catalog", label: "Каталог" },
  { href: "/people", label: "Майстри" },
  { href: "/stories", label: "Історії" },
  { href: "/events", label: "Події" },
  { href: "/charity", label: "Підтримка" },
  { href: "/partners", label: "Партнери" },
  { href: "/artisan/register", label: "Реєстрація кабінету майстра" },
  { href: "/artisan/login", label: "Вхід для майстрів" },
  { href: "/privacy", label: "Політика конфіденційності" },
  { href: "/requisites", label: "Реквізити" },
  { href: "/returns", label: "Обмін і повернення" },
];

const showcaseFooterPaths = [
  "/catalog",
  "/people",
  "/artisan/register",
  "/artisan/login",
  "/privacy",
  "/requisites",
  "/returns",
];

export function SiteFooter({
  showcase = false,
}: Readonly<{ showcase?: boolean }>) {
  const navigation = showcase
    ? footerNavigation.filter(({ href }) => showcaseFooterPaths.includes(href))
    : footerNavigation;

  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <div className="site-footer__brand">
          <Link
            aria-label={showcase ? "ЛАЙФ — на головну" : "Life-MP — на головну"}
            className="site-brand"
            href="/"
          >
            <span aria-hidden="true" className="site-brand__mark">
              Л
            </span>
            <span>{showcase ? "ЛАЙФ" : "Life-MP"}</span>
            <span className="site-brand__descriptor">
              {showcase ? "бета" : "демо"}
            </span>
          </Link>
          <p className="site-footer__description">
            {showcase
              ? "Вироби та послуги українських майстрів."
              : "Демонстраційна вітрина локальних виробів, майстрів та історій."}
          </p>
        </div>
        <nav
          aria-label="Навігація у підвалі"
          className="site-footer__navigation"
        >
          <p className="site-footer__heading">Розділи</p>
          <ul className="site-footer__list">
            {navigation.map(({ href, label }) => (
              <li key={href}>
                <Link className="site-footer__link" href={href}>
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <p className="site-footer__legal">
          {showcase
            ? "Бета-режим: ЛАЙФ не приймає оплату. Про оплату й доставку ви домовляєтеся з майстром напряму."
            : "Демо-режим: оплату та доставку не виконують; персональні дані обробляються лише за окремою згодою в анкеті майстра."}
        </p>
        {showcase ? <BetaFeedback /> : null}
      </div>
    </footer>
  );
}
