import type { NextRequest, NextResponse } from "next/server";

import {
  clearTeamSessionCookie,
  guardTeamRequest,
  teamJson,
} from "@/lib/team-bff";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = guardTeamRequest(request);
  if (rejected) {
    return rejected;
  }
  const res = teamJson({ ok: true });
  clearTeamSessionCookie(res);
  return res;
}
