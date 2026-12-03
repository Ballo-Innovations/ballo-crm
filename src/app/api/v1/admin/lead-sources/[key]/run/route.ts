import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { runLeadSourceNow } from "@/modules/leadgen/mutations";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/admin/lead-sources/{key}/run: runs one lead source now in the caller's
 * organisation (the API key's, or the session's) and returns the run's counts (E13-04). ADMIN
 * only, audited. An unknown key is 404; a source that may not run comes back SKIPPED with why.
 */
export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireApiUser(req);
    const { key } = await params;
    return NextResponse.json({ data: await runLeadSourceNow(user, { key }) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
