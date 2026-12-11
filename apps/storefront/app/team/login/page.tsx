import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { TeamLoginForm } from "@/components/team-login-form";
import {
  isTeamPortalEnabled,
  isTeamToken,
  TEAM_SESSION_COOKIE,
} from "@/lib/team-bff";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return isTeamPortalEnabled() ? { title: "Вхід для команди" } : {};
}

type TeamLoginPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function TeamLoginPage({
  searchParams,
}: TeamLoginPageProps) {
  if (!isTeamPortalEnabled()) {
    notFound();
  }

  const params = await searchParams;
  const sessionExpired = params["reason"] === "session";
  const token = (await cookies()).get(TEAM_SESSION_COOKIE)?.value;
  // Never bounce back right after a 401, otherwise a stale cookie would loop.
  if (!sessionExpired && isTeamToken(token)) {
    redirect("/team");
  }

  return (
    <TeamLoginForm
      sessionExpired={sessionExpired}
      resume={params["resume"] === "1"}
    />
  );
}
