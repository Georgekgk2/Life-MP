"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useSaved } from "@/context/saved-context";
import { useCart } from "@/context/cart-context";
import { fetchCustomerMe, type CustomerDto } from "@/lib/customer-api";
import { SearchAutocompleteModal } from "./search-autocomplete-modal";

type NavigationItem = Readonly<{
  href: `/${string}`;
  label: string;
}>;

const primaryNavigation: readonly NavigationItem[] = [
  { href: "/catalog", label: "Каталог" },
  { href: "/people", label: "Майстри" },
  { href: "/stories", label: "Історії" },
  { href: "/events", label: "Події" },
  { href: "/charity", label: "Підтримка" },
];

const showcaseNavigation: readonly NavigationItem[] = [
  { href: "/catalog", label: "Каталог" },
  { href: "/people", label: "Майстри" },
  { href: "/artisan/login", label: "Кабінет майстра" },
];

function SearchIcon() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
    </svg>
  );
}

function HeartIcon() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M19.8 4.6a5 5 0 0 0-7.1 0l-.7.7-.7-.7a5 5 0 1 0-7.1 7.1l7.8 7.8 7.8-7.8a5 5 0 0 0 0-7.1Z" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.2-3.6 4.3-5.5 8-5.5s6.8 1.9 8 5.5" />
    </svg>
  );
}

function BagIcon() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 8h14l-1.2 12a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 8Z" />
      <path d="M8.5 11V6.5a3.5 3.5 0 0 1 7 0V11" />
    </svg>
  );
}

function MenuIcon() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/** Showcase keeps saved listings available but hides the demo cart and modal search. */
export function SiteHeader({
  showcase = false,
}: Readonly<{ showcase?: boolean }>) {
  const { count, isHydrated: isSavedHydrated } = useSaved();
  const { totalItems, isHydrated: isCartHydrated, toggleCart } = useCart();
  const [mounted, setMounted] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [customerLabel, setCustomerLabel] = useState<string | null>(null);
  const menuToggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    void fetchCustomerMe()
      .then((customer: CustomerDto | null) => {
        if (!active) return;
        if (!customer) {
          setCustomerLabel(null);
          return;
        }
        const firstName = customer.first_name?.trim();
        setCustomerLabel(firstName ? firstName : "Мій кабінет");
      })
      .catch(() => {
        if (active) setCustomerLabel(null);
      });
    return () => {
      active = false;
    };
  }, [showcase]);

  const profileLabel = customerLabel ?? "Профіль";

  useEffect(() => {
    setMounted(true);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!showcase && (e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showcase]);

  useEffect(() => {
    if (!isMenuOpen) return;

    const handleMenuKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setIsMenuOpen(false);
      menuToggleRef.current?.focus();
    };

    window.addEventListener("keydown", handleMenuKeyDown);
    return () => window.removeEventListener("keydown", handleMenuKeyDown);
  }, [isMenuOpen]);

  const savedCount = mounted && isSavedHydrated ? count : 0;
  const cartCount = mounted && isCartHydrated ? totalItems : 0;
  const closeMenu = () => setIsMenuOpen(false);

  return (
    <>
      <a className="skip-link" href="#main-content">
        Перейти до вмісту
      </a>
      <header className="site-header">
        <div className="site-header__inner">
          <Link
            aria-label={showcase ? "ЛАЙФ — на головну" : "Life-MP — на головну"}
            className="site-brand"
            href="/"
            onClick={closeMenu}
          >
            <span aria-hidden="true" className="site-brand__mark">
              Л
            </span>
            <span>{showcase ? "ЛАЙФ" : "Life-MP"}</span>
            <span className="site-brand__descriptor">
              {showcase ? "бета" : "демо"}
            </span>
          </Link>

          <nav
            id="primary-navigation"
            aria-label="Основна навігація"
            className={`site-navigation${isMenuOpen ? " site-navigation--open" : ""}`}
          >
            <ul className="site-navigation__list">
              {(showcase ? showcaseNavigation : primaryNavigation).map(
                ({ href, label }) => (
                  <li key={href}>
                    <Link
                      className="site-navigation__link"
                      href={href}
                      onClick={closeMenu}
                    >
                      {label}
                    </Link>
                  </li>
                ),
              )}
            </ul>
            <div className="site-navigation__mobile-actions">
              <Link
                className="button button--secondary"
                href="/account"
                onClick={closeMenu}
              >
                {profileLabel === "Профіль"
                  ? "Особистий кабінет"
                  : profileLabel}
              </Link>
              <Link
                className="button button--primary"
                href="/join-as-artisan"
                onClick={closeMenu}
              >
                Стати майстром
              </Link>
            </div>
          </nav>

          <div className="site-header__actions">
            {showcase ? (
              <>
                <Link
                  href="/saved"
                  className="site-header__action site-header__saved-link"
                  aria-label={
                    savedCount > 0 ? `Збережене: ${savedCount}` : "Збережене"
                  }
                >
                  <span aria-hidden="true" className="site-header__icon">
                    <HeartIcon />
                  </span>
                  <span className="site-header__action-label">Збережене</span>
                  {savedCount > 0 && (
                    <span
                      className="site-header__saved-badge"
                      aria-hidden="true"
                    >
                      {savedCount}
                    </span>
                  )}
                </Link>
                <Link
                  href="/account"
                  className="site-header__action site-header__profile-link"
                  aria-label="Особистий кабінет покупця"
                >
                  <span aria-hidden="true" className="site-header__icon">
                    <UserIcon />
                  </span>
                  <span className="site-header__action-label">
                    {profileLabel}
                  </span>
                </Link>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setIsSearchOpen(true)}
                  className="site-header__action site-header__search-btn"
                  aria-label="Швидкий пошук (Cmd+K)"
                >
                  <span aria-hidden="true" className="site-header__icon">
                    <SearchIcon />
                  </span>
                  <span className="site-header__action-label">Пошук</span>
                </button>
                <Link
                  href="/saved"
                  className="site-header__action site-header__saved-link"
                  aria-label={
                    savedCount > 0
                      ? `Збережені товари: ${savedCount}`
                      : "Збережені товари"
                  }
                >
                  <span aria-hidden="true" className="site-header__icon">
                    <HeartIcon />
                  </span>
                  <span className="site-header__action-label">Збережене</span>
                  {savedCount > 0 && (
                    <span
                      className="site-header__saved-badge"
                      aria-hidden="true"
                    >
                      {savedCount}
                    </span>
                  )}
                </Link>
                <button
                  type="button"
                  onClick={toggleCart}
                  className="site-header__action site-header__cart-btn"
                  aria-label={cartCount > 0 ? `Кошик: ${cartCount}` : "Кошик"}
                >
                  <span aria-hidden="true" className="site-header__icon">
                    <BagIcon />
                  </span>
                  <span className="site-header__action-label">Кошик</span>
                  {cartCount > 0 && (
                    <span
                      className="site-header__saved-badge"
                      aria-hidden="true"
                    >
                      {cartCount}
                    </span>
                  )}
                </button>
                <Link
                  href="/account"
                  className="site-header__action site-header__profile-link"
                  aria-label="Особистий кабінет покупця"
                >
                  <span aria-hidden="true" className="site-header__icon">
                    <UserIcon />
                  </span>
                  <span className="site-header__action-label">
                    {profileLabel}
                  </span>
                </Link>
              </>
            )}
            <Link
              href="/join-as-artisan"
              className="button button--primary button--sm site-header__artisan-btn"
            >
              Стати майстром
            </Link>
            <button
              ref={menuToggleRef}
              type="button"
              className="site-header__menu-toggle"
              aria-expanded={isMenuOpen}
              aria-controls="primary-navigation"
              onClick={() => setIsMenuOpen((prev) => !prev)}
            >
              <span className="site-header__menu-icon" aria-hidden="true">
                {isMenuOpen ? <CloseIcon /> : <MenuIcon />}
              </span>
              <span className="site-header__menu-label">Меню</span>
            </button>
          </div>
        </div>
      </header>

      <SearchAutocompleteModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
      />
    </>
  );
}
