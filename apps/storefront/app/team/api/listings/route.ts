import type { NextRequest, NextResponse } from "next/server";

import {
  proxyTeamRequest,
  readTeamQuery,
  teamError,
  withTeamSession,
} from "@/lib/team-bff";
import { teamListingsQuerySchema } from "@/schema/team-portal";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return withTeamSession(request, async (token) => {
    const query = readTeamQuery(request, teamListingsQuerySchema);
    return query
      ? proxyTeamRequest(
          request,
          token,
          `/admin/marketplace/listings?${query}`,
          { method: "GET" },
        )
      : teamError("validation");
  });
}
