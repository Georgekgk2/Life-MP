import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isValidResourceId, rejectCrossSiteRequest } from "@/lib/artisan-bff";
import {
  proxyTeamRequest,
  readTeamBody,
  teamError,
  withTeamSession,
} from "@/lib/team-bff";

// Mirrors the Commerce moderation input: decisions are approve/hide only and
// always carry a short rationale for the audit trail.
const teamListingReviewModerationSchema = z
  .object({
    target_status: z.enum(["approved", "hidden"]),
    rationale: z.string().trim().min(3).max(1000),
  })
  .strict();

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<NextResponse> {
  const crossSite = rejectCrossSiteRequest(request);
  if (crossSite) {
    return crossSite;
  }
  return withTeamSession(request, async (token) => {
    const { id } = await context.params;
    const body = await readTeamBody(request, teamListingReviewModerationSchema);
    return isValidResourceId(id) && body
      ? proxyTeamRequest(
          request,
          token,
          `/admin/marketplace/listing-reviews/${id}/moderation`,
          { method: "POST", body },
        )
      : teamError("validation");
  });
}
