import type { NextRequest, NextResponse } from "next/server";

import { safeParseJson } from "@/lib/artisan-bff";
import {
  fetchTeamUpstream,
  teamError,
  teamJson,
  upstreamErrorCode,
  withTeamSession,
} from "@/lib/team-bff";
import { teamMeSchema } from "@/schema/team-portal";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return withTeamSession(request, async (token) => {
    const upstream = await fetchTeamUpstream(request, "/admin/marketplace/me", {
      method: "GET",
      token,
    });
    if (!upstream) {
      return teamError("service_unavailable");
    }
    if (!upstream.ok) {
      const code = upstreamErrorCode(upstream.status);
      // Medusa reports a revoked staff role as 400 (NOT_ALLOWED).
      return teamError(code === "validation" ? "forbidden" : code);
    }
    const me = teamMeSchema.safeParse(await safeParseJson<unknown>(upstream));
    return me.success ? teamJson(me.data) : teamError("forbidden");
  });
}
