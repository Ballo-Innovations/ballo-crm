import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { mergeSuggestedLead } from "@/modules/leadgen/mutations";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/leads/{id}/merge: `{ intoLeadId }`. The lead's evidence, messages and channel ids
 * move to the open lead named, and it closes. REP+ within their scope; audited (E13-08).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser(req);
    const { id } = await params;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new AppError("VALIDATION", "Send a JSON body.");
    }
    return NextResponse.json({ data: await mergeSuggestedLead(user, id, body) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
