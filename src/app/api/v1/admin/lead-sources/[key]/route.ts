import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { updateLeadSource } from "@/modules/leadgen/mutations";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/v1/admin/lead-sources/{key}: `{ enabled?, intervalMinutes?, threshold?, config? }`
 * for one source in the caller's organisation (E13-09). Config is checked by the source's own
 * schema; a wrong value is 400 with `fields["config.<name>"]`. ADMIN only, audited.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ key: string }> }) {
  try {
    const user = await requireApiUser(req);
    const { key } = await params;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new AppError("VALIDATION", "Send a JSON body.");
    }
    return NextResponse.json({ data: await updateLeadSource(user, key, body) });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
