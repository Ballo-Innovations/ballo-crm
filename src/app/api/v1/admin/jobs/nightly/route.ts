import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { runNightlyJob } from "@/modules/intelligence/mutations";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/admin/jobs/nightly: runs the nightly job now (E4-05, TC-23): account health
 * roll-up, then a recompute of every open opportunity. ADMIN only. Safe to run twice.
 */
export async function POST(req: Request) {
  try {
    const user = await requireApiUser(req);
    return NextResponse.json({ data: await runNightlyJob({ actor: user }) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
