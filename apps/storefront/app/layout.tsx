import type { Metadata, Viewport } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import { connection } from "next/server";
import type { ReactNode } from "react";

import {
  CartDrawer,
  ChatBotWidget,
  PwaRegister,
  SiteFooter,
  SiteHeader,
} from "@/components";
import { CartProvider } from "@/context/cart-context";
import { SavedProvider } from "@/context/saved-context";
import { ProfileProvider } from "@/context/profile-context";
import {
  isPublicAiAssistantEnabled,
  isShowcaseEnabled,
} from "@/showcase/server";

import "./globals.css";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

const playfairDisplay = Playfair_Display({
  subsets: ["latin", "cyrillic"],
  weight: ["500", "600", "700"],
  variable: "--font-playfair",
  display: "swap",
});

export const viewport: Viewport = {
  themeColor: "#1a3026",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

const demoMetadata: Metadata = {
  title: {
    default: "Life-MP — демонстраційна вітрина спільноти",
    template: "%s | Life-MP",
  },
  description:
    "Демонстраційна вітрина Life-MP із синтетичними даними: майстри, вироби та історії локальної спільноти в sandbox-режимі.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "ЛАЙФ",
  },
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      {
        url: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
};

export function generateMetadata(): Metadata {
  if (!isShowcaseEnabled()) return demoMetadata;
  return {
    ...demoMetadata,
    title: { default: "ЛАЙФ", template: "%s | ЛАЙФ" },
    description:
      "Знаходьте вироби й послуги українських майстрів та пишіть їм напряму.",
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  // Read the flag on each request, not once at build time.
  await connection();
  const showcase = isShowcaseEnabled();
  const publicAi = isPublicAiAssistantEnabled();

  return (
    <html lang="uk" className={`${inter.variable} ${playfairDisplay.variable}`}>
      <body>
        <PwaRegister />
        <ProfileProvider>
          <SavedProvider>
            <CartProvider>
              <SiteHeader showcase={showcase} />
              {showcase ? null : <CartDrawer />}
              <main id="main-content" tabIndex={-1}>
                {children}
              </main>
              <SiteFooter showcase={showcase} />
              {showcase ? (
                publicAi ? (
                  <ChatBotWidget aiEnabled />
                ) : null
              ) : (
                <ChatBotWidget />
              )}
            </CartProvider>
          </SavedProvider>
        </ProfileProvider>
      </body>
    </html>
  );
}
