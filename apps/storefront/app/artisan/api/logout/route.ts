import { NextResponse } from "next/server";

import { clearAuthCookies } from "@/lib/artisan-bff";

export async function POST(): Promise<NextResponse> {
  const res = NextResponse.json({ ok: true }, { status: 200 });
  clearAuthCookies(res);
  return res;
}
