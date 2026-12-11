import type { NextRequest, NextResponse } from "next/server";

import { proxyTeamPhoto, teamError, withTeamSession } from "@/lib/team-bff";
import { isTeamResourceId } from "@/schema/team-portal";

type RouteContext = {
  params: Promise<{ id: string; mediaId: string }>;
};

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  return withTeamSession(request, async (token) => {
    const { id, mediaId } = await context.params;
    return isTeamResourceId(id) && isTeamResourceId(mediaId)
      ? proxyTeamPhoto(
          request,
          token,
          `/admin/marketplace/listings/${id}/media/${mediaId}/content`,
        )
      : teamError("validation");
  });
}
