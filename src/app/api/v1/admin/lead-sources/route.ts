import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { getLeadSourcesView } from "@/modules/leadgen/queries";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/admin/lead-sources: every lead source with its status, settings, last and next
 * run and counts, in the caller's organisation, with the plan's allowance and use (E13-09).
 * ADMIN only. Secrets are never returned.
 */
export async function GET(req: Request) {
  try {
    const user = await requireApiUser(req);
    return NextResponse.json({ data: await getLeadSourcesView(user) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
