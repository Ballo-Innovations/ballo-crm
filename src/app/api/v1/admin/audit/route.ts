import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { listAudit } from "@/modules/cims/queries";
import { parseAuditParams } from "@/modules/cims/service";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/admin/audit?entity&actor&from&to&q&page: the audit log, newest first, 25 a page.
 * ADMIN only.
 */
export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const raw = Object.fromEntries(new URL(req.url).searchParams);
    const { rows, total, page, pageCount } = await listAudit(user, parseAuditParams(raw));
    return NextResponse.json({ data: rows, meta: { total, page, pageCount } });
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
