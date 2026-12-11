import type { NextRequest, NextResponse } from "next/server";

import {
  proxyTeamRequest,
  readTeamQuery,
  teamError,
  withTeamSession,
} from "@/lib/team-bff";
import { teamApplicationsQuerySchema } from "@/schema/team-portal";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return withTeamSession(request, async (token) => {
    const query = readTeamQuery(request, teamApplicationsQuerySchema);
    return query
      ? proxyTeamRequest(
          request,
          token,
          `/admin/marketplace/artisan-applications?${query}`,
          { method: "GET" },
        )
      : teamError("validation");
  });
}
