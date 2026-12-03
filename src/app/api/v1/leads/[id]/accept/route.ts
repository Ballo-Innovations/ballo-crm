import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { errorResponse } from "@/lib/validation";
import { acceptSuggestedLead } from "@/modules/leadgen/mutations";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/leads/{id}/accept: a Suggested lead becomes New, with its owner (a rep accepting a
 * pool lead owns it). REP+ within their scope, in the caller's organisation; audited (E13-08).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser(req);
    const { id } = await params;
    return NextResponse.json({ data: await acceptSuggestedLead(user, id) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
