import type { NextRequest, NextResponse } from "next/server";

import {
  proxyTeamRequest,
  readTeamBody,
  teamError,
  withTeamSession,
} from "@/lib/team-bff";
import {
  isTeamResourceId,
  teamApplicationReviewSchema,
} from "@/schema/team-portal";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  return withTeamSession(request, async (token) => {
    const { id } = await context.params;
    const body = await readTeamBody(request, teamApplicationReviewSchema);
    return isTeamResourceId(id) && body
      ? proxyTeamRequest(
          request,
          token,
          `/admin/marketplace/artisan-applications/${id}/review`,
          { method: "POST", body },
        )
      : teamError("validation");
  });
}
