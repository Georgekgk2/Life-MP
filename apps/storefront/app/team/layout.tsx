import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { isTeamPortalEnabled } from "@/lib/team-bff";

import "./team.css";

// The gate is a runtime switch: prerendering would freeze its build-time value.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default function TeamLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  if (!isTeamPortalEnabled()) {
    notFound();
  }
  return children;
}
