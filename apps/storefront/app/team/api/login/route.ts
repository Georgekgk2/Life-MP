import type { NextRequest, NextResponse } from "next/server";

import { safeParseJson } from "@/lib/artisan-bff";
import {
  fetchTeamUpstream,
  guardTeamRequest,
  isTeamToken,
  readTeamBody,
  setTeamSessionCookie,
  teamError,
  teamJson,
  upstreamErrorCode,
} from "@/lib/team-bff";
import { teamLoginSchema, teamMeSchema } from "@/schema/team-portal";

/**
 * A wrong password and a valid Medusa user without a staff role must look the
 * same from outside. Medusa reports a missing role as 400 (NOT_ALLOWED), so
 * every client error except a rate limit becomes the neutral 401.
 */
function loginError(status: number): NextResponse {
  return status >= 400 && status < 500 && status !== 429
    ? teamError("unauthorized")
    : teamError(upstreamErrorCode(status));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = guardTeamRequest(request);
  if (rejected) {
    return rejected;
  }

  const credentials = await readTeamBody(request, teamLoginSchema);
  if (!credentials) {
    return teamError("validation");
  }

  const authRes = await fetchTeamUpstream(request, "/auth/user/emailpass", {
    method: "POST",
    body: credentials,
  });
  if (!authRes) {
    return teamError("service_unavailable");
  }
  if (!authRes.ok) {
    return loginError(authRes.status);
  }

  const auth = await safeParseJson<{ token?: unknown }>(authRes);
  const token = auth?.token;
  if (!isTeamToken(token)) {
    return teamError("server");
  }

  const meRes = await fetchTeamUpstream(request, "/admin/marketplace/me", {
    method: "GET",
    token,
  });
  if (!meRes) {
    return teamError("service_unavailable");
  }
  if (!meRes.ok) {
    return loginError(meRes.status);
  }

  const me = teamMeSchema.safeParse(await safeParseJson<unknown>(meRes));
  if (!me.success) {
    return teamError("unauthorized");
  }

  const res = teamJson(me.data);
  setTeamSessionCookie(res, token);
  return res;
}
