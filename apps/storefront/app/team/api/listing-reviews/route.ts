import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  proxyTeamRequest,
  readTeamQuery,
  teamError,
  withTeamSession,
} from "@/lib/team-bff";
import { serviceReviewModerationStatusSchema } from "@/schema/inquiry-chat";

const teamListingReviewsQuerySchema = z.object({
  status: serviceReviewModerationStatusSchema.optional(),
});

export async function GET(request: NextRequest): Promise<NextResponse> {
  return withTeamSession(request, async (token) => {
    const query = readTeamQuery(request, teamListingReviewsQuerySchema);
    if (!query) {
      return teamError("validation");
    }
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return proxyTeamRequest(
      request,
      token,
      `/admin/marketplace/listing-reviews${suffix}`,
      { method: "GET" },
    );
  });
}
