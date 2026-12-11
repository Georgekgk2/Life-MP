import type { NextRequest, NextResponse } from "next/server";

import {
  proxyTeamRequest,
  readTeamBody,
  teamError,
  withTeamSession,
} from "@/lib/team-bff";
import {
  isTeamResourceId,
  teamListingModerationSchema,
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
    const body = await readTeamBody(request, teamListingModerationSchema);
    return isTeamResourceId(id) && body
      ? proxyTeamRequest(
          request,
          token,
          `/admin/marketplace/listings/${id}/moderation`,
          { method: "POST", body },
        )
      : teamError("validation");
  });
}
