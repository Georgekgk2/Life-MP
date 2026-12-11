import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { TeamDashboard } from "@/components/team-dashboard";
import {
  isTeamPortalEnabled,
  isTeamToken,
  TEAM_SESSION_COOKIE,
} from "@/lib/team-bff";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return isTeamPortalEnabled() ? { title: "Модерація" } : {};
}

export default async function TeamPage() {
  if (!isTeamPortalEnabled()) {
    notFound();
  }

  const token = (await cookies()).get(TEAM_SESSION_COOKIE)?.value;
  if (!isTeamToken(token)) {
    // A link opened from a messenger or mail arrives without the SameSite=Strict
    // cookie even when the session is alive, so the login page retries once.
    const fetchSite = (await headers()).get("sec-fetch-site");
    redirect(
      fetchSite === "cross-site" ? "/team/login?resume=1" : "/team/login",
    );
  }

  return <TeamDashboard />;
}
